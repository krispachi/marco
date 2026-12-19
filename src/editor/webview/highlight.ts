import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { features, onFeaturesChanged, request } from './host';

// Syntax colors in code blocks. The extension colors the code with Shiki and the
// document's code theme (as in the exports); the editor shows the colors as
// decorations. While typing, the old colors move along until the new ones arrive.

interface Token {
  text: string;
  color?: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

interface Colored {
  background: string;
  foreground: string;
  lines: Token[][];
}

const key = new PluginKey<DecorationSet>('marcoHighlight');
const cache = new Map<string, Colored>();
const pending = new Set<string>();

function cacheKey(language: string, code: string): string {
  return `${features.codeTheme}\n${language}\n${code}`;
}

function isPlainCode(node: ProseNode): boolean {
  if (node.type.name !== 'code_block') {
    return false;
  }
  const language = String(node.attrs.language ?? '').trim().toLowerCase();
  return !((language === 'mermaid' && features.mermaid) || (language === 'math' && features.math));
}

function decorate(doc: ProseNode, missing: Array<{ language: string; code: string }>): Decoration[] {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!isPlainCode(node)) {
      return !node.isTextblock;
    }
    const language = String(node.attrs.language ?? '');
    const code = node.textContent;
    const colored = cache.get(cacheKey(language, code));
    if (!colored) {
      missing.push({ language, code });
      return false;
    }
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        // Without a background of its own, the block keeps the page theme's light gray.
        style: `${colored.background ? `--marco-code-bg: ${colored.background}; ` : ''}--marco-code-fg: ${colored.foreground}`,
        class: 'marco-colored',
      }),
    );
    let offset = pos + 1;
    for (const line of colored.lines) {
      for (const token of line) {
        const end = offset + token.text.length;
        const styles = [
          token.color ? `color: ${token.color}` : '',
          token.bold ? 'font-weight: bold' : '',
          token.italic ? 'font-style: italic' : '',
          token.underline ? 'text-decoration: underline' : '',
        ].filter(Boolean);
        if (styles.length > 0 && token.text.trim()) {
          decorations.push(Decoration.inline(offset, end, { style: styles.join('; ') }));
        }
        offset = end;
      }
      offset += 1; // the line break
    }
    return false;
  });
  return decorations;
}

class Highlighter {
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly view: EditorView) {
    this.schedule(0);
  }

  update(view: EditorView, previous: { doc: ProseNode }): void {
    if (view.state.doc !== previous.doc) {
      this.schedule(250);
    }
  }

  schedule(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), delay);
  }

  /** Asks the extension for colors that are not known yet, then redraws. */
  private refresh(): void {
    const missing: Array<{ language: string; code: string }> = [];
    decorate(this.view.state.doc, missing);
    this.view.dispatch(this.view.state.tr.setMeta(key, 'redraw'));
    for (const { language, code } of missing) {
      const id = cacheKey(language, code);
      if (pending.has(id) || code.length > 100_000) {
        continue;
      }
      pending.add(id);
      void request<Colored>({ type: 'highlight', language, code }).then((colored) => {
        pending.delete(id);
        if (colored) {
          cache.set(id, colored);
          if (cache.size > 200) {
            cache.delete(cache.keys().next().value as string);
          }
          this.schedule(0);
        }
      });
    }
  }

  destroy(): void {
    clearTimeout(this.timer);
  }
}

export const highlight = $prose(() => {
  let current: Highlighter | undefined;
  onFeaturesChanged(() => {
    cache.clear();
    current?.schedule(0);
  });
  return new Plugin({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, old) {
        if (tr.getMeta(key) === 'redraw') {
          return DecorationSet.create(tr.doc, decorate(tr.doc, []));
        }
        return tr.docChanged ? old.map(tr.mapping, tr.doc) : old;
      },
    },
    view: (view) => (current = new Highlighter(view)),
    props: { decorations: (state) => key.getState(state) },
  });
});
