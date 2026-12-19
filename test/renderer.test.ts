import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHtmlDocument, styleVariables } from '../src/html/document';
import { extractFrontMatter } from '../src/markdown/frontMatter';
import { parseImgTag, sizeInPixels, writeImgTag } from '../src/markdown/imgTag';
import { prepareHighlighter } from '../src/markdown/highlighter';
import { renderMarkdown } from '../src/markdown/renderer';
import { applyOverrides } from '../src/settings/overrides';
import { defaultDocumentOptions } from './helpers';

const markdown = defaultDocumentOptions().markdown;

test('renders GitHub flavored Markdown', async () => {
  const source = [
    '# Title',
    '',
    '| A | B |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '- [x] done',
    '- [ ] todo',
    '',
    '~~old~~ :smile:',
    '',
    'Text with a note.[^1]',
    '',
    '[^1]: The note.',
    '',
    '> [!WARNING]',
    '> Careful.',
  ].join('\n');

  const { html } = await renderMarkdown(source, { markdown, codeTheme: 'github-light' });

  assert.match(html, /<h1 id="title">Title<\/h1>/);
  assert.match(html, /<table>/);
  assert.match(html, /class="task-list-item-checkbox"[^>]*checked/);
  assert.match(html, /<s>old<\/s>/);
  assert.match(html, /😄/);
  assert.match(html, /class="footnotes"/);
  assert.match(html, /markdown-alert-warning/);
});

test('gives repeated headings unique ids like GitHub', async () => {
  const { html } = await renderMarkdown('## Setup\n\n## Setup', { markdown, codeTheme: 'github-light' });
  assert.match(html, /id="setup"/);
  assert.match(html, /id="setup-1"/);
});

test('highlights code with matching background and text colors', async () => {
  const { html, warnings } = await renderMarkdown('```js {1}\nconst a = 1;\n```', {
    markdown,
    codeTheme: 'github-dark',
  });
  assert.deepEqual(warnings, []);
  assert.match(html, /<pre class="shiki github-dark" style="background-color:#24292e;color:#e1e4e8"/);
});

test('gives code blocks of white themes the page theme gray instead', async () => {
  const { html } = await renderMarkdown('```js\nconst a = 1;\n```\n\n```\nplain\n```', { markdown, codeTheme: 'github-light' });
  assert.equal((html.match(/<pre class="shiki github-light" style="background-color:var\(--doc-subtle-background, #f6f8fa\);color:#24292e"/g) ?? []).length, 2);
  const { highlighter } = await prepareHighlighter('github-light', ['js']);
  assert.equal(highlighter.tokenize('const a = 1;', 'js').background, '');
  assert.equal((await prepareHighlighter('github-dark', ['js'])).highlighter.tokenize('x', 'js').background.toLowerCase(), '#24292e');
});

test('falls back to the default theme and plain text for unknown names', async () => {
  const { html, warnings } = await renderMarkdown('```nolanguage\nplain\n```', {
    markdown,
    codeTheme: 'no-such-theme',
  });
  assert.equal(warnings.length, 1);
  assert.match(html, /class="shiki github-light"/);
  assert.match(html, /plain/);
});

test('turns page break comments into page break elements', async () => {
  const { html } = await renderMarkdown('One\n\n<!-- pagebreak -->\n\nTwo', { markdown, codeTheme: 'github-light' });
  assert.match(html, /<div class="page-break"><\/div>/);
});

test('rewrites image paths when asked to', async () => {
  const { html } = await renderMarkdown('![x](img/a.png)', {
    markdown,
    codeTheme: 'github-light',
    resolveImage: (src) => `../${src}`,
  });
  assert.match(html, /src="\.\.\/img\/a\.png"/);
});

test('extracts front matter and applies valid overrides only', () => {
  const source = '---\ntitle: Report\npdf:\n  format: Letter\n  margin:\n    top: 30mm\n  landscape: maybe\nstyle:\n  fontSize: 12\n  unknown: 1\n---\n# Body\n';
  const { data, body } = extractFrontMatter(source);

  assert.equal(data.title, 'Report');
  assert.equal(body, '# Body\n');

  const { options, ignored } = applyOverrides(defaultDocumentOptions(), data);
  assert.equal(options.pdf.format, 'Letter');
  assert.equal(options.pdf.margin.top, '30mm');
  assert.equal(options.pdf.margin.left, '2.54cm');
  assert.equal(options.pdf.landscape, false);
  assert.equal(options.style.fontSize, '12');
  assert.deepEqual(ignored.sort(), ['pdf.landscape', 'style.unknown']);
});

test('reports invalid front matter instead of failing', () => {
  const result = extractFrontMatter('---\na: [unclosed\n---\ntext');
  assert.ok(result.error);
  assert.equal(result.body, 'text');
});

test('only writes CSS variables for settings that are set', () => {
  const style = defaultDocumentOptions().style;
  assert.equal(styleVariables(style), '');

  style.linkColor = 'red; } body { display: none';
  assert.equal(styleVariables(style), ':root {\n  --doc-link-color: red  body  display: none;\n}');
});

test('keeps custom CSS from closing its style element', () => {
  const style = { ...defaultDocumentOptions().style, customCss: '</style><script>alert(1)</script>' };
  const html = buildHtmlDocument({ title: 'T', bodyHtml: '', stylesheets: [], style });
  assert.doesNotMatch(html, /<\/style><script>/);
});

test('escaped brackets in a paragraph stay text, display math still works', async () => {
  const { html } = await renderMarkdown('\\[2\\] Doe 2021 \\[online\\]\n\n$$a$$ and $$b$$\n\n\\[ x^2 \\]\n', { markdown, codeTheme: 'github-light' });
  assert.match(html, /<p>\[2\] Doe 2021 \[online\]<\/p>/);
  assert.match(html, /x\^2<\/annotation>/);
});

test('reads simple <img> tags as images, with their size', async () => {
  const source = ['<img src="pic one.png" alt="A &amp; B" width="120">', '', 'Text <img src=\'b.png\' alt="B" width="50%"> more.', '', '<img src="c.png" style="border: 1px">'].join('\n');
  const { html } = await renderMarkdown(source, {
    markdown,
    codeTheme: 'github-light',
    resolveImage: (src) => `resolved/${src}`,
  });
  assert.match(html, /<p><img src="resolved\/pic one.png" alt="A &amp; B" width="120"><\/p>/);
  assert.match(html, /Text <img src="resolved\/b.png" alt="B" width="50%"> more\./);
  // Tags with other attributes stay HTML, untouched.
  assert.match(html, /<img src="c.png" style="border: 1px">/);
});

test('parses and writes image tags', () => {
  assert.deepEqual(parseImgTag('<img src="a.png" alt="x" width="320" />'), { src: 'a.png', alt: 'x', title: '', width: '320', height: '' });
  assert.equal(parseImgTag('<img src="a.png" width="wide">')?.width, '');
  assert.equal(parseImgTag('<img alt="no source">'), undefined);
  assert.equal(parseImgTag('<img src="a.png" onerror="x()">'), undefined);
  assert.equal(parseImgTag('<img src="a.png"> and text'), undefined);
  assert.equal(writeImgTag({ src: 'a "b".png', alt: 'x<y', width: '80' }), '<img src="a &quot;b&quot;.png" alt="x&lt;y" width="80">');
  assert.deepEqual(parseImgTag(writeImgTag({ src: 'a & b.png', alt: 'Ä', title: 't', width: '10' })), { src: 'a & b.png', alt: 'Ä', title: 't', width: '10', height: '' });
  assert.equal(sizeInPixels('50%', 600), 300);
  assert.equal(sizeInPixels('120px', 600), 120);
  assert.equal(sizeInPixels('', 600), undefined);
});
