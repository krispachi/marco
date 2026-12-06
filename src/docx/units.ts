// Conversions from the CSS values used in the settings to the units Word uses.
// Word measures most things in points, twips (1/20 pt) or half-points.

const POINTS_PER_UNIT: Record<string, number> = {
  pt: 1,
  px: 0.75,
  pc: 12,
  in: 72,
  cm: 72 / 2.54,
  mm: 72 / 25.4,
  q: 72 / 101.6,
};

/**
 * Converts a CSS length to points. Relative units (em, rem, %) are relative to
 * `basePt`. Returns `fallbackPt` for an empty or unreadable value, which is also
 * what a browser does with an invalid CSS value.
 */
export function lengthToPt(value: string | undefined, basePt: number, fallbackPt: number): number {
  const match = /^\s*(-?\d*\.?\d+)\s*([a-z%]*)\s*$/i.exec(value ?? '');
  if (!match) {
    return fallbackPt;
  }
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 'em' || unit === 'rem') {
    return amount * basePt;
  }
  if (unit === '%') {
    return (amount * basePt) / 100;
  }
  const factor = POINTS_PER_UNIT[unit];
  return factor === undefined ? fallbackPt : amount * factor;
}

export function ptToTwips(points: number): number {
  return Math.round(points * 20);
}

export interface LineSpacing {
  line: number;
  lineRule: 'auto' | 'exact';
}

/**
 * Converts a CSS line-height. A plain number such as 1.15 is a multiple of the font
 * size, which Word calls "multiple" line spacing (240 = single). A length becomes
 * exact spacing.
 */
export function lineSpacing(value: string | undefined, fontPt: number, fallback: number): LineSpacing {
  const text = (value ?? '').trim();
  const multiple = /^\d*\.?\d+$/.test(text) ? Number(text) : /^\d*\.?\d+%$/.test(text) ? Number(text.slice(0, -1)) / 100 : NaN;
  if (Number.isFinite(multiple) && multiple > 0) {
    return { line: Math.round(240 * multiple), lineRule: 'auto' };
  }
  const points = lengthToPt(text, fontPt, NaN);
  if (Number.isFinite(points) && points > 0) {
    return { line: ptToTwips(points), lineRule: 'exact' };
  }
  return { line: Math.round(240 * fallback), lineRule: 'auto' };
}

const NAMED_COLORS: Record<string, string> = {
  black: '000000',
  white: 'FFFFFF',
  gray: '808080',
  grey: '808080',
  silver: 'C0C0C0',
  red: 'FF0000',
  maroon: '800000',
  orange: 'FFA500',
  yellow: 'FFFF00',
  olive: '808000',
  lime: '00FF00',
  green: '008000',
  teal: '008080',
  aqua: '00FFFF',
  cyan: '00FFFF',
  blue: '0000FF',
  navy: '000080',
  purple: '800080',
  fuchsia: 'FF00FF',
  magenta: 'FF00FF',
  brown: 'A52A2A',
  pink: 'FFC0CB',
  darkblue: '00008B',
  darkgreen: '006400',
  darkred: '8B0000',
  darkgray: 'A9A9A9',
  darkgrey: 'A9A9A9',
  dimgray: '696969',
  lightgray: 'D3D3D3',
  lightgrey: 'D3D3D3',
  rebeccapurple: '663399',
  steelblue: '4682B4',
  royalblue: '4169E1',
  crimson: 'DC143C',
  indigo: '4B0082',
  slategray: '708090',
};

/**
 * Converts a CSS color to the six hex digits Word expects. Transparent colors are
 * blended with white, because Word has no transparency for text or shading.
 * Returns undefined for values it cannot read.
 */
export function parseColor(value: string | undefined): string | undefined {
  const text = (value ?? '').trim().toLowerCase();
  if (!text) {
    return undefined;
  }
  if (NAMED_COLORS[text]) {
    return NAMED_COLORS[text];
  }

  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    let digits = hex[1];
    if (digits.length <= 4) {
      digits = [...digits].map((digit) => digit + digit).join('');
    }
    const [r, g, b] = [0, 2, 4].map((at) => parseInt(digits.slice(at, at + 2), 16));
    const alpha = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return toHex(r, g, b, alpha);
  }

  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(text);
  if (rgb) {
    const alphaText = rgb[4];
    const alpha = alphaText === undefined ? 1 : alphaText.endsWith('%') ? Number(alphaText.slice(0, -1)) / 100 : Number(alphaText);
    return toHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), alpha);
  }
  return undefined;
}

function toHex(r: number, g: number, b: number, alpha: number): string {
  const a = Math.min(1, Math.max(0, Number.isFinite(alpha) ? alpha : 1));
  return [r, g, b]
    .map((channel) => Math.round(Math.min(255, Math.max(0, channel)) * a + 255 * (1 - a)))
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}

// Generic CSS families have no font file of their own; Word needs a real font name.
const GENERIC_FAMILIES: Record<string, string> = {
  serif: 'Times New Roman',
  'sans-serif': 'Arial',
  monospace: 'Consolas',
  'ui-monospace': 'Consolas',
  'system-ui': 'Segoe UI',
  'ui-sans-serif': 'Segoe UI',
  'ui-serif': 'Times New Roman',
};

/**
 * Picks the font Word should use from a CSS font list such as
 * `"Segoe UI", Arial, sans-serif`: the first real font name, skipping names that
 * only exist in browsers (-apple-system, BlinkMacSystemFont).
 */
export function firstFontFamily(list: string | undefined): string | undefined {
  const families = (list ?? '')
    .split(',')
    .map((family) => family.trim().replace(/^["']|["']$/g, '').trim())
    .filter(Boolean);
  for (const family of families) {
    const lower = family.toLowerCase();
    if (lower.startsWith('-') || lower === 'blinkmacsystemfont' || lower.includes('emoji')) {
      continue;
    }
    return GENERIC_FAMILIES[lower] ?? family;
  }
  return undefined;
}
