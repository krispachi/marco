// A resized image is written as an HTML tag, because Markdown has no way to give an
// image a size: <img src="photo.png" alt="Photo" width="320">. Only simple tags are
// read as images (these attributes and nothing else); any other HTML stays HTML.
// No 'vscode' import: used by the renderer, the DOCX converter and the editor webview.

export interface ImgTag {
  src: string;
  alt: string;
  title: string;
  /** As written: a number of pixels ("320"), with "px", or a percentage ("50%"). */
  width: string;
  height: string;
}

const KNOWN = new Set(['src', 'alt', 'title', 'width', 'height']);
const TAG = /^\s*<img((?:\s+[a-zA-Z_:][\w:.-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>\s*$/i;
const ATTRIBUTE = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const SIZE = /^\d+(?:\.\d+)?(?:px|%)?$/i;

export function parseImgTag(html: string): ImgTag | undefined {
  const match = TAG.exec(html);
  if (!match) {
    return undefined;
  }
  const attributes = new Map<string, string>();
  for (const attribute of match[1].matchAll(ATTRIBUTE)) {
    const name = attribute[1].toLowerCase();
    if (!KNOWN.has(name) || attributes.has(name)) {
      return undefined;
    }
    attributes.set(name, decodeEntities(attribute[2] ?? attribute[3] ?? attribute[4] ?? ''));
  }
  const src = attributes.get('src')?.trim();
  if (!src) {
    return undefined;
  }
  const size = (name: string) => {
    const value = (attributes.get(name) ?? '').trim();
    return SIZE.test(value) ? value : '';
  };
  return { src, alt: attributes.get('alt') ?? '', title: attributes.get('title') ?? '', width: size('width'), height: size('height') };
}

export function writeImgTag(image: Pick<ImgTag, 'src'> & Partial<ImgTag>): string {
  const parts = [`src="${encodeAttribute(image.src)}"`, `alt="${encodeAttribute(image.alt ?? '')}"`];
  for (const name of ['title', 'width', 'height'] as const) {
    if (image[name]) {
      parts.push(`${name}="${encodeAttribute(image[name])}"`);
    }
  }
  return `<img ${parts.join(' ')}>`;
}

/**
 * Turns a width or height into pixels. A percentage is taken of `available`.
 * Returns undefined for an empty or unknown value.
 */
export function sizeInPixels(value: string, available: number): number | undefined {
  const match = /^(\d+(?:\.\d+)?)(px|%)?$/i.exec(value.trim());
  if (!match) {
    return undefined;
  }
  const number = Number(match[1]);
  const pixels = match[2] === '%' ? (available * number) / 100 : number;
  return pixels > 0 ? pixels : undefined;
}

function encodeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (entity, name: string) => {
    const lower = name.toLowerCase();
    if (lower.startsWith('#x')) {
      return safeCodePoint(parseInt(lower.slice(2), 16), entity);
    }
    if (lower.startsWith('#')) {
      return safeCodePoint(parseInt(lower.slice(1), 10), entity);
    }
    return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' } as Record<string, string>)[lower] ?? entity;
  });
}

function safeCodePoint(code: number, fallback: string): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
}
