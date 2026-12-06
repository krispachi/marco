import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderMarkdown, parseMarkdown } from '../src/markdown/renderer';
import { headingEntries } from '../src/markdown/toc';
import { applyOverrides, nestDraft } from '../src/settings/overrides';
import { defaultDocumentOptions } from './helpers';

const markdown = defaultDocumentOptions().markdown;

test('renders inline and block math with KaTeX', async () => {
  const source = 'Energy $E = mc^2$ here.\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n```math\na^2 + b^2 = c^2\n```';
  const { html, features } = await renderMarkdown(source, { markdown, codeTheme: 'github-light' });
  assert.equal(features.math, true);
  assert.equal((html.match(/class="katex"/g) ?? []).length, 3);
  assert.equal((html.match(/class="katex-display"/g) ?? []).length, 2);
});

test('keeps prices and escaped dollars as plain text', async () => {
  const { html, features } = await renderMarkdown('It costs $5 and $10.\n\nEscaped \\$x\\$ stays.', { markdown, codeTheme: 'github-light' });
  assert.equal(features.math, false);
  assert.match(html, /It costs \$5 and \$10\./);
  assert.match(html, /Escaped \$x\$ stays\./);
});

test('supports chemistry formulas and custom macros', async () => {
  const options = { ...markdown, mathMacros: { '\\RR': '\\mathbb{R}' } };
  const { html } = await renderMarkdown('$\\ce{H2O}$ and $x \\in \\RR$', { markdown: options, codeTheme: 'github-light' });
  assert.doesNotMatch(html, /katex-error/);
  assert.match(html, /mathbb|ℝ/);
});

test('leaves math alone when it is turned off', async () => {
  const { html, features } = await renderMarkdown('$x$', { markdown: { ...markdown, math: false }, codeTheme: 'github-light' });
  assert.equal(features.math, false);
  assert.match(html, /\$x\$/);
});

test('prepares Mermaid blocks for drawing', async () => {
  const { html, features } = await renderMarkdown('```mermaid\ngraph TD; A-->B\n```', { markdown, codeTheme: 'github-light' });
  assert.equal(features.mermaid, true);
  assert.match(html, /<pre class="mermaid">graph TD; A--&gt;B\n<\/pre>/);
});

test('builds a table of contents from the headings', async () => {
  const source = '# Title\n\n[[toc]]\n\n## One\n\n### One A\n\n#### Too deep\n\n## Two';
  const { html } = await renderMarkdown(source, { markdown, codeTheme: 'github-light' });
  assert.match(html, /<nav class="table-of-contents"><ul><li><a href="#title">Title<\/a><ul><li><a href="#one">One<\/a><ul><li><a href="#one-a">One A<\/a><\/li><\/ul><\/li><li><a href="#two">Two<\/a><\/li><\/ul><\/li><\/ul><\/nav>/);
  assert.doesNotMatch(html, /href="#too-deep"/);

  const { tokens } = parseMarkdown(source, markdown);
  assert.deepEqual(
    headingEntries(tokens, { min: 2, max: 2 }).map((entry) => entry.id),
    ['one', 'two'],
  );
});

test('marks blocks with source lines for the preview', async () => {
  const { html } = await renderMarkdown('# A\n\ntext\n\n```js\nx\n```', { markdown, codeTheme: 'github-light', sourceLines: true });
  assert.match(html, /<h1 id="a" data-line="0">/);
  assert.match(html, /<p data-line="2">/);
  assert.match(html, /<div data-line="4"><pre class="shiki/);
});

test('resolves images asynchronously, for example to embed them', async () => {
  const { html } = await renderMarkdown('![a](a.png)', {
    markdown,
    codeTheme: 'github-light',
    resolveImage: async (src) => `data:image/png;base64,${src.length}`,
  });
  assert.match(html, /src="data:image\/png;base64,5"/);
});

test('merges math macros from front matter and applies preview drafts', () => {
  const base = defaultDocumentOptions();
  base.markdown.mathMacros = { '\\a': 'a' };
  const { options, applied } = applyOverrides(base, { markdown: { mathMacros: { '\\b': 'b' } } });
  assert.deepEqual(options.markdown.mathMacros, { '\\a': 'a', '\\b': 'b' });
  assert.deepEqual(applied, ['markdown.mathMacros']);

  const drafted = applyOverrides(base, nestDraft({ 'style.fontSize': '14pt', 'pdf.landscape': true })).options;
  assert.equal(drafted.style.fontSize, '14pt');
  assert.equal(drafted.pdf.landscape, true);
});
