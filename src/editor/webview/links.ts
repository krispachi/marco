import type { Mark, MarkType, ResolvedPos } from '@milkdown/kit/prose/model';
import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { post, t } from './host';
import { button, floating, place } from './ui';

// A small bar under a link: edit its address, open it or remove it. Ctrl+K (Cmd+K)
// or the Link buttons open it for the selected text.

interface LinkRange {
  from: number;
  to: number;
  mark: Mark;
}

/** The whole link around a position (links can span several text nodes). */
function linkAround($pos: ResolvedPos, type: MarkType): LinkRange | undefined {
  const parent = $pos.parent;
  const start = $pos.start();
  let index = $pos.index();
  // At the end of a link, the cursor sits after it; look at the node before then.
  let mark = parent.maybeChild(index)?.marks.find((item) => item.type === type);
  if (!mark && index > 0) {
    index--;
    mark = parent.child(index).marks.find((item) => item.type === type);
  }
  if (!mark) {
    return undefined;
  }
  const found = mark;
  let first = index;
  while (first > 0 && found.isInSet(parent.child(first - 1).marks)) {
    first--;
  }
  let last = index;
  while (last + 1 < parent.childCount && found.isInSet(parent.child(last + 1).marks)) {
    last++;
  }
  let from = start;
  for (let i = 0; i < first; i++) {
    from += parent.child(i).nodeSize;
  }
  let to = from;
  for (let i = first; i <= last; i++) {
    to += parent.child(i).nodeSize;
  }
  return { from, to, mark: found };
}

class LinkBar {
  private readonly bar = floating('marco-link-bar');
  private readonly input = document.createElement('input');
  private readonly openButton: HTMLButtonElement;
  private readonly removeButton: HTMLButtonElement;
  /** The range being edited: an existing link, or the selected text for a new one. */
  private target: { from: number; to: number; isNew: boolean; href: string } | undefined;
  /** Set while the address field is being typed in, so updates do not close the bar. */
  private editing = false;

  constructor(private readonly view: EditorView) {
    this.input.type = 'text';
    this.input.spellcheck = false;
    this.input.placeholder = t('Web address, file path or #heading');
    this.openButton = button(t('Open'), t('Open the link (Ctrl+click also works)'), () => {
      const href = this.input.value.trim();
      if (href) {
        post({ type: 'openLink', href });
      }
    });
    this.removeButton = button(t('Remove'), t('Remove the link, keep the text'), () => this.remove(), 'danger');
    this.bar.append(this.input, this.openButton, this.removeButton);

    this.input.addEventListener('focus', () => (this.editing = true));
    this.input.addEventListener('blur', () => {
      this.editing = false;
      this.apply(false);
      setTimeout(() => this.update(this.view));
    });
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.apply(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.target = undefined;
        this.bar.hidden = true;
        this.view.focus();
      }
    });
  }

  /** Opens the bar for the selection: edits the link there or starts a new one. */
  openFor(view: EditorView): void {
    const { selection, schema } = view.state;
    const existing = linkAround(selection.$from, schema.marks.link);
    if (existing && selection.to <= existing.to) {
      this.show(existing.from, existing.to, String(existing.mark.attrs.href ?? ''), false);
    } else {
      this.show(selection.from, selection.to, '', true);
    }
    this.input.focus();
    this.input.select();
  }

  private show(from: number, to: number, href: string, isNew: boolean): void {
    this.target = { from, to, isNew, href };
    if (!this.editing) {
      this.input.value = href;
    }
    this.openButton.disabled = isNew;
    this.removeButton.disabled = isNew;
    const coords = this.view.coordsAtPos(from);
    place(this.bar, coords);
  }

  update(view: EditorView): void {
    if (this.editing) {
      return;
    }
    const { selection, schema } = view.state;
    const link = selection.empty && view.hasFocus() ? linkAround(selection.$from, schema.marks.link) : undefined;
    if (link) {
      this.show(link.from, link.to, String(link.mark.attrs.href ?? ''), false);
    } else {
      this.target = undefined;
      this.bar.hidden = true;
    }
  }

  /** Writes the address: changes the link, makes a new one, or inserts the address as a link. */
  private apply(refocus: boolean): void {
    const target = this.target;
    if (!target) {
      return;
    }
    const { state } = this.view;
    const type = state.schema.marks.link;
    const href = this.input.value.trim();
    const tr = state.tr;
    if (!target.isNew && href === target.href) {
      // Unchanged.
    } else if (!href) {
      if (!target.isNew) {
        tr.removeMark(target.from, target.to, type);
      }
    } else if (target.from === target.to) {
      // Nothing selected: the address itself becomes the link text.
      tr.insert(target.from, state.schema.text(href, [type.create({ href })]));
      tr.setSelection(TextSelection.create(tr.doc, target.from + href.length));
    } else {
      tr.removeMark(target.from, target.to, type).addMark(target.from, target.to, type.create({ href, title: null }));
    }
    if (tr.docChanged) {
      this.view.dispatch(tr);
    }
    if (refocus) {
      this.target = undefined;
      this.bar.hidden = true;
      this.view.focus();
    }
  }

  private remove(): void {
    const target = this.target;
    if (target && !target.isNew) {
      this.view.dispatch(this.view.state.tr.removeMark(target.from, target.to, this.view.state.schema.marks.link));
    }
    this.target = undefined;
    this.bar.hidden = true;
    this.view.focus();
  }

  destroy(): void {
    this.bar.remove();
  }
}

let bar: LinkBar | undefined;

/** Opens the link bar for the current selection (toolbar buttons, Ctrl+K). */
export function editLink(view: EditorView): void {
  bar?.openFor(view);
}

export const links = $prose(
  () =>
    new Plugin({
      view: (view) => (bar = new LinkBar(view)),
      props: {
        handleKeyDown(view, event) {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
            event.preventDefault();
            editLink(view);
            return true;
          }
          return false;
        },
      },
    }),
);
