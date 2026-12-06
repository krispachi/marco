import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { extractFrontMatter } from '../markdown/frontMatter';
import { applyOverrides, nestDraft } from '../settings/overrides';
import type { ConverterSettings, DocumentOptions, StyleOptions } from '../types';
import type { Assets } from './assets';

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

  let options = fromFrontMatter.options;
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
    sourceDir: path.dirname(sourceFile),
    workspaceFolder: vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath,
    frontMatterKeys: fromFrontMatter.applied,
    warnings,
  };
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
