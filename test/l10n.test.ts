import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { WEBVIEW_TEXTS } from '../src/editor/texts';

// The tests run from out/test, so the project is two folders up.
const root = path.join(__dirname, '..', '..');
const readJson = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')) as Record<string, string>;

/** Texts passed to vscode.l10n.t (or a local `t` alias of it) as string literals. */
function translatableTexts(): Set<string> {
  const texts = new Set<string>(WEBVIEW_TEXTS);
  const visit = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'webview') {
          visit(file);
        }
        continue;
      }
      if (!file.endsWith('.ts')) {
        continue;
      }
      const source = fs.readFileSync(file, 'utf8');
      const pattern = /const t = vscode\.l10n\.t/.test(source) ? /(?:l10n\.t|\bt)\(\s*'((?:[^'\\]|\\.)*)'/g : /l10n\.t\(\s*'((?:[^'\\]|\\.)*)'/g;
      for (const match of source.matchAll(pattern)) {
        texts.add(match[1].replace(/\\(.)/g, '$1'));
      }
    }
  };
  visit(path.join(root, 'src'));
  return texts;
}

test('the Indonesian translation covers every text', () => {
  const bundle = readJson('l10n/bundle.l10n.id.json');
  const texts = translatableTexts();
  assert.ok(texts.size > 150);
  assert.deepEqual([...texts].filter((text) => !(text in bundle)), [], 'texts without a translation');
  assert.deepEqual(Object.keys(bundle).filter((text) => !texts.has(text)), [], 'translations no longer used');
  for (const [text, translation] of Object.entries(bundle)) {
    const placeholders = (value: string) => (value.match(/\{\d+\}/g) ?? []).sort().join();
    assert.equal(placeholders(translation), placeholders(text), `placeholders of "${text}"`);
  }
});

test('the Indonesian manifest texts match the English ones', () => {
  const english = readJson('package.nls.json');
  const indonesian = readJson('package.nls.id.json');
  assert.deepEqual(Object.keys(indonesian).sort(), Object.keys(english).sort());
  const manifest = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
  for (const match of manifest.matchAll(/"%([^%"]+)%"/g)) {
    assert.ok(match[1] in english, `missing text ${match[1]}`);
  }
});
