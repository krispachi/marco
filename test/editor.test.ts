import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  joinFrontMatter,
  minimalChange,
  normalizeMathDelimiters,
  restoreMarkers,
  restoreUnedited,
  splitFrontMatter,
} from '../src/editor/source';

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
  assert.equal(restoreMarkers('\\[\\[toc]]\n\n> \\[!NOTE]\n> text'), '[[toc]]\n\n> [!NOTE]\n> text');
  assert.equal(restoreMarkers('\\[toc]'), '[toc]');
  assert.equal(restoreMarkers('keep \\[\\[toc]] inside text'), 'keep \\[\\[toc]] inside text');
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
