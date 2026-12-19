import assert from 'node:assert/strict';
import { test } from 'node:test';
import { strFromU8, unzipSync } from 'fflate';
import { convertToDocx } from '../src/docx/index';
import { prepareHighlighter } from '../src/markdown/highlighter';
import { parseMarkdown } from '../src/markdown/renderer';
import { readFontInfo } from '../src/render/fontInfo';
import { pageSize } from '../src/render/paper';
import { defaultDocumentOptions } from './helpers';

/** A tiny font file with only a name table and an OS/2 table, enough for readFontInfo. */
function fakeFont(family: string, weight: number, italic: boolean, kind: 'ttf' | 'otf' | 'woff' = 'ttf'): Uint8Array {
  const nameText = Buffer.from(family, 'utf16le').swap16();
  const name = Buffer.alloc(18 + nameText.length);
  name.writeUInt16BE(0, 0);
  name.writeUInt16BE(1, 2);
  name.writeUInt16BE(18, 4);
  name.writeUInt16BE(3, 6); // Windows
  name.writeUInt16BE(1, 8);
  name.writeUInt16BE(0x409, 10);
  name.writeUInt16BE(1, 12); // family
  name.writeUInt16BE(nameText.length, 14);
  name.writeUInt16BE(0, 16);
  nameText.copy(name, 18);
  const os2 = Buffer.alloc(96);
  os2.writeUInt16BE(weight, 4);
  os2.writeUInt16BE(italic ? 1 : 0x40, 62);
  const tables: Array<[string, Buffer]> = [['OS/2', os2], ['name', name]];

  if (kind === 'woff') {
    const header = Buffer.alloc(44 + tables.length * 20);
    header.write('wOFF', 0, 'latin1');
    header.writeUInt16BE(tables.length, 12);
    let offset = header.length;
    tables.forEach(([tag, data], index) => {
      const record = 44 + index * 20;
      header.write(tag, record, 'latin1');
      header.writeUInt32BE(offset, record + 4);
      header.writeUInt32BE(data.length, record + 8);
      header.writeUInt32BE(data.length, record + 12);
      offset += data.length;
    });
    return new Uint8Array(Buffer.concat([header, ...tables.map(([, data]) => data)]));
  }
  const header = Buffer.alloc(12 + tables.length * 16);
  if (kind === 'otf') {
    header.write('OTTO', 0, 'latin1');
  } else {
    header.writeUInt32BE(0x00010000, 0);
  }
  header.writeUInt16BE(tables.length, 4);
  let offset = header.length;
  tables.forEach(([tag, data], index) => {
    const record = 12 + index * 16;
    header.write(tag, record, 'latin1');
    header.writeUInt32BE(offset, record + 8);
    header.writeUInt32BE(data.length, record + 12);
    offset += data.length;
  });
  return new Uint8Array(Buffer.concat([header, ...tables.map(([, data]) => data)]));
}

test('reads the family, weight and style of font files', () => {
  assert.deepEqual(readFontInfo(fakeFont('Open Sans', 700, false), 'x.ttf'), { family: 'Open Sans', weight: 700, style: 'normal', format: 'truetype' });
  assert.deepEqual(readFontInfo(fakeFont('Lora', 400, true, 'otf'), 'x.otf'), { family: 'Lora', weight: 400, style: 'italic', format: 'opentype' });
  assert.deepEqual(readFontInfo(fakeFont('Inter', 300, false, 'woff'), 'x.woff'), { family: 'Inter', weight: 300, style: 'normal', format: 'woff' });
  // WOFF2 tables are compressed, so the file name is used.
  const woff2 = new Uint8Array(64);
  woff2.set(Buffer.from('wOF2', 'latin1'));
  assert.deepEqual(readFontInfo(woff2, 'fonts/SourceSerif_Pro-SemiboldItalic.woff2'), { family: 'Source Serif Pro', weight: 600, style: 'italic', format: 'woff2' });
  assert.equal(readFontInfo(new Uint8Array(Buffer.from('not a font at all')), 'readme.ttf'), undefined);
});

test('works out paper sizes, custom ones included', () => {
  const pdf = { format: 'F4' as const, landscape: false, width: '', height: '' };
  assert.deepEqual(pageSize(pdf), { width: '215mm', height: '330mm' });
  assert.deepEqual(pageSize({ ...pdf, landscape: true }), { width: '330mm', height: '215mm' });
  assert.deepEqual(pageSize({ ...pdf, format: 'Custom', width: '16 cm', height: '24cm' }), { width: '16cm', height: '24cm' });
  // A custom size that is not a length falls back to A4.
  assert.deepEqual(pageSize({ ...pdf, format: 'Custom', width: 'wide', height: '24cm' }), { width: '210mm', height: '297mm' });
});

test('uses the paper size in Word and embeds TrueType fonts', async () => {
  const options = defaultDocumentOptions();
  options.pdf.format = 'Custom';
  options.pdf.width = '100mm';
  options.pdf.height = '200mm';
  const { tokens } = parseMarkdown('Text', options.markdown);
  const { highlighter } = await prepareHighlighter(options.style.codeTheme, []);
  const regular = fakeFont('Open Sans', 400, false);
  const result = await convertToDocx({
    tokens,
    title: 'Test',
    options,
    highlighter,
    images: new Map(),
    diagrams: [],
    fonts: [{ name: 'Open Sans', regular, bold: fakeFont('Open Sans', 700, false) }],
  });
  const files = unzipSync(result.data);
  const documentXml = strFromU8(files['word/document.xml']);
  // 100 mm and 200 mm in twips.
  assert.match(documentXml, /<w:pgSz w:w="5669" w:h="11339"/);
  const fontTable = strFromU8(files['word/fontTable.xml']);
  assert.match(fontTable, /w:name="Open Sans"/);
  assert.match(fontTable, /<w:embedRegular /);
  assert.match(fontTable, /<w:embedBold /);
  assert.equal(Object.keys(files).filter((name) => name.endsWith('.odttf')).length, 2);
});
