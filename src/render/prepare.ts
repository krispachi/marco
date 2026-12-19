import * as fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { extractFrontMatter } from '../markdown/frontMatter';
import { applyOverrides, nestDraft } from '../settings/overrides';
import type { ConverterSettings, DocumentOptions, StyleOptions } from '../types';
import type { Assets } from './assets';
import { fontFaceCss, loadFonts } from './fonts';

/**
 * Unsaved changes made in the preview toolbar, keyed like the settings without the
 * prefix, for example { "style.fontSize": "12pt" }.
 */
export type DraftOverrides = Record<string, unknown>;

export interface PreparedDocument {
  options: DocumentOptions;
  title: string;
  /** Markdown without the front matter. */
  body: string;
  sourceFile: string;
  sourceDir: string;
  workspaceFolder?: string;
  /** Settings set by the document's front matter, such as "style.fontSize". */
  frontMatterKeys: string[];
  warnings: string[];
}

/**
 * Works out the options for one document: settings, then the document's front
 * matter, then unsaved changes from the preview toolbar.
 */
export function prepareDocument(text: string, uri: vscode.Uri, settings: ConverterSettings, draft?: DraftOverrides): PreparedDocument {
  const sourceFile = uri.fsPath;
  const warnings: string[] = [];

  const frontMatter = extractFrontMatter(text);
  if (frontMatter.error) {
    warnings.push(vscode.l10n.t('The front matter is not valid YAML and was ignored: {0}', frontMatter.error));
  }
  const fromFrontMatter = applyOverrides(settings, frontMatter.data);
  if (fromFrontMatter.ignored.length > 0) {
    warnings.push(
      vscode.l10n.t('These front matter settings are unknown or have the wrong type: {0}', fromFrontMatter.ignored.join(', ')),
    );
  }

  const sourceDir = path.dirname(sourceFile);
  const workspaceFolder = vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath;
  let options = fromFrontMatter.options;
  for (const key of ['stylesheets', 'fontFiles'] as const) {
    if (fromFrontMatter.applied.includes(`style.${key}`)) {
      options = limitFiles(key, options, settings, sourceDir, workspaceFolder, warnings);
    }
  }
  if (draft && Object.keys(draft).length > 0) {
    options = applyOverrides(options, nestDraft(draft)).options;
  }

  const title =
    typeof frontMatter.data.title === 'string' && frontMatter.data.title.trim()
      ? frontMatter.data.title.trim()
      : path.basename(sourceFile, path.extname(sourceFile));

  return {
    options,
    title,
    body: frontMatter.body,
    sourceFile,
    sourceDir,
    workspaceFolder,
    frontMatterKeys: fromFrontMatter.applied,
    warnings,
  };
}

/**
 * Stylesheets and fonts named in front matter come with the file, so they may only be
 * read in a trusted workspace and from the document's folder or workspace. Otherwise a
 * downloaded document could pull any file of the computer into an exported HTML.
 */
function limitFiles(
  key: 'stylesheets' | 'fontFiles',
  options: DocumentOptions,
  settings: ConverterSettings,
  sourceDir: string,
  workspaceFolder: string | undefined,
  warnings: string[],
): DocumentOptions {
  if (!vscode.workspace.isTrusted) {
    warnings.push(
      key === 'stylesheets'
        ? vscode.l10n.t('Stylesheets in front matter are ignored in an untrusted workspace.')
        : vscode.l10n.t('Font files in front matter are ignored in an untrusted workspace.'),
    );
    return { ...options, style: { ...options.style, [key]: settings.style[key] } };
  }
  const roots = [sourceDir, ...(workspaceFolder ? [workspaceFolder] : [])];
  const inside = (file: string) =>
    roots.some((root) => {
      const relative = path.relative(root, file);
      return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    });
  const allowed: string[] = [];
  for (const entry of options.style[key]) {
    const expanded = entry.trim().replace(/\$\{workspaceFolder\}/g, workspaceFolder ?? sourceDir);
    if (!expanded) {
      continue;
    }
    // The same places loadStylesheets and loadFonts look, minus those outside; the first one that exists wins.
    const candidates = (
      path.isAbsolute(expanded)
        ? [expanded]
        : [path.resolve(sourceDir, expanded), ...(workspaceFolder ? [path.resolve(workspaceFolder, expanded)] : [])]
    ).filter(inside);
    if (candidates.length === 0) {
      warnings.push(
        key === 'stylesheets'
          ? vscode.l10n.t('Stylesheet outside the document folder and workspace ignored: {0}', entry)
          : vscode.l10n.t('Font file outside the document folder and workspace ignored: {0}', entry),
      );
      continue;
    }
    allowed.push(candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]);
  }
  return { ...options, style: { ...options.style, [key]: allowed } };
}

/**
 * Returns the CSS for the document: base styles, the theme, then the user's own
 * stylesheets. A relative stylesheet path is looked up next to the Markdown file
 * first, then in the workspace folder.
 */
export async function loadStylesheets(
  assets: Assets,
  style: StyleOptions,
  sourceDir: string,
  workspaceFolder: string | undefined,
  warnings: string[],
): Promise<string[]> {
  const sheets = [await assets.theme('base')];
  const fonts = await loadFonts(style.fontFiles, sourceDir, workspaceFolder, warnings);
  if (fonts.length > 0) {
    sheets.unshift(fontFaceCss(fonts));
  }
  if (style.theme !== 'none') {
    try {
      sheets.push(await assets.theme(style.theme));
    } catch {
      warnings.push(vscode.l10n.t('Unknown theme "{0}", using no theme instead.', style.theme));
    }
  }

  // Workspace settings can point to any file, which is why untrusted workspaces
  // cannot add stylesheets (see "restrictedConfigurations" in package.json).
  for (const entry of style.stylesheets) {
    const expanded = entry.trim().replace(/\$\{workspaceFolder\}/g, workspaceFolder ?? sourceDir);
    if (!expanded) {
      continue;
    }
    const candidates = path.isAbsolute(expanded)
      ? [expanded]
      : [path.resolve(sourceDir, expanded), ...(workspaceFolder ? [path.resolve(workspaceFolder, expanded)] : [])];

    let loaded = false;
    for (const candidate of candidates) {
      try {
        sheets.push(await fs.readFile(candidate, 'utf8'));
        loaded = true;
        break;
      } catch {
        // Try the next location.
      }
    }
    if (!loaded) {
      warnings.push(vscode.l10n.t('Stylesheet not found: {0}', entry));
    }
  }
  return sheets;
}
