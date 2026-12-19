// Paper sizes shared by the PDF export, the preview and the Word export.
// No 'vscode' import, so it can be unit tested.
import type { PaperFormat, PdfOptions } from '../types';

/** Width and height in portrait, as CSS lengths. */
export const PAPER_SIZES: Record<Exclude<PaperFormat, 'Custom'>, [string, string]> = {
  A3: ['297mm', '420mm'],
  A4: ['210mm', '297mm'],
  A5: ['148mm', '210mm'],
  A6: ['105mm', '148mm'],
  B4: ['250mm', '353mm'],
  B5: ['176mm', '250mm'],
  // Folio, common in Indonesia.
  F4: ['215mm', '330mm'],
  Letter: ['8.5in', '11in'],
  Legal: ['8.5in', '14in'],
  Executive: ['7.25in', '10.5in'],
  Tabloid: ['11in', '17in'],
};

export const PAPER_FORMATS = [...Object.keys(PAPER_SIZES), 'Custom'] as PaperFormat[];

const LENGTH = /^\s*\d*\.?\d+\s*(mm|cm|in|pt|px)\s*$/i;

/** Whether a custom paper width or height is a usable length, such as "21cm". */
export function isPaperLength(value: string): boolean {
  return LENGTH.test(value);
}

/**
 * The page width and height as CSS lengths, turned for landscape. A custom size with
 * a wrong length falls back to A4.
 */
export function pageSize(pdf: Pick<PdfOptions, 'format' | 'landscape' | 'width' | 'height'>): { width: string; height: string } {
  const [width, height] =
    pdf.format === 'Custom' && isPaperLength(pdf.width) && isPaperLength(pdf.height)
      ? [pdf.width.trim().replace(/\s+/g, ''), pdf.height.trim().replace(/\s+/g, '')]
      : PAPER_SIZES[pdf.format as Exclude<PaperFormat, 'Custom'>] ?? PAPER_SIZES.A4;
  return pdf.landscape ? { width: height, height: width } : { width, height };
}
