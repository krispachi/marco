import type { Node } from '@milkdown/kit/prose/model';
import type { EditorView, NodeView } from '@milkdown/kit/prose/view';
import { t } from './host';

// A block of HTML on its own (for example <p align="center"><img ...></p>) is shown
// drawn, like in the exports. Click it to edit its source. Loose tags inside a line,
// such as <b> around a word, stay visible as source text, because a single tag cannot
// be drawn by itself.

const BLOCKED = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base']);
const VOID = /^\s*<(img|br|hr|picture|video|audio)\b[^>]*>\s*$/i;
const CLOSED = /^\s*<([a-z][\w-]*)\b[^>]*>[\s\S]*<\/\1\s*>\s*$/i;
const UNSAFE_URL = /^\s*(javascript|vbscript|data:text\/html)/i;

/** Whether the HTML is complete enough to be drawn (not a comment or a lone tag). */
export function isDrawableHtml(value: string): boolean {
  return VOID.test(value) || CLOSED.test(value);
}

/** Whether the node is the only thing in its paragraph, so it is a block of its own. */
export function standsAlone(view: EditorView, getPos: () => number | undefined): boolean {
  const pos = getPos();
  if (pos === undefined) {
    return false;
  }
  const parent = view.state.doc.resolve(pos).parent;
  return parent.type.name === 'paragraph' && parent.childCount === 1;
}

/** Parses HTML for display only: no scripts, frames, forms, event handlers or script links. */
function sanitize(html: string): DocumentFragment {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const element of [...template.content.querySelectorAll('*')]) {
    if (BLOCKED.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith('on') || (/(^|:)(href|src|action|formaction)$/.test(name) && UNSAFE_URL.test(attribute.value))) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  return template.content;
}

export class HtmlBlockView implements NodeView {
  readonly dom: HTMLElement;
  private readonly drawing: HTMLElement;
  private readonly editor: HTMLTextAreaElement;
  private readonly hint: HTMLElement;
  private shown = '';
  private selected = false;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = 'marco-html-block';
    this.drawing = document.createElement('span');
    this.drawing.className = 'marco-html-drawing';
    this.drawing.title = t('Click to edit the HTML');
    this.editor = document.createElement('textarea');
    this.editor.className = 'marco-html-source';
    this.editor.spellcheck = false;
    this.editor.hidden = true;
    this.hint = document.createElement('span');
    this.hint.className = 'marco-html-hint';
    this.hint.textContent = t('Ctrl+Enter or click outside to apply, Esc to cancel');
    this.hint.hidden = true;
    this.dom.append(this.drawing, this.editor, this.hint);
    this.show();

    // Links in the drawing must not open; a click selects the block instead.
    this.drawing.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('a')) {
        event.preventDefault();
      }
    });
    this.editor.addEventListener('input', () => this.fit());
    this.editor.addEventListener('change', () => this.apply());
    // Applying the change can move the selection off the block while the box has focus;
    // the box then closes once it loses focus.
    this.editor.addEventListener('blur', () => {
      if (!this.selected) {
        this.close();
      }
    });
    this.editor.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.apply();
        this.view.focus();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.editor.value = this.value();
        this.view.focus();
      }
    });
  }

  private value(): string {
    return String(this.node.attrs.value ?? '');
  }

  private show(): void {
    const value = this.value();
    if (value !== this.shown) {
      this.shown = value;
      this.drawing.replaceChildren(sanitize(value));
    }
    if (document.activeElement !== this.editor) {
      this.editor.value = value;
    }
  }

  private fit(): void {
    this.editor.style.height = 'auto';
    this.editor.style.height = `${this.editor.scrollHeight + 2}px`;
  }

  private apply(): void {
    const pos = this.getPos();
    const value = this.editor.value;
    if (pos === undefined || value === this.value()) {
      return;
    }
    const tr = value.trim()
      ? this.view.state.tr.setNodeMarkup(pos, undefined, { value })
      : this.view.state.tr.delete(pos, pos + this.node.nodeSize);
    this.view.dispatch(tr);
  }

  update(node: Node): boolean {
    const value = String(node.attrs.value ?? '');
    if (node.type !== this.node.type || !isDrawableHtml(value) || !standsAlone(this.view, this.getPos)) {
      return false;
    }
    this.node = node;
    this.show();
    return true;
  }

  private close(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
    this.editor.hidden = true;
    this.hint.hidden = true;
  }

  selectNode(): void {
    this.selected = true;
    this.dom.classList.add('ProseMirror-selectednode');
    this.editor.hidden = false;
    this.hint.hidden = false;
    this.editor.value = this.value();
    this.fit();
  }

  deselectNode(): void {
    this.selected = false;
    // While the source box has focus it stays open; its blur closes it.
    if (document.activeElement !== this.editor) {
      this.close();
    }
  }

  stopEvent(event: Event): boolean {
    return this.editor.contains(event.target as globalThis.Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}
