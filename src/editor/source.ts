// Text helpers shared by the visual editor (in the webview) and the extension.
// No DOM or VS Code APIs here, so they run in both places and in unit tests.

const FRONT_MATTER = /^(﻿?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$))/;

export interface SplitSource {
  /** The front matter block exactly as written, including its fences, or ''. */
  frontMatter: string;
  body: string;
}

/** Separates the front matter, which the visual editor keeps as plain text. */
export function splitFrontMatter(text: string): SplitSource {
  const match = FRONT_MATTER.exec(text);
  return match ? { frontMatter: match[1], body: text.slice(match[1].length) } : { frontMatter: '', body: text };
}

export function joinFrontMatter(frontMatter: string, body: string): string {
  if (!frontMatter.trim()) {
    return body;
  }
  return frontMatter.endsWith('\n') ? frontMatter + body : `${frontMatter}\n${body}`;
}

/** A part of the text that was rewritten: its range before and after. */
export interface RewrittenPart {
  from: number;
  to: number;
  newFrom: number;
  newTo: number;
}

export interface NormalizedMath {
  text: string;
  parts: RewrittenPart[];
}

// \[ ... \] starting a line and ending at the end of a line, with no \] in between (as
// the exporter reads it), and \( ... \). Escaped brackets inside a line, such as the
// citation \[1\], are text for the exporter, so they stay text here too.
const MATH_DELIMITERS = /(?<=^|\n)([ \t]{0,3})\\\[((?:(?!\\\])[\s\S])+?)\\\][ \t]*(?=\n|$)|\\\(([^\n]+?)\\\)/g;

/**
 * Rewrites \( \) and \[ \] math as $ $ and $$ $$, outside code. The visual editor only
 * understands the dollar forms; both mean the same to the exporter. The rewritten
 * parts are returned so the untouched ones can be put back (see restoreUnedited).
 */
export function normalizeMathDelimiters(text: string): NormalizedMath {
  if (!text.includes('\\(') && !text.includes('\\[')) {
    return { text, parts: [] };
  }
  const code = codeRanges(text);
  const parts: RewrittenPart[] = [];
  let result = '';
  let last = 0;
  for (const match of text.matchAll(MATH_DELIMITERS)) {
    const from = match.index;
    const to = from + match[0].length;
    if (code.some(([codeFrom, codeTo]) => from < codeTo && to > codeFrom)) {
      continue;
    }
    const [, indent, block, inline] = match;
    let replacement: string;
    if (block !== undefined) {
      replacement = `${indent}$$\n${block.trim()}\n${indent}$$`;
    } else {
      replacement = `$${inline.trim()}$`;
    }
    result += text.slice(last, from);
    parts.push({ from, to, newFrom: result.length, newTo: result.length + replacement.length });
    result += replacement;
    last = to;
  }
  return { text: result + text.slice(last), parts };
}

/** Ranges of fenced code blocks and inline code spans, which are left alone. */
function codeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const addInline = (from: number, to: number) => {
    for (const match of text.slice(from, to).matchAll(/(`+)[\s\S]*?\1/g)) {
      ranges.push([from + match.index, from + match.index + match[0].length]);
    }
  };
  let fence: { marker: string; from: number } | undefined;
  let offset = 0;
  let proseFrom = 0;
  for (const line of text.split('\n')) {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    const lineEnd = offset + line.length;
    if (fence) {
      if (marker && marker[0] === fence.marker[0] && marker.length >= fence.marker.length && line.trim() === marker) {
        ranges.push([fence.from, lineEnd]);
        fence = undefined;
        proseFrom = lineEnd;
      }
    } else if (marker) {
      addInline(proseFrom, offset);
      fence = { marker, from: offset };
    }
    offset = lineEnd + 1;
  }
  if (fence) {
    ranges.push([fence.from, text.length]);
  } else {
    addInline(proseFrom, text.length);
  }
  return ranges;
}

/**
 * The editor's output is based on the rewritten text. Everything outside the part
 * that was actually edited is taken from the original, so \( \) math the user did not
 * touch keeps its form.
 */
export function restoreUnedited(original: string, normalized: NormalizedMath, output: string): string {
  if (normalized.parts.length === 0) {
    return output;
  }
  const change = minimalChange(normalized.text, output);
  if (!change) {
    return original;
  }
  // Widen the edited range to whole rewritten parts it touches.
  let from = change.start;
  let to = change.end;
  for (const part of normalized.parts) {
    if (part.newFrom < from && from < part.newTo) {
      from = part.newFrom;
    }
    if (part.newFrom < to && to < part.newTo) {
      to = part.newTo;
    }
  }
  const toOriginal = (position: number) => {
    let shift = 0;
    for (const part of normalized.parts) {
      if (part.newTo <= position) {
        shift += part.to - part.from - (part.newTo - part.newFrom);
      }
    }
    return position + shift;
  };
  const edited = output.slice(from, output.length - (normalized.text.length - to));
  return original.slice(0, toOriginal(from)) + edited + original.slice(toOriginal(to));
}

/**
 * Undoes escapes the Markdown writer adds to Marco's own markers, so an edited
 * paragraph still holds a working [[toc]] or a GitHub alert marker such as [!NOTE].
 * Only the edited lines are touched: an escape the author wrote elsewhere stays.
 */
export function restoreMarkers(before: string, after: string): string {
  const change = minimalChange(before, after);
  if (!change) {
    return after;
  }
  const from = after.lastIndexOf('\n', change.start - 1) + 1;
  const lineEnd = after.indexOf('\n', change.start + change.text.length);
  const to = lineEnd === -1 ? after.length : lineEnd;
  return after.slice(0, from) + unescapeMarkers(after.slice(from, to)) + after.slice(to);
}

function unescapeMarkers(markdown: string): string {
  return markdown
    .replace(/^([ \t]*)\\\[\\\[toc\]\]?[ \t]*$/gim, '$1[[toc]]')
    .replace(/^([ \t]*)\\\[toc\][ \t]*$/gim, '$1[toc]')
    .replace(/^([ \t]*)\\\$\{toc\}[ \t]*$/gim, '$1${toc}')
    .replace(/^((?:[ \t]*>)+[ \t]*)\\\[!(note|tip|important|warning|caution)\]/gim, '$1[!$2]');
}

/**
 * The Markdown writer escapes every literal dollar ("\$5"), even where it could never
 * start or end a formula. In the edited lines only, such escapes are removed again
 * when the dollar is safe under the exporter's (Pandoc's) rules:
 * - it cannot close a formula: a space (or the line start) is before it, or a digit after it;
 * - it cannot open one: a space follows it, or no dollar later in the paragraph could close.
 */
export function restoreDollars(before: string, after: string): string {
  const change = minimalChange(before, after);
  if (!change || !after.includes('\\$')) {
    return after;
  }
  const editedEnd = change.start + change.text.length;
  const from = after.lastIndexOf('\n', change.start - 1) + 1;
  const lineEnd = after.indexOf('\n', editedEnd);
  const to = lineEnd === -1 ? after.length : lineEnd;
  const code = codeRanges(after);

  let result = '';
  let last = from;
  for (let index = after.indexOf('\\$', from); index !== -1 && index < to; index = after.indexOf('\\$', index + 2)) {
    if (after[index - 1] === '\\' || code.some(([codeFrom, codeTo]) => index >= codeFrom && index < codeTo)) {
      continue;
    }
    const previous = after[index - 1] ?? '\n';
    const next = after[index + 2] ?? '\n';
    const cannotClose = /[\s(]/.test(previous) || /\d/.test(next);
    const paragraphEnd = after.indexOf('\n\n', index);
    const rest = after.slice(index + 2, paragraphEnd === -1 ? after.length : paragraphEnd);
    // A raw dollar after a non-space character, not followed by a digit, could close.
    const cannotOpen = /\s/.test(next) || !/(?<=[^\s\\])\$(?!\d)/.test(rest);
    if (cannotClose && cannotOpen) {
      result += after.slice(last, index);
      last = index + 1;
    }
  }
  return after.slice(0, from) + result + after.slice(last);
}

export interface TextChange {
  start: number;
  end: number;
  text: string;
}

/**
 * The smallest single replacement that turns `before` into `after`: the common start
 * and end are left alone. Keeps edits, undo steps and the cursor in other editors small.
 */
export function minimalChange(before: string, after: string): TextChange | undefined {
  if (before === after) {
    return undefined;
  }
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) {
    start++;
  }
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore--;
    endAfter--;
  }
  // Do not split a surrogate pair or a CRLF line ending at either edge.
  while (start > 0 && (isLowSurrogate(before.charCodeAt(start)) || (before[start] === '\n' && before[start - 1] === '\r'))) {
    start--;
  }
  while (
    endBefore < before.length &&
    (isLowSurrogate(before.charCodeAt(endBefore)) || (before[endBefore] === '\n' && before[endBefore - 1] === '\r'))
  ) {
    endBefore++;
    endAfter++;
  }
  return { start, end: endBefore, text: after.slice(start, endAfter) };
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
