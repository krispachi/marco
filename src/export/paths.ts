import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ExportFormat } from '../types';

export const FORMAT_EXTENSIONS: Record<ExportFormat, string> = {
  pdf: '.pdf',
  html: '.html',
  docx: '.docx',
  png: '.png',
  jpeg: '.jpg',
};

/**
 * Writes a relative path ("a/b c#1.png") as a URL path for Markdown ("a/b%20c%231.png").
 * Each part is fully encoded, so "#" and "?" stay part of the name, and so are
 * parentheses, which would end a Markdown link.
 */
export function encodeUrlPath(relative: string): string {
  return relative
    .split('/')
    .map((part) => encodeURIComponent(part).replace(/[()]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

/** Reads a URL path back as a file path; text that is not valid percent-encoding stays as written. */
export function decodeUrlPath(urlPath: string): string {
  try {
    return decodeURIComponent(urlPath);
  } catch {
    return urlPath;
  }
}

/**
 * A link from a folder to a file: relative when possible, a file: URL when the file
 * is on another drive (Windows), where no relative path exists.
 */
export function linkToFile(fromDir: string, file: string): string {
  const relative = path.relative(fromDir, file);
  if (path.isAbsolute(relative)) {
    return pathToFileURL(file).href;
  }
  return encodeUrlPath(relative.split(path.sep).join('/'));
}

/**
 * Works out where an exported file goes. The output directory setting can be:
 *   ""                         next to the Markdown file
 *   "export"                   relative to the Markdown file
 *   "${workspaceFolder}/out"   relative to the workspace folder
 *   "~/Documents/exports"      relative to the home folder
 *   an absolute path
 */
export function resolveOutputFile(
  sourceFile: string,
  format: ExportFormat,
  outputDirectory: string,
  workspaceFolder?: string,
): string {
  const sourceDir = path.dirname(sourceFile);
  const baseName = path.basename(sourceFile, path.extname(sourceFile));

  let directory = outputDirectory.trim();
  if (!directory) {
    directory = sourceDir;
  } else {
    directory = directory.replace(/\$\{workspaceFolder\}/g, workspaceFolder ?? sourceDir);
    if (directory === '~' || directory.startsWith('~/') || directory.startsWith('~\\')) {
      directory = path.join(os.homedir(), directory.slice(1));
    }
    directory = path.resolve(sourceDir, directory);
  }

  return path.join(directory, baseName + FORMAT_EXTENSIONS[format]);
}

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

/**
 * Reads a local image and returns it as a data URI, so an exported HTML file works
 * without the image files next to it. Remote and unknown files return undefined.
 */
export async function embeddableImage(src: string, sourceDir: string): Promise<string | undefined> {
  let file: string;
  if (/^file:/i.test(src)) {
    try {
      file = fileURLToPath(src.replace(/[?#].*$/, ''));
    } catch {
      return undefined;
    }
  } else if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(src) && !/^[a-z]:[\\/]/i.test(src)) {
    return undefined;
  } else {
    file = path.resolve(sourceDir, decodeUrlPath(src.replace(/[?#].*$/, '')));
  }
  const type = IMAGE_TYPES[path.extname(file).toLowerCase()];
  if (!type) {
    return undefined;
  }
  try {
    const data = await fs.readFile(file);
    return `data:${type};base64,${data.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/**
 * Makes a Markdown image path usable from an HTML file written to another folder.
 * Remote URLs, data URIs and absolute paths are left as they are.
 */
export function relocateRelativeUrl(src: string, sourceDir: string, outputDir: string): string {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|\/)/i.test(src) || path.isAbsolute(src)) {
    return src;
  }
  if (path.resolve(sourceDir) === path.resolve(outputDir)) {
    return src;
  }

  // Keep a query string or fragment out of the path calculation.
  const splitAt = src.search(/[?#]/);
  const filePart = splitAt === -1 ? src : src.slice(0, splitAt);
  const suffix = splitAt === -1 ? '' : src.slice(splitAt);

  return linkToFile(outputDir, path.resolve(sourceDir, decodeUrlPath(filePart))) + suffix;
}
