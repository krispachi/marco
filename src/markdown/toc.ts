import type MarkdownItFactory from 'markdown-it';
import type { StateBlock, Token } from 'markdown-it';

type MarkdownIt = ReturnType<typeof MarkdownItFactory>;

export interface HeadingEntry {
  level: number;
  text: string;
  id: string;
}

export interface TocRange {
  min: number;
  max: number;
}

// A table of contents placeholder on a line of its own: [[toc]], [toc] or ${toc}.
const PLACEHOLDER = /^(?:\[\[toc\]\]|\[toc\]|\$\{toc\})$/i;

/** Replaces a table of contents placeholder with a list of links to the headings. */
export function tocPlugin(md: MarkdownIt, range: TocRange): void {
  md.block.ruler.before('paragraph', 'toc', (state: StateBlock, startLine: number, _endLine: number, silent: boolean) => {
    if (state.sCount[startLine] - state.blkIndent >= 4) {
      return false;
    }
    const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]).trim();
    if (!PLACEHOLDER.test(line)) {
      return false;
    }
    if (!silent) {
      const token = state.push('toc', 'nav', 0);
      token.block = true;
      token.map = [startLine, startLine + 1];
    }
    state.line = startLine + 1;
    return true;
  });

  md.renderer.rules.toc = (tokens, index) => {
    const entries = headingEntries(tokens, range);
    const line = tokens[index].attrGet('data-line');
    const lineAttr = line === null ? '' : ` data-line="${line}"`;
    return `<nav class="table-of-contents"${lineAttr}>${nestedList(entries)}</nav>\n`;
  };
}

/** Lists the headings of a parsed document within the given levels, with their anchor ids. */
export function headingEntries(tokens: Token[], range: TocRange): HeadingEntry[] {
  const min = clampLevel(range.min);
  const max = Math.max(min, clampLevel(range.max));
  const entries: HeadingEntry[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type !== 'heading_open') {
      continue;
    }
    const level = Number(token.tag.slice(1));
    const id = token.attrGet('id');
    if (level < min || level > max || !id) {
      continue;
    }
    entries.push({ level, text: plainText(tokens[i + 1]?.children ?? []), id: String(id) });
  }
  return entries;
}

/** The readable text of inline tokens, without any markup. */
export function plainText(children: Token[]): string {
  return children
    .map((child) => {
      switch (child.type) {
        case 'text':
        case 'code_inline':
        case 'emoji':
        case 'math_inline':
          return child.content;
        case 'softbreak':
        case 'hardbreak':
          return ' ';
        default:
          return child.children ? plainText(child.children) : '';
      }
    })
    .join('');
}

function nestedList(entries: HeadingEntry[]): string {
  if (entries.length === 0) {
    return '';
  }
  let html = '';
  const stack: number[] = [];

  for (const entry of entries) {
    if (stack.length === 0 || entry.level > stack[stack.length - 1]) {
      html += '<ul>';
      stack.push(entry.level);
    } else {
      html += '</li>';
      while (stack.length > 1 && entry.level < stack[stack.length - 1]) {
        html += '</ul></li>';
        stack.pop();
      }
    }
    html += `<li><a href="#${escapeAttribute(entry.id)}">${escapeText(entry.text)}</a>`;
  }
  html += '</li>';
  while (stack.length > 1) {
    html += '</ul></li>';
    stack.pop();
  }
  return html + '</ul>';
}

function clampLevel(level: number): number {
  return Math.min(6, Math.max(1, Math.round(Number(level) || 1)));
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAttribute(text: string): string {
  return escapeText(text).replace(/"/g, '&quot;');
}
