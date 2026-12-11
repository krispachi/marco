import { type CmdKey, commandsCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { toggleEmphasisCommand, toggleInlineCodeCommand, toggleStrongCommand } from '@milkdown/kit/preset/commonmark';
import { toggleStrikethroughCommand } from '@milkdown/kit/preset/gfm';
import type { MarkType } from '@milkdown/kit/prose/model';
import { Plugin, TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { t } from './host';
import { editLink } from './links';
import { insertInlineMath } from './math';
import { button, floating, place } from './ui';

// A small formatting bar above selected text.

function markActive(state: EditorState, type: MarkType | undefined): boolean {
  const { from, to } = state.selection;
  return !!type && state.doc.rangeHasMark(from, to, type);
}

class SelectionToolbar {
  private readonly bar = floating('marco-selection-toolbar');
  private readonly marks: Array<[HTMLButtonElement, string]> = [];
  private pointerDown = false;

  constructor(
    private readonly view: EditorView,
    ctx: Ctx,
  ) {
    const call = <T>(key: CmdKey<T>) => () => {
      ctx.get(commandsCtx).call(key);
      view.focus();
    };
    const markButton = <T>(label: string, title: string, key: CmdKey<T>, mark: string) => {
      const element = button(label, title, call(key));
      this.marks.push([element, mark]);
      return element;
    };
    this.bar.append(
      markButton('<b>B</b>', t('Bold'), toggleStrongCommand.key, 'strong'),
      markButton('<i>I</i>', t('Italic'), toggleEmphasisCommand.key, 'emphasis'),
      markButton('<s>S</s>', t('Strikethrough'), toggleStrikethroughCommand.key, 'strike_through'),
      markButton('&lt;/&gt;', t('Inline code'), toggleInlineCodeCommand.key, 'inlineCode'),
      (() => {
        const element = button(t('Link'), t('Link'), () => {
          this.bar.hidden = true;
          editLink(view);
        });
        this.marks.push([element, 'link']);
        return element;
      })(),
      button('∑', t('Turn into a formula'), () => {
        const { from, to } = view.state.selection;
        const text = view.state.doc.textBetween(from, to, ' ');
        insertInlineMath(view, text.trim());
      }),
    );
    // Wait until the mouse is released, so the bar does not jump while selecting.
    view.dom.addEventListener('mousedown', () => {
      this.pointerDown = true;
      this.bar.hidden = true;
    });
    document.addEventListener('mouseup', () => {
      if (this.pointerDown) {
        this.pointerDown = false;
        setTimeout(() => this.update(this.view));
      }
    });
    view.dom.addEventListener('blur', () => setTimeout(() => this.update(this.view)));
  }

  update(view: EditorView): void {
    const { selection } = view.state;
    const usable =
      !this.pointerDown &&
      view.hasFocus() &&
      selection instanceof TextSelection &&
      !selection.empty &&
      !selection.$from.parent.type.spec.code &&
      selection.$from.sameParent(selection.$to);
    if (!usable) {
      this.bar.hidden = true;
      return;
    }
    const marks = view.state.schema.marks;
    for (const [element, name] of this.marks) {
      element.classList.toggle('active', markActive(view.state, marks[name]));
    }
    const start = view.coordsAtPos(selection.from);
    const end = view.coordsAtPos(selection.to);
    place(this.bar, { left: Math.min(start.left, end.left), top: Math.min(start.top, end.top), bottom: Math.max(start.bottom, end.bottom) }, 'above');
  }

  destroy(): void {
    this.bar.remove();
  }
}

export const selectionToolbar = $prose((ctx) => new Plugin({ view: (view) => new SelectionToolbar(view, ctx) }));
