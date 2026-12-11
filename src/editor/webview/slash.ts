import { type CmdKey, commandsCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import {
  codeBlockSchema,
  insertHrCommand,
  toggleBulletListCommand,
  toggleOrderedListCommand,
  turnIntoTextCommand,
  wrapInBlockquoteCommand,
  wrapInHeadingCommand,
} from '@milkdown/kit/preset/commonmark';
import { insertTableCommand, toggleTaskListCommand } from '@milkdown/kit/preset/gfm';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { ALERT_TYPES, alertLabel, insertAlert } from './alerts';
import { insertFootnote } from './footnotes';
import { post, t } from './host';
import { insertBlock, insertInlineMath, insertMathBlock } from './math';
import { escapeHtml, floating, place } from './ui';

// Typing "/" at the start of a line, or after a space, opens a menu of blocks to
// insert. Typing more filters it; arrows and Enter pick, Escape closes.

interface SlashItem {
  label: string;
  icon: string;
  /** Extra words to find the item by, in English and in the display language. */
  keywords: string;
  run: (view: EditorView, ctx: Ctx) => void;
}

function command<T>(key: CmdKey<T>, payload?: T) {
  return (_view: EditorView, ctx: Ctx) => {
    ctx.get(commandsCtx).call(key, payload);
  };
}

function items(): SlashItem[] {
  return [
    { label: t('Text'), icon: '¶', keywords: 'paragraph plain normal', run: command(turnIntoTextCommand.key) },
    { label: t('Heading 1'), icon: 'H1', keywords: 'h1 title', run: command(wrapInHeadingCommand.key, 1) },
    { label: t('Heading 2'), icon: 'H2', keywords: 'h2 subtitle', run: command(wrapInHeadingCommand.key, 2) },
    { label: t('Heading 3'), icon: 'H3', keywords: 'h3', run: command(wrapInHeadingCommand.key, 3) },
    { label: t('Bulleted list'), icon: '•', keywords: 'ul unordered bullet list', run: command(toggleBulletListCommand.key) },
    { label: t('Numbered list'), icon: '1.', keywords: 'ol ordered numbered list', run: command(toggleOrderedListCommand.key) },
    { label: t('Task list'), icon: '☐', keywords: 'todo checkbox task check', run: command(toggleTaskListCommand.key) },
    { label: t('Quote'), icon: '❝', keywords: 'blockquote quote citation', run: command(wrapInBlockquoteCommand.key) },
    ...ALERT_TYPES.map((type) => ({
      label: `${t('Alert')}: ${alertLabel(type)}`,
      icon: '!',
      keywords: `alert callout admonition ${type}`,
      run: (view: EditorView) => insertAlert(view, type),
    })),
    {
      label: t('Code block'),
      icon: '{ }',
      keywords: 'code fence pre program',
      run: (view, ctx) => insertBlock(view, codeBlockSchema.type(ctx).create({ language: '' })),
    },
    { label: t('Formula'), icon: '∑', keywords: 'math equation latex katex block display', run: (view) => insertMathBlock(view) },
    { label: t('Inline formula'), icon: '$', keywords: 'math equation latex katex inline', run: (view) => insertInlineMath(view) },
    { label: t('Footnote'), icon: 'x¹', keywords: 'footnote note reference citation', run: (view) => insertFootnote(view) },
    {
      label: t('Diagram (Mermaid)'),
      icon: '⧉',
      keywords: 'mermaid diagram chart flowchart graph sequence',
      run: (view, ctx) => {
        const type = codeBlockSchema.type(ctx);
        insertBlock(view, type.create({ language: 'mermaid' }, view.state.schema.text('flowchart LR\n    A[Start] --> B[End]')));
      },
    },
    { label: t('Table'), icon: '▦', keywords: 'table grid', run: command(insertTableCommand.key, { row: 3, col: 3 }) },
    { label: t('Image'), icon: '▣', keywords: 'image picture photo', run: () => post({ type: 'requestImage' }) },
    { label: t('Horizontal line'), icon: '―', keywords: 'hr rule divider separator line', run: command(insertHrCommand.key) },
    {
      label: t('Table of contents'),
      icon: '☰',
      keywords: 'toc contents outline',
      run: (view) => insertBlock(view, view.state.schema.nodes.paragraph.create(null, view.state.schema.text('[[toc]]')), false),
    },
    {
      label: t('Page break'),
      icon: '⤓',
      keywords: 'page break pagebreak new page',
      run: (view) => {
        const { schema } = view.state;
        insertBlock(view, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: '<!-- pagebreak -->' })), false);
      },
    },
  ];
}

let editorCtx: Ctx | undefined;

interface SlashState {
  /** Position of the "/" character. */
  from: number;
}

const key = new PluginKey<SlashState | null>('marcoSlash');

function query(view: EditorView, state: SlashState): string {
  return view.state.doc.textBetween(state.from + 1, view.state.selection.from, '\n');
}

function matches(item: SlashItem, text: string): boolean {
  const words = text.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const haystack = `${item.label} ${item.keywords}`.toLowerCase();
  return words.every((word) => haystack.includes(word));
}

class SlashMenu {
  private readonly menu = floating('marco-menu marco-slash-menu');
  private shown: SlashItem[] = [];
  private index = 0;
  private lastQuery: string | undefined;
  private readonly all = items();

  constructor(private readonly view: EditorView) {
    this.menu.setAttribute('role', 'listbox');
  }

  update(view: EditorView): void {
    const state = key.getState(view.state);
    if (!state || !view.hasFocus()) {
      this.menu.hidden = true;
      this.lastQuery = undefined;
      return;
    }
    const text = query(view, state);
    if (text !== this.lastQuery) {
      this.lastQuery = text;
      this.index = 0;
      this.shown = this.all.filter((item) => matches(item, text));
      if (this.shown.length === 0 && /\s$/.test(text)) {
        view.dispatch(view.state.tr.setMeta(key, { close: true }));
        return;
      }
    }
    this.render();
    const coords = view.coordsAtPos(state.from);
    place(this.menu, coords);
  }

  private render(): void {
    if (this.shown.length === 0) {
      this.menu.innerHTML = `<div class="marco-menu-empty">${escapeHtml(t('No matching blocks'))}</div>`;
      return;
    }
    this.menu.replaceChildren(
      ...this.shown.map((item, index) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.setAttribute('role', 'option');
        element.className = index === this.index ? 'active' : '';
        element.innerHTML = `<span class="marco-menu-icon">${escapeHtml(item.icon)}</span>${escapeHtml(item.label)}`;
        element.addEventListener('click', () => this.pick(index));
        return element;
      }),
    );
    this.menu.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }

  /** Keys while the menu is open. Returns true when the key was used. */
  handleKey(event: KeyboardEvent): boolean {
    if (this.menu.hidden) {
      return false;
    }
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (this.shown.length > 0) {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          this.index = (this.index + step + this.shown.length) % this.shown.length;
          this.render();
        }
        return true;
      case 'Enter':
      case 'Tab':
        if (this.shown.length === 0) {
          return false;
        }
        this.pick(this.index);
        return true;
      case 'Escape':
        this.view.dispatch(this.view.state.tr.setMeta(key, { close: true }));
        return true;
    }
    return false;
  }

  private pick(index: number): void {
    const item = this.shown[index];
    const state = key.getState(this.view.state);
    if (!item || !state || !editorCtx) {
      return;
    }
    // Remove the typed "/query" first, then run the item on the now empty spot.
    const tr = this.view.state.tr.delete(state.from, this.view.state.selection.from).setMeta(key, { close: true });
    this.view.dispatch(tr);
    item.run(this.view, editorCtx);
    this.view.focus();
  }

  destroy(): void {
    this.menu.remove();
  }
}

let menu: SlashMenu | undefined;

export const slashMenu = $prose((ctx) => {
  editorCtx = ctx;
  return new Plugin<SlashState | null>({
    key,
    state: {
      init: () => null,
      apply(tr, value, _old, state) {
        const meta = tr.getMeta(key) as { open?: number; close?: boolean } | undefined;
        if (meta?.close) {
          return null;
        }
        if (meta?.open !== undefined) {
          return { from: meta.open };
        }
        if (!value) {
          return null;
        }
        const from = tr.mapping.map(value.from);
        const { selection } = state;
        const $cursor = selection.empty ? selection.$from : undefined;
        // Close when the cursor leaves the "/query" text or the slash is gone.
        if (!$cursor || $cursor.pos <= from || $cursor.pos - from > 40 || $cursor.parent !== state.doc.resolve(from).parent) {
          return null;
        }
        const text = state.doc.textBetween(from, $cursor.pos, '\n');
        if (!text.startsWith('/') || text.includes('\n')) {
          return null;
        }
        return { from };
      },
    },
    view: (view) => (menu = new SlashMenu(view)),
    props: {
      handleTextInput(view, from, to, text) {
        if (text !== '/' || key.getState(view.state)) {
          return false;
        }
        const $from = view.state.doc.resolve(from);
        if ($from.parent.type.spec.code || !$from.parent.isTextblock) {
          return false;
        }
        const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\n');
        if (before && !/\s$/.test(before)) {
          return false;
        }
        view.dispatch(view.state.tr.insertText('/', from, to).setMeta(key, { open: from }));
        return true;
      },
      handleKeyDown(_view, event) {
        return menu?.handleKey(event) ?? false;
      },
    },
  });
});
