import MarkdownIt from 'markdown-it';
import anchor from 'markdown-it-anchor';
import footnote from 'markdown-it-footnote';
import taskLists from 'markdown-it-task-lists';
import { full as emoji } from 'markdown-it-emoji';
import githubAlerts from 'markdown-it-github-alerts';
import GithubSlugger from 'github-slugger';
import type { Token } from 'markdown-it';
import { languageFromInfo, prepareHighlighter } from './highlighter';
import { katexOptions, loadKatex } from './katex';
import { parseImgTag } from './imgTag';
import { mathPlugin } from './math';
import { tocPlugin } from './toc';
import { fenceKind, walkTokens } from './tokens';
import type { MarkdownOptions } from '../types';

type MarkdownItInstance = ReturnType<typeof MarkdownIt>;

export interface RenderOptions {
  markdown: MarkdownOptions;
  codeTheme: string;
  /**
   * Rewrites the src of Markdown images, for example to keep relative images working
   * when the HTML file is written to another folder, or to embed them as data URIs.
   */
  resolveImage?: (src: string) => string | Promise<string>;
  /** Marks blocks with their source line, so the preview can follow the editor. */
  sourceLines?: boolean;
}

export interface RenderFeatures {
  math: boolean;
  mermaid: boolean;
}

export interface RenderResult {
  html: string;
  warnings: string[];
  features: RenderFeatures;
}

export interface ParsedMarkdown {
  md: MarkdownItInstance;
  tokens: Token[];
  env: Record<string, unknown>;
}

export function parseMarkdown(source: string, markdown: MarkdownOptions, sourceLines = false): ParsedMarkdown {
  const md = createMarkdownIt(markdown, sourceLines);
  const env: Record<string, unknown> = {};
  const tokens = md.parse(source, env);
  return { md, tokens, env };
}

export async function renderMarkdown(source: string, options: RenderOptions): Promise<RenderResult> {
  const { md, tokens, env } = parseMarkdown(source, options.markdown, options.sourceLines);
  const features = detectFeatures(tokens, options.markdown);

  const { highlighter, warnings } = await prepareHighlighter(options.codeTheme, collectLanguages(tokens));
  const katex = features.math ? await loadKatex() : undefined;
  const macros = { ...options.markdown.mathMacros };
  const renderMath = (latex: string, display: boolean) =>
    katex ? katex.renderToString(latex, katexOptions(display, macros, 'htmlAndMathml')) : escapeHtml(latex);

  const images = options.resolveImage ? await resolveImages(tokens, options.resolveImage) : undefined;
  if (images) {
    const renderImage = md.renderer.rules.image!;
    md.renderer.rules.image = (list, index, opts, renderEnv, self) => {
      const token = list[index];
      const src = String(token.attrGet('src') ?? '');
      const resolved = images.get(src);
      if (resolved !== undefined) {
        token.attrSet('src', resolved);
      }
      return renderImage(list, index, opts, renderEnv, self);
    };
  }

  md.renderer.rules.fence = (list, index) => {
    const token = list[index];
    let body: string;
    switch (fenceKind(token.info, options.markdown)) {
      case 'mermaid':
        // Mermaid reads the diagram from the element's text, so the source stays escaped here.
        body = `<div class="mermaid-diagram"><pre class="mermaid">${escapeHtml(token.content)}</pre></div>`;
        break;
      case 'math':
        body = `<div class="math-block">${renderMath(token.content, true)}</div>`;
        break;
      default:
        body = highlighter.highlight(token.content.replace(/\n$/, ''), languageFromInfo(token.info));
    }
    return wrapWithLine(token, body);
  };
  md.renderer.rules.code_block = (list, index) => {
    const token = list[index];
    return wrapWithLine(token, highlighter.highlight(token.content.replace(/\n$/, ''), 'text'));
  };
  md.renderer.rules.math_inline = (list, index) => renderMath(list[index].content, list[index].meta?.display === true);
  md.renderer.rules.math_block = (list, index) =>
    wrapWithLine(list[index], `<div class="math-block">${renderMath(list[index].content, true)}</div>`);

  const html = replacePageBreaks(md.renderer.render(tokens, md.options, env));
  return { html, warnings, features };
}

function createMarkdownIt(markdown: MarkdownOptions, sourceLines: boolean): MarkdownItInstance {
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    breaks: markdown.breaks,
    typographer: markdown.typographer,
  });

  // A fresh slugger per document gives the same heading ids as GitHub,
  // including the "-1", "-2" suffixes for repeated headings.
  const slugger = new GithubSlugger();
  md.use(anchor, { slugify: (text: string) => slugger.slug(text), tabIndex: false });
  md.use(footnote);
  md.use(taskLists, { enabled: false, label: true });
  md.use(githubAlerts);
  md.use(tocPlugin, { min: markdown.tocMinLevel, max: markdown.tocMaxLevel });
  if (markdown.emoji) {
    md.use(emoji);
  }
  if (markdown.math) {
    md.use(mathPlugin);
  }
  md.core.ruler.push('html_images', (state) => {
    state.tokens = htmlImagesAsImages(state.tokens, (type, tag, nesting) => new state.Token(type, tag, nesting), (src) => md.validateLink(src));
  });
  if (sourceLines) {
    md.core.ruler.push('source_lines', (state) => {
      for (const token of state.tokens) {
        if (token.map && token.nesting >= 0 && token.type !== 'inline') {
          token.attrSet('data-line', String(token.map[0]));
        }
      }
    });
  }
  return md;
}

type MakeToken = (type: string, tag: string, nesting: 1 | 0 | -1) => Token;

/**
 * Simple <img> tags (a resized image, see imgTag.ts) become normal image tokens, so
 * every format treats them like Markdown images: embedded in HTML, moved with the
 * output folder, and placed in Word with their size.
 */
function htmlImagesAsImages(tokens: Token[], make: MakeToken, validate: (src: string) => boolean): Token[] {
  const imageToken = (html: string): Token | undefined => {
    const tag = parseImgTag(html);
    if (!tag || !validate(tag.src)) {
      return undefined;
    }
    const token = make('image', 'img', 0);
    token.attrs = [['src', tag.src], ['alt', '']];
    for (const name of ['title', 'width', 'height'] as const) {
      if (tag[name]) {
        token.attrSet(name, tag[name]);
      }
    }
    token.content = tag.alt;
    const text = make('text', '', 0);
    text.content = tag.alt;
    token.children = tag.alt ? [text] : [];
    return token;
  };

  const result: Token[] = [];
  for (const token of tokens) {
    if (token.type === 'inline' && token.children) {
      token.children = token.children.map((child) => (child.type === 'html_inline' ? imageToken(child.content) ?? child : child));
      result.push(token);
      continue;
    }
    const image = token.type === 'html_block' ? imageToken(token.content) : undefined;
    if (!image) {
      result.push(token);
      continue;
    }
    // An image tag on its own line is an HTML block; it becomes a paragraph with the image.
    const open = make('paragraph_open', 'p', 1);
    open.map = token.map;
    open.block = true;
    const inline = make('inline', '', 0);
    inline.map = token.map;
    inline.content = token.content.trim();
    inline.children = [image];
    const close = make('paragraph_close', 'p', -1);
    close.block = true;
    result.push(open, inline, close);
  }
  return result;
}

function detectFeatures(tokens: Token[], markdown: MarkdownOptions): RenderFeatures {
  const features: RenderFeatures = { math: false, mermaid: false };
  walkTokens(tokens, (token) => {
    if (token.type === 'math_inline' || token.type === 'math_block') {
      features.math = true;
    } else if (token.type === 'fence') {
      const kind = fenceKind(token.info, markdown);
      features.math ||= kind === 'math';
      features.mermaid ||= kind === 'mermaid';
    }
  });
  return features;
}

async function resolveImages(tokens: Token[], resolve: (src: string) => string | Promise<string>): Promise<Map<string, string>> {
  const sources = new Set<string>();
  walkTokens(tokens, (token) => {
    const src = token.type === 'image' ? token.attrGet('src') : null;
    if (src) {
      sources.add(String(src));
    }
  });
  const entries = await Promise.all([...sources].map(async (src) => [src, await resolve(src)] as const));
  return new Map(entries);
}

/** Languages of all fenced code blocks, so their grammars can be loaded up front. */
export function collectLanguages(tokens: Token[]): Set<string> {
  const languages = new Set<string>();
  for (const token of tokens) {
    if (token.type === 'fence' && token.info) {
      languages.add(languageFromInfo(token.info));
    }
  }
  return languages;
}

function wrapWithLine(token: Token, html: string): string {
  const line = token.attrGet('data-line');
  return line === null ? `${html}\n` : `<div data-line="${line}">${html}</div>\n`;
}

// Supports both a dedicated comment and an explicit element:
//   <!-- pagebreak -->   <!-- page-break -->   <div class="page-break"></div>
function replacePageBreaks(html: string): string {
  return html.replace(/<!--\s*page-?break\s*-->/gi, '<div class="page-break"></div>');
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
