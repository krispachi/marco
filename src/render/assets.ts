import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { MermaidTheme, ThemeName } from '../types';

/**
 * Files shipped with the extension: themes, the KaTeX stylesheet with its fonts, and
 * the Mermaid script. KaTeX and Mermaid are copied into dist/assets by the build.
 */
export class Assets {
  private readonly themes = new Map<string, string>();
  private katexInline: Promise<string> | undefined;

  constructor(readonly root: string) {}

  get katexCssFile(): string {
    return path.join(this.root, 'dist', 'assets', 'katex', 'katex.min.css');
  }

  get mermaidFile(): string {
    return path.join(this.root, 'dist', 'assets', 'mermaid.min.js');
  }

  get previewDir(): string {
    return path.join(this.root, 'media', 'preview');
  }

  async theme(name: ThemeName | 'base'): Promise<string> {
    let css = this.themes.get(name);
    if (css === undefined) {
      css = await fs.readFile(path.join(this.root, 'media', 'themes', `${name}.css`), 'utf8');
      this.themes.set(name, css);
    }
    return css;
  }

  /**
   * The KaTeX stylesheet with its fonts embedded as data URIs. Browsers refuse to load
   * fonts from file:// URLs in many cases, and an exported HTML file should work on
   * its own, so math always carries its fonts. About 300 KB, added only when needed.
   */
  katexStyle(): Promise<string> {
    this.katexInline ??= (async () => {
      const dir = path.dirname(this.katexCssFile);
      const css = await fs.readFile(this.katexCssFile, 'utf8');
      const fonts = new Map<string, string>();
      for (const match of css.matchAll(/url\((fonts\/[^)]+\.woff2)\)/g)) {
        if (!fonts.has(match[1])) {
          const data = await fs.readFile(path.join(dir, match[1]));
          fonts.set(match[1], `data:font/woff2;base64,${data.toString('base64')}`);
        }
      }
      return css.replace(/url\((fonts\/[^)]+\.woff2)\)/g, (_, file: string) => `url(${fonts.get(file)})`);
    })();
    this.katexInline.catch(() => {
      this.katexInline = undefined;
    });
    return this.katexInline;
  }

  /** Reads the Mermaid script. Not cached: it is large and only needed now and then. */
  mermaidScript(): Promise<string> {
    return fs.readFile(this.mermaidFile, 'utf8');
  }
}

/**
 * Elements that draw Mermaid diagrams once the page has loaded. The page sets
 * window.marcoReady to a promise that settles when every diagram is drawn, so the
 * browser export can wait for it before printing.
 *
 * @param loader a <script> element that loads Mermaid, either by src or inline.
 */
export function mermaidElements(loader: string, theme: MermaidTheme): string[] {
  const init = `<script data-marco-runtime>
window.marcoReady = (async function () {
  try {
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: ${JSON.stringify(theme)} });
    await mermaid.run({ querySelector: '.mermaid', suppressErrors: true });
  } catch (error) {
    console.error(error);
  }
})();
</script>`;
  return [loader, init];
}

/** Keeps inline script content from closing its own element early. */
export function protectScript(code: string): string {
  return code.replace(/<\/script/gi, '<\\/script');
}
