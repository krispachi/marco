import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { convertToDocx } from '../src/docx/index';
import { readImageInfo } from '../src/docx/imageSize';
import { loadImages, collectImageSources } from '../src/docx/images';
import { prepareMathml, sanitizeOmml } from '../src/docx/math';
import { firstFontFamily, lengthToPt, lineSpacing, parseColor } from '../src/docx/units';
import { prepareHighlighter } from '../src/markdown/highlighter';
import { collectLanguages, parseMarkdown } from '../src/markdown/renderer';
import type { DocumentOptions } from '../src/types';
import { defaultDocumentOptions } from './helpers';

// A 2x1 pixel PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADklEQVR4nGP4z8DAwMAAAAQAAf8B2pVuAAAAAElFTkSuQmCC',
  'base64',
);

async function docxXml(source: string, adjust?: (options: DocumentOptions) => void) {
  const options = defaultDocumentOptions();
  adjust?.(options);
  const { tokens } = parseMarkdown(source, options.markdown);
  const { highlighter } = await prepareHighlighter(options.style.codeTheme, collectLanguages(tokens));
  const { images } = await loadImages(collectImageSources(tokens), { sourceDir: process.cwd(), allowRemote: false, timeoutMs: 1000 });
  const result = await convertToDocx({ tokens, title: 'Test', options, highlighter, images, diagrams: [] });
  const files = unzipSync(result.data);
  const read = (name: string) => (files[name] ? strFromU8(files[name]) : '');
  return { document: read('word/document.xml'), read, notices: result.notices };
}

test('writes headings, lists, links, tables and footnotes to Word', async () => {
  const source = [
    '# Title',
    '',
    'Text with **bold**, *italic*, `code` and a [link](https://example.com).[^1]',
    '',
    '- one',
    '  - nested',
    '- [x] done',
    '',
    '3. three',
    '4. four',
    '',
    '| A | B |',
    '|:-:|--:|',
    '| 1 | 2 |',
    '',
    '[Back to title](#title)',
    '',
    '[^1]: The note.',
  ].join('\n');
  const { document, read } = await docxXml(source);

  assert.match(document, /<w:pStyle w:val="Heading1"\/>/);
  assert.match(document, /<w:bookmarkStart [^>]*w:name="h_title"/);
  assert.match(document, /<w:b\/>/);
  assert.match(document, /<w:i\/>/);
  assert.match(document, /<w:rFonts w:ascii="Consolas"/);
  assert.match(document, /<w:hyperlink [^>]*r:id=/);
  assert.match(document, /<w:hyperlink [^>]*w:anchor="h_title"/);
  assert.match(document, /<w:numPr>/);
  assert.match(document, /☒/);
  assert.match(document, /<w:tbl>/);
  assert.match(document, /<w:jc w:val="center"\/>/);
  assert.match(document, /<w:footnoteReference w:id="1"\/>/);
  assert.match(read('word/footnotes.xml'), /The note\./);
  assert.match(read('word/numbering.xml'), /<w:start w:val="3"\/>/);
});

test('turns math into native Word equations', async () => {
  const { document, notices } = await docxXml('Inline $\\frac{a}{b}$ and\n\n$$\\ce{H2O}$$');
  assert.match(document, /<m:oMath[ >]/);
  assert.match(document, /<m:oMathPara>/);
  assert.match(document, /<m:f>/);
  assert.doesNotMatch(document, /m:val="undefined"/);
  assert.deepEqual(notices, []);
});

test('writes math as LaTeX text when asked to', async () => {
  const { document } = await docxXml('$x^2$', (options) => {
    options.docx.math = 'text';
  });
  assert.doesNotMatch(document, /<m:oMath/);
  assert.match(document, /x\^2/);
});

test('writes code with colors and diagrams as text', async () => {
  const { document } = await docxXml('```js\nconst a = 1;\n```\n\n```mermaid\ngraph TD; A-->B\n```');
  // github-light has a white background, so the theme gray is used, as in the PDF.
  assert.match(document, /<w:shd [^>]*w:fill="F6F8FA"/);
  assert.match(document, /<w:color w:val="D73A49"\/>/);
  assert.match(document.replace(/<[^>]+>/g, ''), /graph TD; A--&gt;B/);
});

test('uses page size, orientation, margins, header and footer', async () => {
  const { document, read } = await docxXml('text', (options) => {
    options.pdf.format = 'Letter';
    options.pdf.landscape = true;
    options.pdf.margin = { top: '1in', right: '1in', bottom: '1in', left: '2cm' };
  });
  assert.match(document, /<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"\/>/);
  assert.match(document, /w:left="1134"/);
  assert.match(read('word/header1.xml'), /Test/);
  assert.match(read('word/footer1.xml'), /PAGE/);
  assert.match(read('word/footer1.xml'), /NUMPAGES/);
});

test('embeds images and keeps page breaks', async () => {
  const dataUri = `data:image/png;base64,${PNG.toString('base64')}`;
  const { document, read } = await docxXml(`![dot](${dataUri})\n\n<!-- pagebreak -->\n\nNext page`);
  assert.match(document, /<w:drawing>/);
  assert.match(document, /<w:pageBreakBefore\/>/);
  assert.ok(read('[Content_Types].xml').includes('png'));
});

test('gives resized images (an <img> tag with a width) their size', async () => {
  const dataUri = `data:image/png;base64,${PNG.toString('base64')}`;
  const { document } = await docxXml(`Text <img src="${dataUri}" alt="dot" width="100"> after.\n\n<img src="${dataUri}" alt="half" width="50%">`);
  // 100 by 50 pixels (the image is 2 by 1), at 9525 EMU per pixel.
  assert.match(document, /<wp:extent cx="952500" cy="476250"\/>/);
  assert.equal((document.match(/<w:drawing>/g) ?? []).length, 2);
  assert.doesNotMatch(document, /&lt;img/);
});

test('applies the theme and the style settings', async () => {
  const { read } = await docxXml('# Title', (options) => {
    options.style.theme = 'academic';
    options.style.fontSize = '12pt';
    options.style.linkColor = 'rgb(255, 0, 0)';
  });
  const styles = read('word/styles.xml');
  assert.match(styles, /w:ascii="Cambria"/);
  assert.match(styles, /<w:sz w:val="24"\/>/);
  assert.match(styles, /<w:color w:val="FF0000"\/>/);
});

test('converts CSS values to Word units', () => {
  assert.equal(lengthToPt('2.54cm', 11, 0).toFixed(2), '72.00');
  assert.equal(lengthToPt('16px', 11, 0), 12);
  assert.equal(lengthToPt('1.5em', 10, 0), 15);
  assert.equal(lengthToPt('nonsense', 11, 7), 7);
  assert.deepEqual(lineSpacing('1.15', 11, 1), { line: 276, lineRule: 'auto' });
  assert.deepEqual(lineSpacing('18pt', 11, 1), { line: 360, lineRule: 'exact' });
  assert.equal(parseColor('#abc'), 'AABBCC');
  assert.equal(parseColor('rgba(0, 0, 0, 0.5)'), '808080');
  assert.equal(parseColor('teal'), '008080');
  assert.equal(parseColor('not a color'), undefined);
  assert.equal(firstFontFamily('-apple-system, BlinkMacSystemFont, "Segoe UI", Arial'), 'Segoe UI');
  assert.equal(firstFontFamily('serif'), 'Times New Roman');
});

test('reads image sizes from their headers', () => {
  assert.deepEqual(readImageInfo(PNG), { type: 'png', width: 2, height: 1 });
  assert.equal(readImageInfo(Buffer.from('<svg></svg>')), undefined);
});

test('cleans up converted equations for Word', () => {
  assert.equal(
    prepareMathml('<span><math><semantics><mrow><mphantom>X</mphantom><mpadded width="0">2</mpadded></mrow><annotation encoding="application/x-tex">x</annotation></semantics></math></span>'),
    '<math><mrow><mrow>2</mrow></mrow></math>',
  );
  assert.equal(
    sanitizeOmml('<m:oMath><m:e><m:r><m:t>i</m:t></m:r>=</m:e><m:sty m:val="undefined"/></m:oMath>'),
    '<m:oMath><m:e><m:r><m:t>i</m:t></m:r><m:r><m:t xml:space="preserve">=</m:t></m:r></m:e></m:oMath>',
  );
  // An empty base gets an invisible character instead of a placeholder box.
  assert.equal(
    sanitizeOmml('<m:oMath><m:sSub><m:sSubPr><m:ctrlPr/></m:sSubPr><m:e></m:e><m:sub><m:r><m:t>2</m:t></m:r></m:sub></m:sSub></m:oMath>'),
    '<m:oMath><m:sSub><m:sSubPr><m:ctrlPr/></m:sSubPr><m:e><m:r><m:t>​</m:t></m:r></m:e><m:sub><m:r><m:t>2</m:t></m:r></m:sub></m:sSub></m:oMath>',
  );
  // Parentheses around a matrix become a delimiter that grows with it.
  assert.equal(
    sanitizeOmml('<m:oMath><m:r><m:t xml:space="preserve">(</m:t></m:r><m:m><m:mr/></m:m><m:r><m:t>)</m:t></m:r></m:oMath>'),
    '<m:oMath><m:d><m:dPr><m:begChr m:val="("/><m:endChr m:val=")"/></m:dPr><m:e><m:m><m:mr/></m:m></m:e></m:d></m:oMath>',
  );
});

test('recognizes SVG and WebP images and keeps an SVG next to its picture', async () => {
  const svg = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="2" height="1"></svg>');
  const webp = Buffer.from('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ', 'latin1');
  const loaded = await loadImages([`data:image/svg+xml;base64,${svg.toString('base64')}`, `data:image/webp;base64,${webp.toString('base64')}`], {
    sourceDir: process.cwd(),
    allowRemote: false,
    timeoutMs: 1000,
  });
  assert.deepEqual(
    loaded.convertible.map((image) => image.mime),
    ['image/svg+xml', 'image/webp'],
  );
  assert.equal(loaded.problems.length, 0);

  // The exporter draws the picture with a browser; here a PNG stands in for it.
  const options = defaultDocumentOptions();
  const { tokens } = parseMarkdown('![logo](logo.svg)', options.markdown);
  const { highlighter } = await prepareHighlighter(options.style.codeTheme, collectLanguages(tokens));
  const images = new Map([['logo.svg', { data: new Uint8Array(PNG), type: 'png' as const, width: 2, height: 1, svg: new Uint8Array(svg) }]]);
  const result = await convertToDocx({ tokens, title: 'Test', options, highlighter, images, diagrams: [] });
  const names = Object.keys(unzipSync(result.data));
  assert.ok(names.some((name) => name.startsWith('word/media/') && name.endsWith('.svg')));
  assert.ok(names.some((name) => name.startsWith('word/media/') && name.endsWith('.png')));
});
