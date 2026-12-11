import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { t } from './host';

// Footnotes: a reference shows its note when hovered and jumps to it when clicked.
// New footnotes get the next free number and a note at the end of the document.

const key = new PluginKey<DecorationSet>('marcoFootnotes');

function definitions(doc: ProseNode): Map<string, { pos: number; text: string }> {
  const found = new Map<string, { pos: number; text: string }>();
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_definition') {
      found.set(String(node.attrs.label), { pos, text: node.textContent.trim() });
      return false;
    }
    return node.isBlock;
  });
  return found;
}

function decorate(doc: ProseNode): DecorationSet {
  const notes = definitions(doc);
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'footnote_reference') {
      const note = notes.get(String(node.attrs.label));
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, {
          title: note ? note.text || t('Empty footnote') : t('This footnote has no text yet'),
          class: note ? 'marco-footnote-ref' : 'marco-footnote-ref marco-footnote-missing',
        }),
      );
    }
    return true;
  });
  return DecorationSet.create(doc, decorations);
}

export const footnotes = $prose(
  () =>
    new Plugin({
      key,
      state: {
        init: (_, state) => decorate(state.doc),
        apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old),
      },
      props: {
        decorations: (state) => key.getState(state),
        handleClickOn(view, _pos, node) {
          if (node.type.name !== 'footnote_reference') {
            return false;
          }
          const note = definitions(view.state.doc).get(String(node.attrs.label));
          if (!note) {
            return false;
          }
          const inside = note.pos + 2;
          const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(Math.min(inside, view.state.doc.content.size))));
          view.dispatch(tr.scrollIntoView());
          return true;
        },
      },
    }),
);

/** Adds a footnote at the cursor and puts the cursor in its note at the end of the document. */
export function insertFootnote(view: EditorView): void {
  const { schema, doc } = view.state;
  const referenceType = schema.nodes.footnote_reference;
  const definitionType = schema.nodes.footnote_definition;
  if (!referenceType || !definitionType) {
    return;
  }
  const used = new Set<string>();
  doc.descendants((node) => {
    if (node.type === referenceType || node.type === definitionType) {
      used.add(String(node.attrs.label));
    }
    return true;
  });
  let number = 1;
  while (used.has(String(number))) {
    number++;
  }
  const label = String(number);

  const tr = view.state.tr.replaceSelectionWith(referenceType.create({ label }), false);
  const end = tr.doc.content.size;
  tr.insert(end, definitionType.create({ label }, schema.nodes.paragraph.create()));
  tr.setSelection(TextSelection.near(tr.doc.resolve(end + 2)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}
