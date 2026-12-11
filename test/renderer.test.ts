import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHtmlDocument, styleVariables } from '../src/html/document';
import { extractFrontMatter } from '../src/markdown/frontMatter';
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
