// Reads the family name, weight and style from a font file, so a font can be used by
// its real name without the user typing it. No 'vscode' import, so it can be tested.
import * as path from 'node:path';
import { inflateSync } from 'node:zlib';

export type FontFormat = 'truetype' | 'opentype' | 'woff' | 'woff2';

export interface FontInfo {
  family: string;
  /** 100 to 900, as in CSS. */
  weight: number;
  style: 'normal' | 'italic';
  format: FontFormat;
}

export const FONT_EXTENSIONS = ['ttf', 'otf', 'woff', 'woff2'];

const MIME: Record<FontFormat, string> = {
  truetype: 'font/ttf',
  opentype: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
};

export function fontMime(format: FontFormat): string {
  return MIME[format];
}

/**
 * Returns what the file says about itself. Parts it cannot read (for example the
 * compressed tables of a WOFF2 file) are guessed from the file name, such as
 * "Inter-BoldItalic.woff2".
 */
export function readFontInfo(data: Uint8Array, fileName: string): FontInfo | undefined {
  const format = fontFormat(data);
  if (!format) {
    return undefined;
  }
  const guessed = guessFromName(fileName);
  let tables: Map<string, Uint8Array> | undefined;
  try {
    tables = format === 'woff' ? woffTables(data) : format === 'woff2' ? undefined : sfntTables(data);
  } catch {
    tables = undefined;
  }
  const name = tables?.get('name');
  const os2 = tables?.get('OS/2');
  const family = (name && familyName(name)) || guessed.family;
  let weight = guessed.weight;
  let style = guessed.style;
  if (os2 && os2.length >= 64) {
    const view = new DataView(os2.buffer, os2.byteOffset, os2.byteLength);
    const usWeight = view.getUint16(4);
    if (usWeight >= 1 && usWeight <= 1000) {
      weight = Math.min(900, Math.max(100, Math.round(usWeight / 100) * 100));
    }
    style = (view.getUint16(62) & 1) !== 0 ? 'italic' : 'normal';
  }
  return { family, weight, style, format };
}

function fontFormat(data: Uint8Array): FontFormat | undefined {
  if (data.length < 12) {
    return undefined;
  }
  const tag = String.fromCharCode(data[0], data[1], data[2], data[3]);
  if (tag === 'wOFF') {
    return 'woff';
  }
  if (tag === 'wOF2') {
    return 'woff2';
  }
  if (tag === 'OTTO') {
    return 'opentype';
  }
  if (tag === 'true' || (data[0] === 0 && data[1] === 1 && data[2] === 0 && data[3] === 0)) {
    return 'truetype';
  }
  return undefined;
}

function sfntTables(data: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint16(4);
  const tables = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index++) {
    const record = 12 + index * 16;
    const tag = String.fromCharCode(...data.subarray(record, record + 4));
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    if (offset + length <= data.length) {
      tables.set(tag, data.subarray(offset, offset + length));
    }
  }
  return tables;
}

function woffTables(data: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = view.getUint16(12);
  const tables = new Map<string, Uint8Array>();
  for (let index = 0; index < count; index++) {
    const record = 44 + index * 20;
    const tag = String.fromCharCode(...data.subarray(record, record + 4));
    if (tag !== 'name' && tag !== 'OS/2') {
      continue;
    }
    const offset = view.getUint32(record + 4);
    const compressed = view.getUint32(record + 8);
    const original = view.getUint32(record + 12);
    const bytes = data.subarray(offset, offset + compressed);
    tables.set(tag, compressed < original ? new Uint8Array(inflateSync(bytes)) : bytes);
  }
  return tables;
}

/** The typographic family (name 16) if there is one, else the family (name 1). */
function familyName(table: Uint8Array): string | undefined {
  const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
  const count = view.getUint16(2);
  const strings = view.getUint16(4);
  let best: { score: number; text: string } | undefined;
  for (let index = 0; index < count; index++) {
    const record = 6 + index * 12;
    if (record + 12 > table.length) {
      break;
    }
    const platform = view.getUint16(record);
    const language = view.getUint16(record + 4);
    const nameId = view.getUint16(record + 6);
    const length = view.getUint16(record + 8);
    const offset = strings + view.getUint16(record + 10);
    if ((nameId !== 1 && nameId !== 16) || offset + length > table.length) {
      continue;
    }
    const bytes = table.subarray(offset, offset + length);
    let text: string;
    if (platform === 3 || platform === 0) {
      text = '';
      for (let i = 0; i + 1 < bytes.length; i += 2) {
        text += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
      }
    } else if (platform === 1) {
      text = String.fromCharCode(...bytes);
    } else {
      continue;
    }
    const score = (nameId === 16 ? 4 : 0) + (platform === 3 ? 2 : 0) + (language === 0x409 || (platform === 1 && language === 0) ? 1 : 0);
    if (text.trim() && (!best || score > best.score)) {
      best = { score, text: text.trim() };
    }
  }
  return best?.text;
}

const WEIGHTS: Array<[RegExp, number]> = [
  [/thin|hairline/i, 100],
  [/extra-?light|ultra-?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi-?bold|demi-?bold/i, 600],
  [/extra-?bold|ultra-?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

function guessFromName(fileName: string): Pick<FontInfo, 'family' | 'weight' | 'style'> {
  const base = path.basename(fileName).replace(/\.[^.]+$/, '');
  const [familyPart, stylePart = ''] = base.split(/[-_](?=[^-_]*$)/);
  const words = stylePart || (/(regular|italic|bold|light|medium|thin|black)$/i.test(familyPart) ? familyPart : '');
  const weight = WEIGHTS.find(([pattern]) => pattern.test(words))?.[1] ?? 400;
  const style = /italic|oblique/i.test(words) ? 'italic' : 'normal';
  const family = (stylePart ? familyPart : familyPart.replace(/(regular|italic|bold|light|medium|thin|black)+$/i, ''))
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .trim();
  return { family: family || base, weight, style };
}
