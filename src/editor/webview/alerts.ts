import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey, TextSelection } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { t } from './host';
import { button, floating, place } from './ui';

// GitHub alerts (> [!NOTE] and friends) are quotes whose first line is a marker.
// They are shown as colored boxes with the theme's alert styles; clicking the
// marker opens a menu to change the type.

export const ALERT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type AlertType = (typeof ALERT_TYPES)[number];

const MARKER = /^\[!(note|tip|important|warning|caution)\]/i;
const key = new PluginKey<DecorationSet>('marcoAlerts');

export function alertLabel(type: AlertType): string {
  switch (type) {
    case 'note':
      return t('Note');
    case 'tip':
      return t('Tip');
    case 'important':
      return t('Important');
    case 'warning':
      return t('Warning');
    case 'caution':
      return t('Caution');
  }
}

interface FoundAlert {
  type: AlertType;
  /** Range of the [!TYPE] marker text. */
  from: number;
  to: number;
}

function findAlert(node: ProseNode, pos: number): FoundAlert | undefined {
  const first = node.firstChild;
  if (node.type.name !== 'blockquote' || first?.type.name !== 'paragraph' || first.firstChild?.isText !== true) {
    return undefined;
  }
  const match = MARKER.exec(first.textContent);
  if (!match) {
    return undefined;
  }
  const from = pos + 2;
  return { type: match[1].toLowerCase() as AlertType, from, to: from + match[0].length };
}

function decorate(doc: ProseNode): DecorationSet {
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    const alert = findAlert(node, pos);
    if (alert) {
      decorations.push(
        Decoration.node(pos, pos + node.nodeSize, { class: `markdown-alert markdown-alert-${alert.type}` }),
        Decoration.inline(alert.from, alert.to, { class: 'marco-alert-marker markdown-alert-title', title: t('Click to change the alert type') }),
      );
    }
    return node.isBlock && !node.isTextblock;
  });
  return DecorationSet.create(doc, decorations);
}

/** The alert whose marker is at a position, if any. */
function alertAt(view: EditorView, pos: number): FoundAlert | undefined {
  const $pos = view.state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === 'blockquote') {
      const alert = findAlert($pos.node(depth), $pos.before(depth));
      return alert && pos >= alert.from && pos <= alert.to ? alert : undefined;
    }
  }
  return undefined;
}

const menu = floating('marco-menu marco-alert-menu');

function openMenu(view: EditorView, alert: FoundAlert, anchor: HTMLElement): void {
  menu.replaceChildren(
    ...ALERT_TYPES.map((type) => {
      const item = button(
        `<span class="marco-alert-swatch markdown-alert-${type}"></span>${alertLabel(type)}`,
        alertLabel(type),
        () => {
          menu.hidden = true;
          view.dispatch(view.state.tr.insertText(`[!${type.toUpperCase()}]`, alert.from, alert.to));
          view.focus();
        },
        type === alert.type ? 'active' : '',
      );
      return item;
    }),
    button(t('Plain quote'), t('Remove the alert marker'), () => {
      menu.hidden = true;
      // The marker and the line break after it (a break node, or a newline in the text).
      const doc = view.state.doc;
      const breakAfter = doc.textBetween(alert.to, Math.min(alert.to + 1, doc.content.size), '\n', '\n') === '\n';
      const tr = view.state.tr.delete(alert.from, alert.to + (breakAfter ? 1 : 0));
      tr.setSelection(TextSelection.create(tr.doc, alert.from));
      view.dispatch(tr);
      view.focus();
    }),
  );
  place(menu, anchor.getBoundingClientRect());
}

document.addEventListener('mousedown', (event) => {
  if (!menu.hidden && !menu.contains(event.target as Node)) {
    menu.hidden = true;
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    menu.hidden = true;
  }
});

export const alerts = $prose(
  () =>
    new Plugin({
      key,
      state: {
        init: (_, state) => decorate(state.doc),
        apply: (tr, old) => (tr.docChanged ? decorate(tr.doc) : old),
      },
      props: {
        decorations: (state) => key.getState(state),
        handleClick(view, pos, event) {
          const target = (event.target as HTMLElement).closest('.marco-alert-marker') as HTMLElement | null;
          const alert = target ? alertAt(view, pos) : undefined;
          if (target && alert) {
            openMenu(view, alert, target);
          }
          return false;
        },
      },
    }),
);

/** Turns the current block into an alert of the given type. */
export function insertAlert(view: EditorView, type: AlertType): void {
  const { schema } = view.state;
  const { $from } = view.state.selection;
  const marker = `[!${type.toUpperCase()}]\n`;
  const tr = view.state.tr;

  if ($from.parent.type.name !== 'paragraph') {
    // Not in a paragraph (a table, a code block): add a new alert after the block.
    const pos = $from.depth > 0 ? $from.after(1) : $from.pos;
    tr.insert(pos, schema.nodes.blockquote.create(null, schema.nodes.paragraph.create(null, schema.text(marker))));
    tr.setSelection(TextSelection.create(tr.doc, pos + 2 + marker.length));
  } else {
    const start = $from.start();
    const inQuote = $from.depth > 1 && $from.node(-1).type.name === 'blockquote' && $from.index(-1) === 0;
    const existing = inQuote ? findAlert($from.node(-1), $from.before(-1)) : undefined;
    if (existing) {
      tr.insertText(`[!${type.toUpperCase()}]`, existing.from, existing.to);
    } else {
      tr.insertText(marker, start);
      if (!inQuote) {
        // Wrap the paragraph, keeping its text and formatting.
        const range = tr.doc.resolve(start).blockRange();
        if (range) {
          tr.wrap(range, [{ type: schema.nodes.blockquote }]);
        }
      }
    }
    const paragraphEnd = tr.doc.resolve(tr.mapping.map(start)).end();
    tr.setSelection(TextSelection.create(tr.doc, paragraphEnd));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}
