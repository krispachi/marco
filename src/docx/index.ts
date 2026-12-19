// Entry point of dist/docx.js. The DOCX writer is large, so it is built as a separate
// file that the extension loads only when a DOCX file is exported.
import type { Token } from 'markdown-it';
import { walkTokens, fenceKind } from '../markdown/tokens';
import type { MarkdownOptions } from '../types';
import { buildDocx, type DocxInput, type DocxResult } from './converter';
import { createMathConverter } from './math';

export { collectImageSources, loadImages } from './images';
export type { ConvertibleImage, DocxImage, ImageProblem, LoadedImages } from './images';
export type { DocxNotice, DocxResult, EmbeddedFont } from './converter';

export async function convertToDocx(input: Omit<DocxInput, 'math'>): Promise<DocxResult> {
  const { markdown, docx } = input.options;
  const math = docx.math === 'equation' && hasMath(input.tokens, markdown) ? await createMathConverter(markdown.mathMacros) : undefined;
  return buildDocx({ ...input, math });
}

function hasMath(tokens: Token[], markdown: MarkdownOptions): boolean {
  let found = false;
  walkTokens(tokens, (token) => {
    found ||= token.type === 'math_inline' || token.type === 'math_block' || (token.type === 'fence' && fenceKind(token.info, markdown) === 'math');
  });
  return found;
}
