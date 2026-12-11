import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView, type NodeView } from '@milkdown/kit/prose/view';
import { codeBlockSchema } from '@milkdown/kit/preset/commonmark';
import { $prose, $view } from '@milkdown/kit/utils';
import { features, mermaidSrc, nonce, onFeaturesChanged, t } from './host';
import { drawMath } from './math';
import { escapeHtml } from './ui';

// Code blocks get a field for their language. Mermaid and math blocks are drawn,
// and their source shows while the cursor is in them (the 'marco-active' class).

type Kind = 'code' | 'mermaid' | 'math';

function kindOf(language: string): Kind {
  const name = language.trim().toLowerCase();
  if (name === 'mermaid' && features.mermaid) {
    return 'mermaid';
  }
  if (name === 'math' && features.math) {
    return 'math';
  }
  return 'code';
}

class CodeBlockView implements NodeView {
  readonly dom: HTMLElement;
  readonly contentDOM: HTMLElement;
  private readonly language: HTMLInputElement;
  private readonly preview: HTMLElement;
  private source: string;
  private kind: Kind = 'code';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private node: ProseNode,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('div');
    this.dom.className = 'marco-code-block';

    const header = document.createElement('div');
    header.className = 'marco-code-header';
    header.contentEditable = 'false';
    this.language = document.createElement('input');
    this.language.className = 'marco-code-language';
    this.language.placeholder = t('language');
    this.language.spellcheck = false;
    this.language.setAttribute('list', 'marco-languages');
    this.language.title = t('Language of the code, such as js, python or mermaid');
    this.language.addEventListener('change', () => this.setLanguage());
    this.language.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        if (event.key === 'Enter') {
          this.setLanguage();
        }
        this.focusSource();
      }
    });
    header.appendChild(this.language);

    const pre = document.createElement('pre');
    pre.className = 'marco-source';
    this.contentDOM = document.createElement('code');
    pre.appendChild(this.contentDOM);

    this.preview = document.createElement('div');
    this.preview.className = 'marco-preview';
    this.preview.contentEditable = 'false';
    this.preview.addEventListener('mousedown', (event) => {
      event.preventDefault();
      this.focusSource();
    });

    this.dom.append(header, pre, this.preview);
    this.source = node.textContent;
    this.applyNode();
    views.add(this);
  }

  /** Updates the language field and the drawing for the current node. */
  private applyNode(): void {
    const language = String(this.node.attrs.language ?? '');
    if (document.activeElement !== this.language) {
      this.language.value = language;
    }
    const kind = kindOf(language);
    const changed = kind !== this.kind;
    this.kind = kind;
    this.dom.classList.toggle('marco-rendered-block', kind !== 'code');
    this.dom.dataset.kind = kind;
    this.preview.title = kind === 'mermaid' ? t('Click to edit the diagram') : t('Click to edit the formula');
    if (kind === 'code') {
      this.preview.replaceChildren();
    } else if (changed) {
      this.draw();
    }
  }

  /** Redraws after the document's settings changed (math or Mermaid turned on or off, theme). */
  refresh(): void {
    const before = this.kind;
    this.applyNode();
    if (this.kind === before) {
      this.draw();
    }
  }

  draw(): void {
    const source = this.source;
    if (this.kind === 'math') {
      void drawMath(this.preview, source, true, () => this.source === source);
    } else if (this.kind === 'mermaid') {
      void drawDiagram(this.preview, source, () => this.source === source && this.kind === 'mermaid');
    }
  }

  private setLanguage(): void {
    const pos = this.getPos();
    const language = this.language.value.trim();
    if (pos === undefined || language === this.node.attrs.language) {
      return;
    }
    this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, language }));
  }

  private focusSource(): void {
    const pos = this.getPos();
    if (pos !== undefined) {
      const end = pos + 1 + this.node.content.size;
      this.view.dispatch(this.view.state.tr.setSelection(TextSelection.create(this.view.state.doc, end)));
      this.view.focus();
    }
  }

  update(node: ProseNode): boolean {
    if (node.type !== this.node.type) {
      return false;
    }
    this.node = node;
    const sourceChanged = node.textContent !== this.source;
    this.source = node.textContent;
    this.applyNode();
    if (sourceChanged && this.kind !== 'code') {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.draw(), this.kind === 'mermaid' ? 400 : 150);
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target === this.language;
  }

  ignoreMutation(mutation: MutationRecord | { type: 'selection'; target: Node }): boolean {
    return mutation.type !== 'selection' && !this.contentDOM.contains(mutation.target);
  }

  destroy(): void {
    clearTimeout(this.timer);
    views.delete(this);
  }
}

const views = new Set<CodeBlockView>();
onFeaturesChanged(() => {
  diagramCache.clear();
  views.forEach((view) => view.refresh());
});

const codeBlockNodeView = $view(codeBlockSchema.node, () => (node, view, getPos) => new CodeBlockView(node, view, getPos));

/** Marks the code or math block that holds the cursor, so its source is shown. */
function activeBlock(state: EditorState): DecorationSet | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === 'code_block' || node.type.name === 'math_block') {
      const pos = $from.before(depth);
      return DecorationSet.create(state.doc, [Decoration.node(pos, pos + node.nodeSize, { class: 'marco-active' })]);
    }
  }
  return null;
}

const activeBlockPlugin = $prose(() => new Plugin({ props: { decorations: activeBlock } }));

export const codeBlockView = [codeBlockNodeView, activeBlockPlugin];

// ---------------------------------------------------------------- Mermaid

interface Mermaid {
  initialize(config: Record<string, unknown>): void;
  render(id: string, source: string): Promise<{ svg: string }>;
}

let mermaidLoading: Promise<Mermaid> | undefined;
let initializedTheme = '';
let diagramCounter = 0;
const diagramCache = new Map<string, string>();
// Mermaid draws one diagram at a time.
let queue: Promise<unknown> = Promise.resolve();

function loadMermaid(): Promise<Mermaid> {
  mermaidLoading ??= new Promise<Mermaid>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = mermaidSrc;
    script.nonce = nonce;
    script.onload = () => resolve((window as unknown as { mermaid: Mermaid }).mermaid);
    script.onerror = () => {
      mermaidLoading = undefined;
      reject(new Error('Mermaid could not be loaded.'));
    };
    document.head.appendChild(script);
  });
  return mermaidLoading;
}

async function drawDiagram(element: HTMLElement, source: string, isCurrent: () => boolean): Promise<void> {
  if (!source.trim()) {
    element.innerHTML = `<span class="marco-placeholder">${escapeHtml(t('Empty diagram'))}</span>`;
    return;
  }
  const key = `${features.mermaidTheme}\n${source}`;
  let svg = diagramCache.get(key);
  if (svg === undefined) {
    if (!element.firstChild) {
      element.innerHTML = `<span class="marco-placeholder">${escapeHtml(t('Drawing the diagram...'))}</span>`;
    }
    const job = queue.then(async () => {
      if (!isCurrent()) {
        return undefined;
      }
      const mermaid = await loadMermaid();
      if (initializedTheme !== features.mermaidTheme) {
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: features.mermaidTheme });
        initializedTheme = features.mermaidTheme;
      }
      const id = `marco-diagram-${++diagramCounter}`;
      try {
        return (await mermaid.render(id, source)).svg;
      } catch (error) {
        return `<span class="mermaid-error">${escapeHtml(error instanceof Error ? error.message : String(error))}</span>`;
      } finally {
        // A failed drawing can leave Mermaid's working elements in the page.
        document.getElementById(id)?.remove();
        document.getElementById(`d${id}`)?.remove();
      }
    });
    queue = job.catch(() => undefined);
    try {
      svg = await job;
    } catch (error) {
      svg = `<span class="mermaid-error">${escapeHtml(error instanceof Error ? error.message : String(error))}</span>`;
    }
    if (svg === undefined) {
      return;
    }
    diagramCache.set(key, svg);
    if (diagramCache.size > 40) {
      diagramCache.delete(diagramCache.keys().next().value as string);
    }
  }
  if (isCurrent()) {
    element.innerHTML = svg;
  }
}
