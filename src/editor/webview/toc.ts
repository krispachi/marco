import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { features, onFeaturesChanged, t } from './host';

// A paragraph holding only [[toc]] (or [toc], ${toc}) shows the table of contents it
// will become, as a live outline under the marker. Clicking an entry goes there.

const MARKER = /^\s*(\[\[toc\]\]|\[toc\]|\$\{toc\})\s*$/i;
const key = new PluginKey<DecorationSet>('marcoToc');

interface Heading {
  level: number;
  text: string;
  pos: number;
}

function outline(view: EditorView, headings: Heading[]): HTMLElement {
  const box = document.createElement('div');
  box.className = 'marco-toc';
  box.contentEditable = 'false';
  const title = document.createElement('div');
  title.className = 'marco-toc-title';
  title.textContent = t('Table of contents');
  box.appendChild(title);
  if (headings.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'marco-placeholder';
    empty.textContent = t('Headings will be listed here.');
    box.appendChild(empty);
  }
  const top = Math.min(...headings.map((heading) => heading.level));
  headings.forEach((heading, index) => {
    const item = document.createElement('a');
    item.textContent = heading.text || '...';
    item.style.paddingLeft = `${(heading.level - top) * 1.2}em`;
    item.addEventListener('mousedown', (event) => {
      event.preventDefault();
      // The outline is reused while the headings stay the same, so look the position up now.
      const target = collectHeadings(view.state.doc)[index];
      if (!target) {
        return;
      }
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(target.pos + 1))));
      view.focus();
      (view.nodeDOM(target.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start' });
    });
    box.appendChild(item);
  });
  return box;
}

function collectHeadings(doc: ProseNode): Heading[] {
  const headings: Heading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      const level = Number(node.attrs.level);
      if (level >= features.tocMinLevel && level <= features.tocMaxLevel) {
        headings.push({ level, text: node.textContent.trim(), pos });
      }
      return false;
    }
    return node.type.name !== 'paragraph';
  });
  return headings;
}

function decorate(doc: ProseNode): DecorationSet {
  const markers: number[] = [];
  const headings = collectHeadings(doc);
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      return false;
    }
    if (node.type.name === 'paragraph') {
      if (MARKER.test(node.textContent)) {
        markers.push(pos + node.nodeSize);
      }
      return false;
    }
    return true;
  });
  const signature = JSON.stringify(headings.map((heading) => [heading.level, heading.text]));
  return DecorationSet.create(
    doc,
    markers.map((pos) =>
      Decoration.widget(pos, (view) => outline(view, headings), { side: -1, key: `toc-${signature}`, ignoreSelection: true }),
    ),
  );
}

export const tocOutline = $prose(() => {
  let current: EditorView | undefined;
  onFeaturesChanged(() => current?.dispatch(current.state.tr.setMeta(key, true)));
  return new Plugin({
    key,
    state: {
      init: (_, state) => decorate(state.doc),
      apply: (tr, old) => (tr.docChanged || tr.getMeta(key) ? decorate(tr.doc) : old),
    },
    view: (view) => {
      current = view;
      return { destroy: () => (current = undefined) };
    },
    props: { decorations: (state) => key.getState(state) },
  });
});
