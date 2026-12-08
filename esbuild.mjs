// Build script. Usage:
//   node esbuild.mjs               development build of the extension
//   node esbuild.mjs --production  minified build used when packaging
//   node esbuild.mjs --watch       rebuild on every change
//   node esbuild.mjs --tests       build the unit tests into out/test
import * as esbuild from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

const args = new Set(process.argv.slice(2));
const production = args.has('--production');

// These stay outside the bundle and are loaded with import() only when needed:
// puppeteer-core requires optional modules at runtime, shiki loads grammars and themes
// on demand, mhchem must extend the same KaTeX instance, and mathml2omml (LGPL) is kept
// as its own unmodified package. All are shipped as dependencies in node_modules.
const external = ['vscode', 'puppeteer-core', 'shiki', 'katex', 'mathml2omml'];

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node18',
  external,
  logLevel: 'info',
};

/**
 * Copies the files used inside web pages: the KaTeX stylesheet with its fonts and the
 * Mermaid script. Only the WOFF2 fonts are kept; every browser in use reads them.
 */
function copyAssets() {
  mkdirSync('dist/assets/katex/fonts', { recursive: true });
  const katexDist = 'node_modules/katex/dist';
  const css = readFileSync(`${katexDist}/katex.min.css`, 'utf8').replace(
    /src:(url\(fonts\/[^)]+\.woff2\) format\("woff2"\))[^;}]*/g,
    'src:$1',
  );
  writeFileSync('dist/assets/katex/katex.min.css', css);
  for (const font of readdirSync(`${katexDist}/fonts`).filter((name) => name.endsWith('.woff2'))) {
    copyFileSync(`${katexDist}/fonts/${font}`, `dist/assets/katex/fonts/${font}`);
  }
  copyFileSync('node_modules/mermaid/dist/mermaid.min.js', 'dist/assets/mermaid.min.js');
}

if (args.has('--tests')) {
  const entryPoints = readdirSync('test')
    .filter((name) => name.endsWith('.test.ts'))
    .map((name) => `test/${name}`);
  await esbuild.build({ ...common, entryPoints, outdir: 'out/test', sourcemap: true });
} else {
  copyAssets();
  const contexts = [
    await esbuild.context({
      ...common,
      // The DOCX writer is a separate file so it is only loaded when a DOCX file is exported.
      entryPoints: { extension: 'src/extension.ts', docx: 'src/docx/index.ts' },
      outdir: 'dist',
      sourcemap: !production,
      minify: production,
    }),
    // The visual editor runs in a webview: a browser bundle with its stylesheet.
    await esbuild.context({
      entryPoints: { editor: 'src/editor/webview/main.ts' },
      outdir: 'dist/webview',
      bundle: true,
      platform: 'browser',
      format: 'iife',
      target: 'es2022',
      logLevel: 'info',
      sourcemap: !production,
      minify: production,
    }),
  ];

  if (args.has('--watch')) {
    await Promise.all(contexts.map((context) => context.watch()));
  } else {
    for (const context of contexts) {
      await context.rebuild();
      await context.dispose();
    }
  }
}
