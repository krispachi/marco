import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Token } from 'markdown-it';
import { decodeUrlPath } from '../export/paths';
import { walkTokens } from '../markdown/tokens';
import { readImageInfo, type RasterType } from './imageSize';

export interface DocxImage {
  data: Uint8Array;
  type: RasterType;
  /** Size in pixels. */
  width: number;
  height: number;
  /** The original SVG, put in the file next to the picture so Word can show it sharp. */
  svg?: Uint8Array;
}

/** Images Word cannot read directly; a browser can turn them into pictures. */
export interface ConvertibleImage {
  src: string;
  data: Uint8Array;
  mime: 'image/svg+xml' | 'image/webp';
}

export type ImageProblem = 'notFound' | 'unsupported' | 'remoteBlocked' | 'remoteFailed';

export interface LoadedImages {
  images: Map<string, DocxImage>;
  /** SVG and WebP images, to be converted with a browser when one is available. */
  convertible: ConvertibleImage[];
  problems: Array<{ src: string; problem: ImageProblem }>;
}

export interface ImageLoadOptions {
  sourceDir: string;
  allowRemote: boolean;
  timeoutMs: number;
}

/** Every image source used by Markdown images in the document. */
export function collectImageSources(tokens: Token[]): string[] {
  const sources = new Set<string>();
  walkTokens(tokens, (token) => {
    const src = token.type === 'image' ? token.attrGet('src') : null;
    if (src) {
      sources.add(String(src));
    }
  });
  return [...sources];
}

/**
 * Reads the images a DOCX file needs. A DOCX file must contain its images, so local
 * files are read, data URIs decoded, and remote images downloaded unless remote
 * resources are blocked. Images Word cannot show are reported, not included.
 */
export async function loadImages(sources: string[], options: ImageLoadOptions): Promise<LoadedImages> {
  const result: LoadedImages = { images: new Map(), convertible: [], problems: [] };

  await Promise.all(
    sources.map(async (src) => {
      const loaded = await loadOne(src, options);
      if ('problem' in loaded) {
        result.problems.push({ src, problem: loaded.problem });
        return;
      }
      const info = readImageInfo(loaded.data);
      const mime = info ? undefined : convertibleType(loaded.data);
      if (mime) {
        result.convertible.push({ src, data: loaded.data, mime });
        return;
      }
      if (!info || info.width === 0 || info.height === 0) {
        result.problems.push({ src, problem: 'unsupported' });
        return;
      }
      result.images.set(src, { data: loaded.data, ...info });
    }),
  );
  return result;
}

/** Recognizes SVG (text that starts with an <svg> or XML header) and WebP files. */
export function convertibleType(data: Uint8Array): ConvertibleImage['mime'] | undefined {
  if (data.byteLength >= 12) {
    const head = String.fromCharCode(...data.subarray(0, 12));
    if (head.startsWith('RIFF') && head.endsWith('WEBP')) {
      return 'image/webp';
    }
  }
  const start = new TextDecoder('utf-8').decode(data.subarray(0, 1024));
  if (/^\s*(<\?xml[\s\S]*?\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(start)) {
    return 'image/svg+xml';
  }
  return undefined;
}

async function loadOne(src: string, options: ImageLoadOptions): Promise<{ data: Uint8Array } | { problem: ImageProblem }> {
  const dataUri = /^data:([^;,]*)(;base64)?,(.*)$/is.exec(src);
  if (dataUri) {
    const payload = dataUri[3];
    const data = dataUri[2] ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
    return { data: new Uint8Array(data) };
  }

  if (/^https?:\/\//i.test(src)) {
    if (!options.allowRemote) {
      return { problem: 'remoteBlocked' };
    }
    try {
      const response = await fetch(src, { signal: AbortSignal.timeout(options.timeoutMs) });
      if (!response.ok) {
        return { problem: 'remoteFailed' };
      }
      return { data: new Uint8Array(await response.arrayBuffer()) };
    } catch {
      return { problem: 'remoteFailed' };
    }
  }

  const file = localPath(src, options.sourceDir);
  if (!file) {
    return { problem: 'notFound' };
  }
  try {
    return { data: new Uint8Array(await fs.readFile(file)) };
  } catch {
    return { problem: 'notFound' };
  }
}

function localPath(src: string, sourceDir: string): string | undefined {
  if (/^file:/i.test(src)) {
    try {
      return fileURLToPath(src);
    } catch {
      return undefined;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[a-z]:[\\/]/i.test(src)) {
    return undefined;
  }
  return path.resolve(sourceDir, decodeUrlPath(src.replace(/[?#].*$/, '')));
}
