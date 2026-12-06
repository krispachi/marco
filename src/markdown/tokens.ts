import type { Token } from 'markdown-it';
import { languageFromInfo } from './highlighter';
import type { MarkdownOptions } from '../types';

/** Calls the visitor for every token, including the inline tokens inside blocks. */
export function walkTokens(tokens: Token[], visit: (token: Token) => void): void {
  for (const token of tokens) {
    visit(token);
    if (token.children) {
      walkTokens(token.children, visit);
    }
  }
}

export type FenceKind = 'code' | 'math' | 'mermaid';

/** Tells what a fenced block contains, taking the enabled features into account. */
export function fenceKind(info: string, markdown: MarkdownOptions): FenceKind {
  const language = languageFromInfo(info);
  if (language === 'mermaid' && markdown.mermaid) {
    return 'mermaid';
  }
  if (language === 'math' && markdown.math) {
    return 'math';
  }
  return 'code';
}
