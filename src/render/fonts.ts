import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { fontMime, readFontInfo, type FontInfo } from './fontInfo';

export interface LoadedFont extends FontInfo {
  file: string;
  data: Uint8Array;
}

// Fonts are read again only when the file changes, because the preview asks for them
// on every update.
const cache = new Map<string, { mtimeMs: number; size: number; font: LoadedFont | undefined }>();

/**
 * Loads the font files of `marco.style.fontFiles`. A relative path is looked up next
 * to the Markdown file first, then in the workspace folder, like the stylesheets.
 */
export async function loadFonts(entries: string[], sourceDir: string, workspaceFolder: string | undefined, warnings: string[]): Promise<LoadedFont[]> {
  const fonts: LoadedFont[] = [];
  for (const entry of entries) {
    const expanded = entry.trim().replace(/\$\{workspaceFolder\}/g, workspaceFolder ?? sourceDir);
    if (!expanded) {
      continue;
    }
    const candidates = path.isAbsolute(expanded)
      ? [expanded]
      : [path.resolve(sourceDir, expanded), ...(workspaceFolder ? [path.resolve(workspaceFolder, expanded)] : [])];
    let found = false;
    for (const candidate of candidates) {
      const font = await loadFont(candidate);
      if (font === null) {
        continue;
      }
      found = true;
      if (font) {
        fonts.push(font);
      } else {
        warnings.push(vscode.l10n.t('Not a font file that can be used: {0}', entry));
      }
      break;
    }
    if (!found) {
      warnings.push(vscode.l10n.t('Font file not found: {0}', entry));
    }
  }
  return fonts;
}

/** Returns null when the file does not exist, undefined when it is not a usable font. */
async function loadFont(file: string): Promise<LoadedFont | undefined | null> {
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return null;
  }
  if (!stat.isFile()) {
    return null;
  }
  const cached = cache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.font;
  }
  const data = new Uint8Array(await fs.readFile(file));
  const info = readFontInfo(data, file);
  const font = info ? { ...info, file, data } : undefined;
  cache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, font });
  return font;
}

/** @font-face rules with the fonts inside, so the CSS works anywhere: preview, PDF and HTML files. */
export function fontFaceCss(fonts: LoadedFont[]): string {
  return fonts
    .map((font) => {
      const family = font.family.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const url = `data:${fontMime(font.format)};base64,${Buffer.from(font.data).toString('base64')}`;
      return `@font-face {\n  font-family: "${family}";\n  src: url(${url}) format("${font.format}");\n  font-weight: ${font.weight};\n  font-style: ${font.style};\n  font-display: block;\n}`;
    })
    .join('\n');
}

/** Reads the family name of a font file, for the "Add font file" button. */
export async function fontFamilyOf(file: string): Promise<string | undefined> {
  const font = await loadFont(file);
  return font ? font.family : undefined;
}
