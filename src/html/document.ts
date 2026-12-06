import type { StyleOptions } from '../types';

export interface HtmlDocumentParts {
  title: string;
  bodyHtml: string;
  /** Stylesheets in the order they should apply: base, theme, then user files. */
  stylesheets: string[];
  style: StyleOptions;
  /** When set, relative URLs in the document resolve against this folder. */
  baseHref?: string;
  /** Extra elements for the head, such as the math stylesheet. */
  head?: string[];
  /** Extra elements at the end of the body, such as the diagram script. */
  bodyEnd?: string[];
}

/** All CSS of a document in the order it applies: stylesheets, settings, custom CSS. */
export function documentCss(stylesheets: string[], style: StyleOptions): string[] {
  return [...stylesheets, styleVariables(style), style.customCss].filter((block) => block.trim().length > 0).map(protectStyleBlock);
}

/** Builds a complete, self-contained HTML page. All CSS is inlined. */
export function buildHtmlDocument(parts: HtmlDocumentParts): string {
  const css = documentCss(parts.stylesheets, parts.style)
    .map((block) => `<style>\n${block}\n</style>`)
    .join('\n');

  const base = parts.baseHref ? `<base href="${escapeHtml(parts.baseHref)}">\n` : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${base}<title>${escapeHtml(parts.title)}</title>
${[...(parts.head ?? []), css].join('\n')}
</head>
<body>
<article class="markdown-body">
${parts.bodyHtml}
</article>
${(parts.bodyEnd ?? []).join('\n')}
</body>
</html>
`;
}

// Maps settings to the CSS variables used by the themes. Empty settings are left
// out so the theme's own values apply.
const VARIABLES: Array<[keyof StyleOptions, string]> = [
  ['fontFamily', '--doc-font-family'],
  ['fontSize', '--doc-font-size'],
  ['lineHeight', '--doc-line-height'],
  ['paragraphSpacing', '--doc-paragraph-spacing'],
  ['textColor', '--doc-text-color'],
  ['headingColor', '--doc-heading-color'],
  ['linkColor', '--doc-link-color'],
  ['codeFontFamily', '--doc-code-font-family'],
  ['codeFontSize', '--doc-code-font-size'],
];

export function styleVariables(style: StyleOptions): string {
  const declarations = VARIABLES.map(([key, variable]) => {
    const value = sanitizeCssValue(String(style[key] ?? ''));
    return value ? `  ${variable}: ${value};` : '';
  }).filter(Boolean);

  return declarations.length > 0 ? `:root {\n${declarations.join('\n')}\n}` : '';
}

// A value should never be able to close the declaration or the style block it sits in.
function sanitizeCssValue(value: string): string {
  return value.replace(/[;{}<>]/g, '').trim();
}

function protectStyleBlock(css: string): string {
  return css.replace(/<\/style/gi, '<\\/style');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
