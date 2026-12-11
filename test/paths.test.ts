import assert from 'node:assert/strict';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import { candidatePaths, guessKind } from '../src/browser/detect';
import { decodeUrlPath, encodeUrlPath, linkToFile, relocateRelativeUrl, resolveOutputFile } from '../src/export/paths';

const docsDir = path.resolve('project', 'docs');
const source = path.join(docsDir, 'guide.md');

test('saves next to the Markdown file by default', () => {
  assert.equal(resolveOutputFile(source, 'pdf', ''), path.join(docsDir, 'guide.pdf'));
  assert.equal(resolveOutputFile(source, 'jpeg', ''), path.join(docsDir, 'guide.jpg'));
});

test('resolves relative, workspace and home output folders', () => {
  const workspace = path.resolve('project');
  assert.equal(resolveOutputFile(source, 'pdf', 'out'), path.join(docsDir, 'out', 'guide.pdf'));
  assert.equal(
    resolveOutputFile(source, 'html', '${workspaceFolder}/export', workspace),
    path.join(workspace, 'export', 'guide.html'),
  );
  assert.equal(resolveOutputFile(source, 'pdf', '~/exports'), path.join(os.homedir(), 'exports', 'guide.pdf'));
});

test('relocates relative image paths for another output folder', () => {
  const outDir = path.join(docsDir, 'out');
  assert.equal(relocateRelativeUrl('img/a b.png', docsDir, outDir), '../img/a%20b.png');
  assert.equal(relocateRelativeUrl('img/a%20b.png?v=1', docsDir, outDir), '../img/a%20b.png?v=1');
  assert.equal(relocateRelativeUrl('img/a.png', docsDir, docsDir), 'img/a.png');
  assert.equal(relocateRelativeUrl('https://example.com/a.png', docsDir, outDir), 'https://example.com/a.png');
  assert.equal(relocateRelativeUrl('data:image/png;base64,AAA', docsDir, outDir), 'data:image/png;base64,AAA');
});

test('knows where browsers are installed on each platform', () => {
  const windows = candidatePaths('edge', 'win32', { 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)' });
  assert.deepEqual(windows, ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe']);

  const mac = candidatePaths('chrome', 'darwin', {});
  assert.deepEqual(mac, ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']);

  const linux = candidatePaths('chromium', 'linux', { PATH: '/usr/bin' });
  assert.deepEqual(linux, ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium']);
});

test('guesses the browser family from the executable name', () => {
  assert.equal(guessKind('C:\\Apps\\firefox.exe'), 'firefox');
  assert.equal(guessKind('/usr/bin/brave-browser'), 'brave');
  assert.equal(guessKind('/opt/custom/chrome'), 'chrome');
});

test('file names with # ? and parentheses survive as Markdown links', () => {
  assert.equal(encodeUrlPath('images/a#1 (b)?.png'), 'images/a%231%20%28b%29%3F.png');
  assert.equal(decodeUrlPath('images/a%231%20%28b%29%3F.png'), 'images/a#1 (b)?.png');
  assert.equal(decodeUrlPath('100% done.png'), '100% done.png');
});

test('a file on another drive is linked with a file: URL', { skip: process.platform !== 'win32' }, () => {
  assert.equal(linkToFile('C:\\docs', 'D:\\pics\\a b.png'), 'file:///D:/pics/a%20b.png');
  assert.equal(linkToFile('C:\\docs', 'C:\\docs\\img\\a.png'), 'img/a.png');
});
