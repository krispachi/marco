import { katexOptions, loadKatex } from '../markdown/katex';
import { sanitizeOmml } from './omml';

export { sanitizeOmml };

/**
 * Turns LaTeX into Office Math (OMML), the format of Word's own equations, so
 * formulas stay real, editable text in Word. The path is LaTeX -> MathML (KaTeX) ->
 * OMML (mathml2omml). Returns undefined when a formula cannot be converted; the
 * caller then shows the LaTeX source instead.
 */
export type MathConverter = (latex: string, display: boolean) => string | undefined;

export async function createMathConverter(macros: Record<string, string>): Promise<MathConverter> {
  const katex = await loadKatex();
  const { mml2omml } = await import('mathml2omml');
  const documentMacros = { ...macros };

  return (latex, display) => {
    try {
      const html = katex.renderToString(latex, { ...katexOptions(display, documentMacros, 'mathml'), throwOnError: true });
      const mathml = prepareMathml(html);
      if (!mathml) {
        return undefined;
      }
      const omml = sanitizeOmml(quietly(() => mml2omml(mathml)).trim());
      return omml.startsWith('<m:oMath') ? omml : undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * Takes the <math> element out of KaTeX's output and simplifies it for the converter:
 * the <annotation> holding the LaTeX source is removed (Word would show it as text),
 * invisible <mphantom> spacers are dropped (mhchem uses them, and the converter would
 * print their content), and <mpadded> becomes a plain group.
 */
export function prepareMathml(html: string): string | undefined {
  const match = /<math[\s\S]*<\/math>/.exec(html);
  if (!match) {
    return undefined;
  }
  return match[0]
    .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '')
    .replace(/<semantics>([\s\S]*)<\/semantics>/, '$1')
    .replace(/<mphantom>[\s\S]*?<\/mphantom>/g, '')
    .replace(/<mpadded[^>]*>/g, '<mrow>')
    .replace(/<\/mpadded>/g, '</mrow>');
}

// The converter prints a line for every MathML element it does not know.
function quietly<T>(action: () => T): T {
  const { log, warn } = console;
  console.log = () => undefined;
  console.warn = () => undefined;
  try {
    return action();
  } finally {
    console.log = log;
    console.warn = warn;
  }
}
