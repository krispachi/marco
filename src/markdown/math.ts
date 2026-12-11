import type MarkdownItFactory from 'markdown-it';
import type { StateBlock, StateInline } from 'markdown-it';

type MarkdownIt = ReturnType<typeof MarkdownItFactory>;

/**
 * Adds math syntax to markdown-it. Recognized forms:
 *
 *   inline   $E = mc^2$   \(E = mc^2\)
 *   block    $$ ... $$    \[ ... \]     (on lines of their own)
 *
 * Fenced ```math blocks are handled by the fence renderer. This plugin only creates
 * "math_inline" and "math_block" tokens whose content is the LaTeX source; how they
 * are drawn is up to the renderer (KaTeX for HTML, Word equations for DOCX).
 *
 * The dollar rules follow Pandoc, so prices such as "$5 and $10" stay plain text:
 * the opening $ must be followed by a non-space character, the closing $ must be
 * preceded by one and must not be followed by a digit.
 */
export function mathPlugin(md: MarkdownIt): void {
  md.inline.ruler.after('escape', 'math_inline', dollarInline);
  // Must run before "escape", which would otherwise turn "\(" into a plain "(".
  md.inline.ruler.before('escape', 'math_inline_paren', parenInline);
  md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'reference', 'blockquote', 'list'] });
}

function dollarInline(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x24 /* $ */) {
    return false;
  }

  // "$$...$$" inside a line is shown as display math.
  const display = src.charCodeAt(start + 1) === 0x24;
  const delimiter = display ? '$$' : '$';
  const contentStart = start + delimiter.length;

  if (!display && (contentStart >= state.posMax || /\s/.test(src[contentStart]))) {
    return false;
  }

  let end = contentStart;
  while ((end = src.indexOf(delimiter, end)) !== -1) {
    if (src.charCodeAt(end - 1) === 0x5c /* \ */) {
      end += 1;
      continue;
    }
    if (!display && (/\s/.test(src[end - 1]) || /[0-9]/.test(src[end + 1] ?? ''))) {
      end += 1;
      continue;
    }
    break;
  }
  if (end === -1 || end === contentStart || end + delimiter.length > state.posMax) {
    return false;
  }

  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = src.slice(contentStart, end).trim();
    token.markup = delimiter;
    token.meta = { display };
  }
  state.pos = end + delimiter.length;
  return true;
}

function parenInline(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x5c || src.charCodeAt(start + 1) !== 0x28 /* \( */) {
    return false;
  }
  const end = src.indexOf('\\)', start + 2);
  if (end === -1 || end > state.posMax) {
    return false;
  }
  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.content = src.slice(start + 2, end).trim();
    token.markup = '\\(';
    token.meta = { display: false };
  }
  state.pos = end + 2;
  return true;
}

function mathBlock(state: StateBlock, startLine: number, endLine: number, silent: boolean): boolean {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) {
    return false;
  }

  const firstLine = state.src.slice(pos, max);
  const open = firstLine.startsWith('$$') ? '$$' : firstLine.startsWith('\\[') ? '\\[' : '';
  if (!open) {
    return false;
  }
  const close = open === '$$' ? '$$' : '\\]';

  pos += open.length;
  let content: string;
  let nextLine = startLine;
  const rest = state.src.slice(pos, max).trimEnd();

  const firstClose = rest.indexOf(close);
  if (firstClose !== -1 && firstClose < rest.length - close.length) {
    // Text after a closing delimiter: inline math or escaped brackets in a paragraph,
    // such as "$$a$$ and $$b$$" or "\[2\] Doe, \[online\]".
    return false;
  } else if (firstClose !== -1) {
    // "$$ x $$" on one line.
    content = rest.slice(0, rest.length - close.length);
  } else {
    const lines = [rest];
    let found = false;
    while (++nextLine < endLine) {
      pos = state.bMarks[nextLine] + state.tShift[nextLine];
      max = state.eMarks[nextLine];
      if (pos < max && state.sCount[nextLine] < state.blkIndent) {
        break;
      }
      const line = state.src.slice(pos, max);
      const trimmed = line.trimEnd();
      if (trimmed.endsWith(close)) {
        lines.push(trimmed.slice(0, trimmed.length - close.length));
        found = true;
        break;
      }
      lines.push(line);
    }
    if (!found) {
      return false;
    }
    content = lines.join('\n');
  }

  if (silent) {
    return true;
  }

  state.line = nextLine + 1;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.content = content.trim();
  token.markup = open;
  token.map = [startLine, state.line];
  return true;
}
