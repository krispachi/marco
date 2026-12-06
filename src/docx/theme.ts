import type { ThemeName } from '../types';

/**
 * The look of each theme in Word terms. Values mirror media/themes/*.css, so a DOCX
 * file looks like the PDF made from the same document. Fonts are ones that come with
 * Word, because a DOCX file does not carry its fonts.
 */
export interface DocxTheme {
  font: string;
  codeFont: string;
  fontSizePt: number;
  lineHeight: number;
  paragraphSpacingPt: number;
  /** Code size relative to the text. */
  codeScale: number;
  justify: boolean;
  colors: {
    text: string;
    heading: string;
    link: string;
    muted: string;
    border: string;
    subtle: string;
    inlineCode: string;
  };
  linkUnderline: boolean;
  headings: {
    /** Sizes of h1 to h6 relative to the text. */
    scale: [number, number, number, number, number, number];
    bold: boolean;
    /** Levels that get a line under them, like GitHub's h1 and h2. */
    ruled: number[];
    /** Levels that are centered. */
    centered: number[];
  };
  /** "grid" draws every cell border, "rules" only horizontal lines (booktabs style). */
  tableStyle: 'grid' | 'rules';
  stripedTables: boolean;
}

const GITHUB: DocxTheme = {
  font: 'Calibri',
  codeFont: 'Consolas',
  fontSizePt: 11,
  lineHeight: 1.15,
  paragraphSpacingPt: 8,
  codeScale: 0.85,
  justify: false,
  colors: {
    text: '1F2328',
    heading: '1F2328',
    link: '0969DA',
    muted: '59636E',
    border: 'D1D9E0',
    subtle: 'F6F8FA',
    inlineCode: 'EFF1F3',
  },
  linkUnderline: false,
  headings: { scale: [2, 1.5, 1.25, 1, 0.875, 0.85], bold: true, ruled: [1, 2], centered: [] },
  tableStyle: 'grid',
  stripedTables: true,
};

const ACADEMIC: DocxTheme = {
  font: 'Cambria',
  codeFont: 'Consolas',
  fontSizePt: 11,
  lineHeight: 1.35,
  paragraphSpacingPt: 6,
  codeScale: 0.85,
  justify: true,
  colors: {
    text: '111111',
    heading: '111111',
    link: '1A3D7C',
    muted: '555555',
    border: '999999',
    subtle: 'F5F5F5',
    inlineCode: 'F0F0F0',
  },
  linkUnderline: false,
  headings: { scale: [1.7, 1.35, 1.15, 1, 1, 1], bold: true, ruled: [], centered: [1] },
  tableStyle: 'rules',
  stripedTables: false,
};

const MINIMAL: DocxTheme = {
  font: 'Calibri',
  codeFont: 'Consolas',
  fontSizePt: 11,
  lineHeight: 1.5,
  paragraphSpacingPt: 10,
  codeScale: 0.85,
  justify: false,
  colors: {
    text: '222222',
    heading: '111111',
    link: '2563EB',
    muted: '6B7280',
    border: 'E5E7EB',
    subtle: 'F9FAFB',
    inlineCode: 'F3F4F6',
  },
  linkUnderline: true,
  headings: { scale: [1.8, 1.4, 1.2, 1.05, 1, 0.95], bold: true, ruled: [], centered: [] },
  tableStyle: 'rules',
  stripedTables: false,
};

const NONE: DocxTheme = {
  ...GITHUB,
  colors: { ...GITHUB.colors, text: '000000', heading: '000000', link: '0645AD' },
  linkUnderline: true,
  headings: { scale: [2, 1.5, 1.17, 1, 0.83, 0.67], bold: true, ruled: [], centered: [] },
  stripedTables: false,
};

const THEMES: Record<ThemeName, DocxTheme> = {
  github: GITHUB,
  academic: ACADEMIC,
  minimal: MINIMAL,
  none: NONE,
};

export function docxTheme(name: ThemeName): DocxTheme {
  return THEMES[name] ?? GITHUB;
}

/** Accent colors of GitHub alerts (> [!NOTE] and so on). */
export const ALERT_COLORS: Record<string, string> = {
  note: '0969DA',
  tip: '1A7F37',
  important: '8250DF',
  warning: '9A6700',
  caution: 'D1242F',
};
