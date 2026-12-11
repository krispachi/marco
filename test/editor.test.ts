import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import {
  joinFrontMatter,
  minimalChange,
  normalizeMathDelimiters,
  restoreDollars,
  restoreMarkers,
  restoreUnedited,
  splitFrontMatter,
} from '../src/editor/source';
import { WEBVIEW_TEXTS } from '../src/editor/texts';

test('front matter is split off and joined back unchanged', () => {
  const text = '---\ntitle: A\n---\n\n# Hi\n';
  const split = splitFrontMatter(text);
  assert.equal(split.frontMatter, '---\ntitle: A\n---\n');
  assert.equal(split.body, '\n# Hi\n');
  assert.equal(joinFrontMatter(split.frontMatter, split.body), text);
  assert.deepEqual(splitFrontMatter('# No front matter'), { frontMatter: '', body: '# No front matter' });
});

test('\\( \\) and \\[ \\] become dollar math, but not inside code', () => {
  const source = 'Text \\( a + b \\) and `\\(code\\)`.\n\n\\[\nx^2\n\\]\n\n```\n\\(kept\\)\n```\n';
  const result = normalizeMathDelimiters(source);
  assert.equal(result.text, 'Text $a + b$ and `\\(code\\)`.\n\n$$\nx^2\n$$\n\n```\n\\(kept\\)\n```\n');
  assert.equal(result.parts.length, 2);
  assert.deepEqual(normalizeMathDelimiters('plain $x$'), { text: 'plain $x$', parts: [] });
});

test('untouched \\( \\) math keeps its form after an edit elsewhere', () => {
  const original = 'One \\(x\\).\n\nTwo.\n';
  const normalized = normalizeMathDelimiters(original);
  // The editor writes the rewritten form back, with "Two." edited.
  const output = normalized.text.replace('Two.', 'Two!');
  assert.equal(restoreUnedited(original, normalized, output), 'One \\(x\\).\n\nTwo!\n');
  // No edit at all gives back the original text.
  assert.equal(restoreUnedited(original, normalized, normalized.text), original);
  // Editing the math itself writes the dollar form.
  assert.equal(restoreUnedited(original, normalized, normalized.text.replace('$x$', '$y$')), 'One $y$.\n\nTwo.\n');
});

test('escaped Marco markers are restored', () => {
  assert.equal(restoreMarkers('', '\\[\\[toc]]\n\n> \\[!NOTE]\n> text'), '[[toc]]\n\n> [!NOTE]\n> text');
  assert.equal(restoreMarkers('', '\\[toc]'), '[toc]');
  assert.equal(restoreMarkers('', 'keep \\[\\[toc]] inside text'), 'keep \\[\\[toc]] inside text');
  // An escape the author wrote in a paragraph that was not edited stays.
  assert.equal(restoreMarkers('\\[toc]\n\nOld.\n', '\\[toc]\n\nNew.\n'), '\\[toc]\n\nNew.\n');
});

test('escaped brackets in text are not read as math', () => {
  const citations = '\\[1\\] Smith 2020.\n\n\\[2\\] Doe 2021 \\[online\\]\n\nSee ref \\[1\\] here.\n';
  assert.deepEqual(normalizeMathDelimiters(citations), { text: citations, parts: [] });
  assert.equal(normalizeMathDelimiters('\\[\nx^2\n\\]\n').text, '$$\nx^2\n$$\n');
  assert.equal(normalizeMathDelimiters('\\[ x^2 \\]\n').text, '$$\nx^2\n$$\n');
});

test('minimal change keeps the common start and end', () => {
  assert.equal(minimalChange('abc', 'abc'), undefined);
  assert.deepEqual(minimalChange('hello world', 'hello brave world'), { start: 6, end: 6, text: 'brave ' });
  assert.deepEqual(minimalChange('a\r\nb', 'a\r\nc'), { start: 3, end: 4, text: 'c' });
  // An emoji (surrogate pair) is never split.
  const change = minimalChange('x😀y', 'x😃y');
  assert.ok(change);
  assert.equal(change.text, '😃');
});

test('safe dollars lose their escapes in edited lines only', () => {
  const before = 'Costs $5.\n\nKeep \$5 here.\n';
  // The writer escaped the dollars of the edited first paragraph.
  assert.equal(restoreDollars(before, 'Costs \$5 and \$10!\n\nKeep \$5 here.\n'), 'Costs $5 and $10!\n\nKeep \$5 here.\n');
  // A dollar that could open a formula with a later one stays escaped.
  assert.equal(restoreDollars('a', 'Pay \$5 and $x$.'), 'Pay \$5 and $x$.');
  // Alone between spaces it is safe; inside code nothing changes.
  assert.equal(restoreDollars('a', 'It is 5 \$ now `\$5`'), 'It is 5 $ now `\$5`');
  // A dollar right after a word could close a formula: kept.
  assert.equal(restoreDollars('a', 'US\$ 5'), 'US\$ 5');
});

test('every text of the editor script can be translated', () => {
  const folder = path.join(__dirname, '..', '..', 'src', 'editor', 'webview');
  const used = new Set<string>();
  for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.ts'))) {
    for (const match of fs.readFileSync(path.join(folder, file), 'utf8').matchAll(/\bt\('((?:[^'\\]|\\.)*)'\)/g)) {
      used.add(match[1]);
    }
  }
  const missing = [...used].filter((text) => !(WEBVIEW_TEXTS as readonly string[]).includes(text));
  assert.deepEqual(missing, []);
  assert.ok(used.size > 20);
});
