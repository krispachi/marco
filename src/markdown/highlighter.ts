import type { BundledLanguage, BundledTheme, HighlighterGeneric } from 'shiki';

export interface CodeHighlighter {
  /** Highlights one code block and returns a complete <pre> element. */
  highlight(code: string, language: string): string;
  /** Splits one code block into colored pieces, line by line. Used by the DOCX export. */
  tokenize(code: string, language: string): HighlightedCode;
}

export interface CodePiece {
  text: string;
  /** Hex color such as "#24292e", when the theme gives one. */
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export interface HighlightedCode {
  lines: CodePiece[][];
  /** Empty when the theme's background is plain white: the page theme's light gray is used instead. */
  background: string;
  foreground: string;
}

// Bit flags of Shiki's FontStyle enum. Repeated here so this module does not need
// to load Shiki just to read them.
const ITALIC = 1;
const BOLD = 2;
const UNDERLINE = 4;

type Highlighter = HighlighterGeneric<BundledLanguage, BundledTheme>;

export const DEFAULT_CODE_THEME = 'github-light';

// Light themes such as github-light give code blocks a white background, which looks
// like no background at all on a white page. Those blocks get the page theme's light
// gray instead (--doc-subtle-background), as on GitHub.
const WHITE = /^#(?:fff|ffffff)(?:f|ff)?$/i;
const SUBTLE_BACKGROUND = 'var(--doc-subtle-background, #f6f8fa)';

function codeBackground(color: string | undefined): string {
  return color && WHITE.test(color.trim()) ? '' : (color ?? '');
}

// Shiki is fairly large, so it is imported the first time a document is rendered and
// then kept for the rest of the session. Grammars and themes are loaded one by one,
// only when a document actually uses them.
let highlighterPromise: Promise<Highlighter> | undefined;
let shikiModule: typeof import('shiki') | undefined;

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      shikiModule = await import('shiki');
      return shikiModule.createHighlighter({ themes: [], langs: [] });
    })();
    highlighterPromise.catch(() => {
      highlighterPromise = undefined;
    });
  }
  return highlighterPromise;
}

export interface CodeThemeInfo {
  id: string;
  name: string;
  dark: boolean;
}

/** Every code theme Shiki offers, for the theme picker in the preview. */
export async function listCodeThemes(): Promise<CodeThemeInfo[]> {
  await getHighlighter();
  return shikiModule!.bundledThemesInfo
    .map((theme) => ({ id: theme.id, name: theme.displayName, dark: theme.type === 'dark' }))
    .sort((a, b) => Number(a.dark) - Number(b.dark) || a.name.localeCompare(b.name));
}

/**
 * Normalizes the info string of a fenced code block. Info strings can carry extra
 * data after the language, such as "js {1,3}" or "python title=main.py".
 */
export function languageFromInfo(info: string): string {
  return info.trim().split(/[\s{]/, 1)[0].toLowerCase();
}

export interface PreparedHighlighter {
  highlighter: CodeHighlighter;
  /** Name of the theme that is really used, after falling back for unknown names. */
  theme: string;
  warnings: string[];
}

/**
 * Loads the theme and every language used in the document, then returns a
 * synchronous highlighter. markdown-it calls its highlight function synchronously,
 * which is why all loading has to happen up front.
 */
export async function prepareHighlighter(themeName: string, languages: Iterable<string>): Promise<PreparedHighlighter> {
  const shiki = await getHighlighter();
  const bundle = shikiModule!;
  const warnings: string[] = [];

  let theme = themeName.trim() || DEFAULT_CODE_THEME;
  if (!(theme in bundle.bundledThemes)) {
    warnings.push(`Unknown code theme "${theme}", using "${DEFAULT_CODE_THEME}" instead.`);
    theme = DEFAULT_CODE_THEME;
  }
  if (!shiki.getLoadedThemes().includes(theme)) {
    await shiki.loadTheme(theme as BundledTheme);
  }

  const known = new Set<string>();
  const toLoad: BundledLanguage[] = [];
  for (const language of languages) {
    if (language in bundle.bundledLanguages) {
      known.add(language);
      if (!shiki.getLoadedLanguages().includes(language)) {
        toLoad.push(language as BundledLanguage);
      }
    }
  }
  if (toLoad.length > 0) {
    await shiki.loadLanguage(...toLoad);
  }

  // "text" is built into Shiki: no colors, but the theme's background and
  // foreground still apply, so unknown languages stay readable.
  const langFor = (language: string) => (known.has(language) ? language : 'text');

  const highlighter: CodeHighlighter = {
    highlight(code, language) {
      const html = shiki.codeToHtml(code, { lang: langFor(language), theme });
      return html.replace(/^(<pre\b[^>]*?background-color:\s*)(#[0-9a-f]{3,8})/i, (whole, start: string, color: string) =>
        codeBackground(color) ? whole : `${start}${SUBTLE_BACKGROUND}`,
      );
    },
    tokenize(code, language) {
      const result = shiki.codeToTokens(code, { lang: langFor(language) as BundledLanguage, theme: theme as BundledTheme });
      return {
        background: codeBackground(result.bg ?? '#ffffff'),
        foreground: result.fg ?? '#000000',
        lines: result.tokens.map((line) =>
          line.map((token) => {
            const style = token.fontStyle ?? 0;
            return {
              text: token.content,
              color: token.color,
              bold: (style & BOLD) !== 0,
              italic: (style & ITALIC) !== 0,
              underline: (style & UNDERLINE) !== 0,
            };
          }),
        ),
      };
    },
  };

  return { highlighter, theme, warnings };
}
