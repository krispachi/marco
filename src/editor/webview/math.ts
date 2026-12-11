import { InputRule } from '@milkdown/kit/prose/inputrules';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { NodeSelection, Plugin, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView, NodeView } from '@milkdown/kit/prose/view';
import { $inputRule, $nodeSchema, $prose, $remark, $view } from '@milkdown/kit/utils';
import remarkMath from 'remark-math';
import { features, onFeaturesChanged, renderMath, t } from './host';
import { escapeHtml, floating, place } from './ui';

// Math in the visual editor: formulas are drawn with KaTeX (by the extension, with the
// document's macros). Inline math is a small object that opens an editing box when
// clicked; display math is a block whose LaTeX source shows while the cursor is in it.

const mathRemark = $remark('marcoMath', () => remarkMath);

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * Applies the same rule for single dollars as the exporter (Pandoc's): the text right
 * inside the dollars may not start or end with a space, and the closing dollar may not
 * be followed by a digit. So "$5 and $10" stays text instead of becoming math.
 */
const pandocDollars = $remark('marcoPandocDollars', () => () => (tree: unknown, file: unknown) => {
  const source = String(file ?? '');
  const visit = (node: MdNode) => {
    if (!node.children) {
      return;
    }
    node.children = node.children.map((child) => {
      visit(child);
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (child.type !== 'inlineMath' || start === undefined || end === undefined) {
        return child;
      }
      const raw = source.slice(start, end);
      const value = child.value ?? '';
      const single = raw.startsWith('$') && !raw.startsWith('$$');
      const valid = !single || (!/^\s|\s$/.test(value) && value.length > 0 && !/^\d/.test(source.charAt(end)));
      return valid ? child : { type: 'text', value: raw, position: child.position };
    });
  };
  visit(tree as MdNode);
});

export const mathInline = $nodeSchema('math_inline', () => ({
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  attrs: { value: { default: '' } },
  parseDOM: [{ tag: 'span[data-type="math_inline"]', getAttrs: (dom) => ({ value: (dom as HTMLElement).dataset.value ?? '' }) }],
  toDOM: (node) => ['span', { 'data-type': 'math_inline', 'data-value': node.attrs.value, class: 'marco-math-inline' }, `$${node.attrs.value}$`],
  parseMarkdown: {
    match: (node) => node.type === 'inlineMath',
    runner: (state, node, type) => {
      state.addNode(type, { value: String(node.value ?? '') });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'math_inline',
    runner: (state, node) => {
      state.addNode('inlineMath', undefined, String(node.attrs.value));
    },
  },
}));

export const mathBlock = $nodeSchema('math_block', () => ({
  content: 'text*',
  group: 'block',
  marks: '',
  defining: true,
  code: true,
  parseDOM: [{ tag: 'pre.marco-math-block', preserveWhitespace: 'full' }],
  toDOM: () => ['pre', { class: 'marco-math-block' }, ['code', 0]],
  parseMarkdown: {
    match: (node) => node.type === 'math',
    runner: (state, node, type) => {
      state.openNode(type);
      const value = String(node.value ?? '');
      if (value) {
        state.addText(value);
      }
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'math_block',
    runner: (state, node) => {
      state.addNode('math', undefined, node.textContent);
    },
  },
}));

/** Typing $x^2$ turns into a formula, with the same dollar rules as above. */
const mathInputRule = $inputRule(
  (ctx) =>
    new InputRule(/(?<![\\$\w])\$([^\s$](?:[^$]*[^\s$])?)\$$/, (state, match, start, end) => {
      const node = mathInline.type(ctx).create({ value: match[1] });
      return state.tr.replaceWith(start, end, node);
    }),
);

// ---------------------------------------------------------------- drawing

/** Draws a formula into an element; shows the source while math is turned off. */
export async function drawMath(element: HTMLElement, tex: string, display: boolean, isCurrent: () => boolean): Promise<void> {
  if (!tex.trim()) {
    element.innerHTML = `<span class="marco-placeholder">${escapeHtml(t('Empty formula'))}</span>`;
    return;
  }
  if (!features.math) {
    element.textContent = display ? `$$${tex}$$` : `$${tex}$`;
    return;
  }
  const html = await renderMath(tex, display);
  if (isCurrent()) {
    element.innerHTML = html;
  }
}

class InlineMathView implements NodeView {
  readonly dom: HTMLElement;
  private value: string;

  constructor(
    private node: ProseNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('span');
    this.dom.className = 'marco-math-inline';
    this.dom.contentEditable = 'false';
    this.dom.title = t('Click to edit the formula');
    this.value = String(node.attrs.value);
    this.draw();
    views.add(this);
  }

  draw(): void {
    const value = this.value;
    void drawMath(this.dom, value, false, () => this.value === value);
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    if (node.attrs.value !== this.value) {
      this.value = String(node.attrs.value);
      this.draw();
    }
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
    // Opened by a click; moving over the formula with the arrow keys only selects it
    // (Enter opens it then, see mathKeys).
    if (Date.now() - lastPointerDown < 600) {
      this.open();
    }
  }

  open(): void {
    mathEditor.open(this.view, this.getPos, this.value, this.dom);
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
    mathEditor.closeOnDeselect();
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    views.delete(this);
  }
}

class MathBlockView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly preview: HTMLElement;
  private source: string;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private node: ProseNode,
    view: EditorView,
    getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('div');
    this.dom.className = 'marco-math-block marco-rendered-block';
    const pre = document.createElement('pre');
    pre.className = 'marco-source';
    this.contentDOM = document.createElement('code');
    pre.appendChild(this.contentDOM);
    this.preview = document.createElement('div');
    this.preview.className = 'marco-preview math-block';
    this.preview.contentEditable = 'false';
    this.preview.title = t('Click to edit the formula');
    // A click on the drawing puts the cursor at the end of the source.
    this.preview.addEventListener('mousedown', (event) => {
      event.preventDefault();
      const pos = getPos();
      if (pos !== undefined) {
        const end = pos + 1 + this.node.content.size;
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
        view.focus();
      }
    });
    this.dom.append(pre, this.preview);
    this.source = node.textContent;
    this.draw();
    views.add(this);
  }

  draw(): void {
    const source = this.source;
    void drawMath(this.preview, source, true, () => this.source === source);
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    if (node.textContent !== this.source) {
      this.source = node.textContent;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.draw(), 150);
    }
    return true;
  }

  ignoreMutation(mutation: MutationRecord | { type: 'selection'; target: Node }): boolean {
    return mutation.type !== 'selection' && !this.contentDOM.contains(mutation.target);
  }

  destroy(): void {
    clearTimeout(this.timer);
    views.delete(this);
  }
}

const views = new Set<{ draw(): void }>();
onFeaturesChanged(() => views.forEach((view) => view.draw()));

let lastPointerDown = 0;
document.addEventListener('mousedown', () => (lastPointerDown = Date.now()), true);

/** Enter on a selected formula opens its editing box. */
const mathKeys = $prose(
  () =>
    new Plugin({
      props: {
        handleKeyDown(view, event) {
          const selection = view.state.selection;
          if (event.key !== 'Enter' || !(selection instanceof NodeSelection) || selection.node.type.name !== 'math_inline') {
            return false;
          }
          const dom = view.nodeDOM(selection.from);
          for (const item of views) {
            if (item instanceof InlineMathView && item.dom === dom) {
              item.open();
              return true;
            }
          }
          return false;
        },
      },
    }),
);

const mathInlineView = $view(mathInline.node, () => (node, view, getPos) => new InlineMathView(node, view, getPos));
const mathBlockView = $view(mathBlock.node, () => (node, view, getPos) => new MathBlockView(node, view, getPos));

// ---------------------------------------------------------------- editing box for inline math

class MathEditor {
  private readonly box = floating('marco-math-editor');
  private readonly input = document.createElement('textarea');
  private readonly preview = document.createElement('div');
  private target: { view: EditorView; getPos: () => number | undefined; original: string } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** When the box was opened: the click that opened it may still move focus and selection. */
  private openedAt = 0;

  constructor() {
    this.input.rows = 2;
    this.input.spellcheck = false;
    this.input.placeholder = 'E = mc^2';
    this.preview.className = 'marco-math-editor-preview';
    const hint = document.createElement('div');
    hint.className = 'marco-hint';
    hint.textContent = t('Enter to apply, Esc to cancel, Shift+Enter for a new line');
    this.box.append(this.input, this.preview, hint);

    this.input.addEventListener('input', () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.drawPreview(), 120);
    });
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        this.close(true, true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        this.close(false, true);
      }
    });
    // Closed by a click outside, not on blur: in VS Code the click that opened the box
    // can still give focus back to the text right after it opened.
    document.addEventListener(
      'mousedown',
      (event) => {
        if (this.target && !this.box.contains(event.target as Node)) {
          this.close(true);
        }
      },
      true,
    );
  }

  private settling(): boolean {
    return Date.now() - this.openedAt < 500;
  }

  /** The formula is no longer selected; ignored while the opening click settles. */
  closeOnDeselect(): void {
    if (!this.settling()) {
      this.close(true);
    }
  }

  open(view: EditorView, getPos: () => number | undefined, value: string, anchor: HTMLElement): void {
    if (this.target) {
      this.close(true);
    }
    this.target = { view, getPos, original: value };
    this.openedAt = Date.now();
    this.input.value = value;
    this.drawPreview();
    place(this.box, anchor.getBoundingClientRect());
    // Wait for the click that selected the formula to finish before moving focus, and
    // take it back if the text takes it while that click settles.
    const target = this.target;
    const take = () => {
      if (this.target === target && document.activeElement !== this.input) {
        this.input.focus();
        this.input.select();
      }
    };
    setTimeout(take);
    const keep = () => this.settling() && setTimeout(take);
    view.dom.addEventListener('focus', keep);
    setTimeout(() => view.dom.removeEventListener('focus', keep), 600);
  }

  /** Writes the formula back (or removes it when empty) and returns to the text. */
  close(apply: boolean, refocus = false): void {
    const target = this.target;
    if (!target) {
      return;
    }
    this.target = undefined;
    this.box.hidden = true;
    clearTimeout(this.timer);
    const { view, getPos, original } = target;
    const pos = getPos();
    const value = this.input.value.replace(/\s*\n\s*/g, ' ').trim();
    if (pos !== undefined && view.state.doc.nodeAt(pos)?.type.name === 'math_inline') {
      const tr = view.state.tr;
      if (apply && value !== original) {
        if (value) {
          tr.setNodeMarkup(pos, undefined, { value });
        } else {
          tr.delete(pos, pos + 1);
        }
      }
      if (refocus) {
        const after = tr.doc.nodeAt(pos)?.type.name === 'math_inline' ? pos + 1 : pos;
        tr.setSelection(TextSelection.create(tr.doc, after));
      }
      if (tr.docChanged || tr.selectionSet) {
        view.dispatch(tr);
      }
    }
    if (refocus) {
      view.focus();
    }
  }

  private drawPreview(): void {
    const value = this.input.value;
    void drawMath(this.preview, value, false, () => this.input.value === value);
  }
}

const mathEditor = new MathEditor();

/** Inserts an empty inline formula at the cursor and opens its editing box. */
export function insertInlineMath(view: EditorView, value = ''): void {
  const type = view.state.schema.nodes.math_inline;
  const { from, to } = view.state.selection;
  const tr = view.state.tr.replaceWith(from, to, type.create({ value }));
  tr.setSelection(NodeSelection.create(tr.doc, from));
  view.dispatch(tr);
}

/** Puts a display formula in place of the current empty paragraph, or after the block. */
export function insertMathBlock(view: EditorView): void {
  const node = view.state.schema.nodes.math_block.create();
  insertBlock(view, node);
}

/** Replaces the cursor's paragraph when it is empty, otherwise adds the block after it. */
export function insertBlock(view: EditorView, node: ProseNode, cursorInside = true): void {
  const { $from } = view.state.selection;
  const parent = $from.parent;
  let tr = view.state.tr;
  let pos: number;
  if (parent.type.name === 'paragraph' && parent.content.size === 0 && $from.depth > 0) {
    pos = $from.before();
    tr = tr.replaceWith(pos, $from.after(), node);
  } else {
    pos = $from.depth > 0 ? $from.after(1) : $from.pos;
    tr = tr.insert(pos, node);
  }
  const inside = cursorInside && node.isTextblock ? pos + 1 + node.content.size : Math.min(pos + node.nodeSize, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(inside)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

export const math = [mathRemark, pandocDollars, mathInline, mathBlock, mathInputRule, mathInlineView, mathBlockView, mathKeys].flat();
