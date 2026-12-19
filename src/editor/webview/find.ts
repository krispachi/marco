import type { Node } from '@milkdown/kit/prose/model';
import { Plugin, PluginKey } from '@milkdown/kit/prose/state';
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { t } from './host';
import { button, escapeHtml } from './ui';

// Find and replace in the visual editor (Ctrl+F, Ctrl+H). Only the document text is
// searched, not the toolbar or the formula sources. Matches do not cross formulas,
// images or other non-text parts inside a paragraph.

interface Match {
  from: number;
  to: number;
}

interface FindState {
  query: string;
  caseSensitive: boolean;
  matches: Match[];
  current: number;
}

type FindMeta = Partial<Pick<FindState, 'query' | 'caseSensitive' | 'current'>>;

const key = new PluginKey<FindState>('marco-find');
const EMPTY: FindState = { query: '', caseSensitive: false, matches: [], current: -1 };
const MAX_MATCHES = 5000;

export function findMatches(doc: Node, query: string, caseSensitive: boolean): Match[] {
  if (!query) {
    return [];
  }
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), caseSensitive ? 'gu' : 'giu');
  const matches: Match[] = [];
  doc.descendants((node, pos) => {
    if (matches.length >= MAX_MATCHES) {
      return false;
    }
    if (!node.isTextblock) {
      return true;
    }
    let text = '';
    let start = 0;
    const search = () => {
      for (const found of text.matchAll(pattern)) {
        matches.push({ from: start + found.index, to: start + found.index + found[0].length });
      }
      text = '';
    };
    node.forEach((child, offset) => {
      if (child.isText) {
        if (!text) {
          start = pos + 1 + offset;
        }
        text += child.text;
      } else {
        search();
      }
    });
    search();
    return false;
  });
  return matches.slice(0, MAX_MATCHES);
}

function nearest(matches: Match[], pos: number): number {
  if (matches.length === 0) {
    return -1;
  }
  const index = matches.findIndex((match) => match.from >= pos);
  return index === -1 ? 0 : index;
}

const findPlugin = $prose(
  () =>
    new Plugin<FindState>({
      key,
      state: {
        init: () => EMPTY,
        apply(tr, value, _old, newState) {
          const meta = tr.getMeta(key) as FindMeta | undefined;
          if (!meta && !tr.docChanged) {
            return value;
          }
          const query = meta?.query ?? value.query;
          const caseSensitive = meta?.caseSensitive ?? value.caseSensitive;
          const matches = findMatches(newState.doc, query, caseSensitive);
          let current = meta?.current ?? value.current;
          if (meta && (meta.query !== undefined || meta.caseSensitive !== undefined) && meta.current === undefined) {
            current = nearest(matches, newState.selection.from);
          }
          current = matches.length === 0 ? -1 : Math.max(0, Math.min(current, matches.length - 1));
          return { query, caseSensitive, matches, current };
        },
      },
      props: {
        decorations(state) {
          const find = key.getState(state);
          if (!find || find.matches.length === 0) {
            return null;
          }
          return DecorationSet.create(
            state.doc,
            find.matches.map((match, index) =>
              Decoration.inline(match.from, match.to, { class: index === find.current ? 'marco-find marco-find-current' : 'marco-find' }),
            ),
          );
        },
      },
      view(view) {
        const bar = new FindBar(view);
        return { update: () => bar.refresh(), destroy: () => bar.destroy() };
      },
    }),
);

class FindBar {
  private readonly element: HTMLElement;
  private readonly findInput: HTMLInputElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly caseButton: HTMLButtonElement;
  private readonly onKeydown = (event: KeyboardEvent) => this.shortcut(event);

  constructor(private readonly view: EditorView) {
    this.element = document.createElement('div');
    this.element.className = 'marco-find-bar';
    this.element.hidden = true;
    this.element.innerHTML = `
      <div class="row">
        <input type="text" class="find-input" spellcheck="false" placeholder="${escapeHtml(t('Find'))}" aria-label="${escapeHtml(t('Find'))}">
        <span class="count" aria-live="polite"></span>
      </div>
      <div class="row">
        <input type="text" class="replace-input" spellcheck="false" placeholder="${escapeHtml(t('Replace with'))}" aria-label="${escapeHtml(t('Replace with'))}">
      </div>`;
    const [findRow, replaceRow] = this.element.querySelectorAll('.row');
    this.findInput = this.element.querySelector('.find-input')!;
    this.replaceInput = this.element.querySelector('.replace-input')!;
    this.count = this.element.querySelector('.count')!;
    this.caseButton = button('Aa', t('Match case'), () => this.setCase(!this.state().caseSensitive), 'toggle');
    findRow.append(
      this.caseButton,
      button('↑', t('Previous match (Shift+Enter)'), () => this.go(-1)),
      button('↓', t('Next match (Enter)'), () => this.go(1)),
      button('×', t('Close (Esc)'), () => this.close()),
    );
    replaceRow.append(
      button(escapeHtml(t('Replace')), t('Replace this match (Enter)'), () => this.replace(), 'text'),
      button(escapeHtml(t('Replace all')), t('Replace all matches'), () => this.replaceAll(), 'text'),
    );
    document.body.appendChild(this.element);

    this.findInput.addEventListener('input', () => {
      this.setMeta({ query: this.findInput.value });
      this.reveal();
    });
    this.findInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.go(event.shiftKey ? -1 : 1);
      }
    });
    this.replaceInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        this.replace();
      }
    });
    document.addEventListener('keydown', this.onKeydown, true);
    document.getElementById('find-button')?.addEventListener('click', () => this.open(false));
  }

  private state(): FindState {
    return key.getState(this.view.state) ?? EMPTY;
  }

  private setMeta(meta: FindMeta): void {
    this.view.dispatch(this.view.state.tr.setMeta(key, meta));
  }

  private shortcut(event: KeyboardEvent): void {
    // Esc also closes the bar after its focused button became disabled (focus is then on the page).
    if (event.key === 'Escape' && !this.element.hidden && (event.target === document.body || this.element.contains(event.target as HTMLElement))) {
      event.preventDefault();
      this.close();
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (!mod || event.altKey || event.shiftKey) {
      return;
    }
    const letter = event.key.toLowerCase();
    if (letter === 'f' || letter === 'h') {
      event.preventDefault();
      event.stopPropagation();
      this.open(letter === 'h');
    }
  }

  open(replace: boolean): void {
    const { selection, doc } = this.view.state;
    const selected = selection.empty ? '' : doc.textBetween(selection.from, selection.to, ' ');
    const toolbar = document.getElementById('toolbar');
    this.element.style.top = `${(toolbar?.getBoundingClientRect().bottom ?? 0) + 8}px`;
    this.element.hidden = false;
    if (selected && !selected.includes('\n') && selected.length <= 200) {
      this.findInput.value = selected;
    }
    if (this.findInput.value !== this.state().query) {
      this.setMeta({ query: this.findInput.value });
    } else {
      this.refresh();
    }
    const input = replace && this.findInput.value ? this.replaceInput : this.findInput;
    input.focus();
    input.select();
  }

  private close(): void {
    this.element.hidden = true;
    this.setMeta({ query: '' });
    this.view.focus();
  }

  private setCase(caseSensitive: boolean): void {
    this.setMeta({ caseSensitive });
  }

  private go(step: number): void {
    const { matches, current } = this.state();
    if (matches.length === 0) {
      return;
    }
    this.setMeta({ current: (current + step + matches.length) % matches.length });
    this.reveal();
  }

  private reveal(): void {
    requestAnimationFrame(() => document.querySelector('#editor .marco-find-current')?.scrollIntoView({ block: 'center' }));
  }

  private replace(): void {
    const { matches, current } = this.state();
    const match = matches[current];
    if (!match) {
      return;
    }
    // The match after it takes its place in the list, so "current" stays the same.
    const tr = this.view.state.tr.insertText(this.replaceInput.value, match.from, match.to);
    this.view.dispatch(tr.setMeta(key, { current }));
    this.reveal();
  }

  private replaceAll(): void {
    const { matches } = this.state();
    if (matches.length === 0) {
      return;
    }
    let tr = this.view.state.tr;
    for (const match of [...matches].reverse()) {
      tr = tr.insertText(this.replaceInput.value, match.from, match.to);
    }
    this.view.dispatch(tr);
  }

  refresh(): void {
    if (this.element.hidden) {
      return;
    }
    const { query, matches, current, caseSensitive } = this.state();
    this.count.textContent = !query
      ? ''
      : matches.length === 0
        ? t('No results')
        : t('{0} of {1}').replace('{0}', String(current + 1)).replace('{1}', String(matches.length) + (matches.length >= MAX_MATCHES ? '+' : ''));
    this.count.classList.toggle('none', !!query && matches.length === 0);
    this.caseButton.classList.toggle('active', caseSensitive);
    this.caseButton.setAttribute('aria-pressed', String(caseSensitive));
    for (const control of this.element.querySelectorAll<HTMLButtonElement>('.row:last-child button')) {
      control.disabled = matches.length === 0;
    }
  }

  destroy(): void {
    document.removeEventListener('keydown', this.onKeydown, true);
    this.element.remove();
  }
}

export const find = [findPlugin];
