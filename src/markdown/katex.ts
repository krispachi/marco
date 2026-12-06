import type { KatexOptions } from 'katex';

type Katex = typeof import('katex').default;

// KaTeX is loaded the first time a document contains math, together with the mhchem
// extension for chemistry (\ce{H2O}, \pu{123 kJ}). mhchem registers itself on the
// same KaTeX instance, which is why both come from node_modules rather than the bundle.
let katexPromise: Promise<Katex> | undefined;

export function loadKatex(): Promise<Katex> {
  if (!katexPromise) {
    katexPromise = (async () => {
      const module = await import('katex');
      const katex = ((module as { default?: Katex }).default ?? module) as Katex;
      await import('katex/contrib/mhchem');
      return katex;
    })();
    katexPromise.catch(() => {
      katexPromise = undefined;
    });
  }
  return katexPromise;
}

/**
 * Options shared by every output. Errors never stop an export: an invalid formula is
 * shown in red with the problem, like in most Markdown editors.
 */
export function katexOptions(displayMode: boolean, macros: Record<string, string>, output: KatexOptions['output']): KatexOptions {
  return {
    displayMode,
    output,
    throwOnError: false,
    strict: 'ignore',
    trust: false,
    // KaTeX adds definitions made with \gdef to this object, so each document gets its own copy.
    macros,
  };
}
