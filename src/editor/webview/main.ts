// The visual (WYSIWYG) Markdown editor that runs inside the webview. The Markdown
// file in VS Code stays the single source of truth: every change made here is sent
// to the extension as new text, and changes made elsewhere (the text editor, undo,
// git) arrive as text and are merged into the view.
import { type CmdKey, defaultValueCtx, Editor, editorViewCtx, preserveSourceCtx, remarkStringifyOptionsCtx, rootCtx } from '@milkdown/kit/core';
import { clipboard } from '@milkdown/kit/plugin/clipboard';
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener';
import {
  commonmark,
  createCodeBlockCommand,
  insertHrCommand,
  insertImageCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  toggleBlockquoteCommand,
  toggleBulletListCommand,
  toggleOrderedListCommand,
  turnIntoTextCommand,
  wrapInHeadingCommand,
} from '@milkdown/kit/preset/commonmark';
import {
  getGfmFormat,
  gfm,
  insertTableCommand,
  taskCheckboxPlugin,
  toggleStrikethroughCommand,
  toggleTaskListCommand,
} from '@milkdown/kit/preset/gfm';
import { callCommand, getMarkdown, setMarkdown } from '@milkdown/kit/utils';
import { readYamlValue, writeYamlValue } from '../frontMatterFields';
import '@milkdown/kit/prose/view/style/prosemirror.css';
import '@milkdown/kit/prose/tables/style/tables.css';
import {
  joinFrontMatter,
  normalizeMathDelimiters,
  restoreDollars,
  restoreMarkers,
  restoreUnedited,
  splitFrontMatter,
  type NormalizedMath,
} from '../source';
import { alerts } from './alerts';
import { codeBlockView } from './code';
import { find } from './find';
import { footnotes, insertFootnote } from './footnotes';
import { highlight } from './highlight';
import { post, receiveAnswer, receiveMath, setFeatures, type features } from './host';
import { imageDrop } from './images';
import { imageResize } from './imageResize';
import { editLink, links } from './links';
import { insertInlineMath, math } from './math';
import { selectionToolbar } from './selection';
import { slashMenu } from './slash';
import { tableTools } from './tables';
import { tocOutline } from './toc';
import { setupZoom } from './zoom';

type HostMessage =
  | { type: 'update'; text: string }
  | { type: 'style'; css: string; zoomMode: 'fitWindow' | 'page'; features: typeof features }
  | { type: 'image'; src: string; alt: string }
  | { type: 'math'; items: Array<{ tex: string; display: boolean; html: string }> }
  | { type: 'answer'; id: number; value: unknown };

const HOST = 'host';

let editor: Editor | undefined;
let frontMatter = '';
/** The body as loaded, and the form given to the editor (see normalizeMathDelimiters). */
let originalBody = '';
let normalized: NormalizedMath = { text: '', parts: [] };
/** The full text last sent to or received from the extension. */
let lastText = '';
/** Set while the editor is being made, with the text that arrived meanwhile. */
let creating = false;
let waiting: string | undefined;

const frontMatterBox = document.getElementById('front-matter') as HTMLDetailsElement;
const frontMatterInput = document.getElementById('front-matter-text') as HTMLTextAreaElement;
const frontMatterFields = [...document.querySelectorAll<HTMLInputElement>('.front-matter-fields input[data-key]')];
const addFrontMatter = document.getElementById('add-front-matter') as HTMLButtonElement;
const notice = document.getElementById('notice') as HTMLElement;

async function create(text: string): Promise<void> {
  const body = prepare(text);
  editor = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, document.getElementById('editor'));
      ctx.set(defaultValueCtx, body);
      // Blocks that are not edited are written back exactly as they were in the file.
      ctx.set(preserveSourceCtx, true);
      ctx.update(remarkStringifyOptionsCtx, (options) => ({ ...options, bullet: '-' as const, rule: '-' as const, fences: true, emphasis: '*' as const, strong: '*' as const }));
      const events = ctx.get(listenerCtx);
      events.markdownUpdated((_ctx, markdown, _previous, info) => {
        if (info?.origins?.includes(HOST)) {
          return;
        }
        send(fullText(markdown));
      });
      events.selectionUpdated(() => showFormat());
      events.updated(() => showFormat());
    })
    .use(commonmark)
    .use(gfm)
    .use(taskCheckboxPlugin)
    .use(math)
    .use(codeBlockView)
    .use(alerts)
    .use(tableTools)
    .use(slashMenu)
    .use(selectionToolbar)
    .use(imageDrop)
    .use(imageResize)
    .use(links)
    .use(footnotes)
    .use(tocOutline)
    .use(highlight)
    .use(find)
    .use(listener)
    .use(clipboard)
    .create();
}

/** Takes the front matter out (it is edited as text) and returns the body for the editor. */
function prepare(text: string): string {
  const split = splitFrontMatter(text);
  frontMatter = split.frontMatter;
  frontMatterBox.hidden = !frontMatter;
  addFrontMatter.hidden = !!frontMatter;
  frontMatterInput.value = frontMatter.replace(/^﻿?---[ \t]*\r?\n/, '').replace(/\r?\n(?:---|\.\.\.)[ \t]*\r?\n?$/, '');
  showFrontMatterFields();
  originalBody = split.body;
  normalized = normalizeMathDelimiters(split.body);
  notice.hidden = normalized.parts.length === 0;
  return normalized.text;
}

function send(text: string): void {
  if (text !== lastText) {
    lastText = text;
    post({ type: 'edit', text });
  }
}

function update(text: string): void {
  if (!editor || text === lastText) {
    return;
  }
  lastText = text;
  const body = prepare(text);
  editor.action(setMarkdown(body, { origin: HOST, addToHistory: false }));
}

/** The file's text for the editor's Markdown: front matter, body and Marco's markers. */
function fullText(markdown: string): string {
  return joinFrontMatter(frontMatter, restoreMarkers(originalBody, restoreUnedited(originalBody, normalized, restoreDollars(normalized.text, markdown))));
}

function currentText(): string {
  return editor ? fullText(editor.action(getMarkdown())) : lastText;
}

/** Puts the text box's content back between the --- fences and sends the document. */
function frontMatterChanged(): void {
  const lines = frontMatterInput.value.replace(/\s+$/, '');
  frontMatter = lines ? `---\n${lines}\n---\n` : '';
  send(currentText());
}

frontMatterInput.addEventListener('input', () => {
  frontMatterChanged();
  showFrontMatterFields();
});

// Title and author fields edit the matching top-level lines of the front matter.
function showFrontMatterFields(): void {
  for (const field of frontMatterFields) {
    if (field !== document.activeElement) {
      field.value = readYamlValue(frontMatterInput.value, field.dataset.key ?? '');
    }
  }
}

for (const field of frontMatterFields) {
  field.addEventListener('input', () => {
    frontMatterInput.value = writeYamlValue(frontMatterInput.value, field.dataset.key ?? '', field.value);
    frontMatterChanged();
  });
}

addFrontMatter.addEventListener('click', () => {
  frontMatterInput.value = '';
  frontMatterBox.hidden = false;
  frontMatterBox.open = true;
  addFrontMatter.hidden = true;
  frontMatterFields[0]?.focus();
});

// Toolbar.
const actions: Record<string, () => void> = {
  paragraph: () => run(turnIntoTextCommand.key),
  h1: () => run(wrapInHeadingCommand.key, 1),
  h2: () => run(wrapInHeadingCommand.key, 2),
  h3: () => run(wrapInHeadingCommand.key, 3),
  bold: () => run(toggleStrongCommand.key),
  italic: () => run(toggleEmphasisCommand.key),
  strike: () => run(toggleStrikethroughCommand.key),
  code: () => run(toggleInlineCodeCommand.key),
  bullet: () => run(toggleBulletListCommand.key),
  ordered: () => run(toggleOrderedListCommand.key),
  task: () => run(toggleTaskListCommand.key),
  quote: () => run(toggleBlockquoteCommand.key),
  codeBlock: () => run(createCodeBlockCommand.key),
  table: () => run(insertTableCommand.key, { row: 3, col: 3 }),
  rule: () => run(insertHrCommand.key),
  link: () => editor?.action((ctx) => editLink(ctx.get(editorViewCtx))),
  formula: () => editor?.action((ctx) => insertInlineMath(ctx.get(editorViewCtx))),
  footnote: () => editor?.action((ctx) => insertFootnote(ctx.get(editorViewCtx))),
  image: () => post({ type: 'requestImage' }),
};

function run<T>(key: CmdKey<T>, payload?: T): void {
  editor?.action(callCommand(key, payload));
  focusEditor();
}

/** Marks the toolbar buttons that match the text at the cursor. */
function showFormat(): void {
  editor?.action((ctx) => {
    const format = getGfmFormat(ctx);
    const active: Record<string, boolean> = {
      paragraph: format.block === 'paragraph',
      h1: format.headingLevel === 1,
      h2: format.headingLevel === 2,
      h3: format.headingLevel === 3,
      bold: format.strong,
      italic: format.emphasis,
      strike: format.strikethrough,
      code: format.inlineCode,
      bullet: format.list === 'bullet',
      ordered: format.list === 'ordered',
      task: format.list === 'task',
      quote: format.blockquote,
      codeBlock: format.block === 'code_block',
      link: !!format.link,
    };
    document.querySelectorAll<HTMLButtonElement>('#toolbar button[data-action]').forEach((button) => {
      button.classList.toggle('active', active[button.dataset.action ?? ''] === true);
    });
  });
}

function focusEditor(): void {
  editor?.action((ctx) => ctx.get(editorViewCtx).focus());
}

document.getElementById('toolbar')?.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-action], button[data-host]');
  if (!button) {
    return;
  }
  if (button.dataset.action) {
    actions[button.dataset.action]?.();
  } else {
    post({ type: 'command', name: button.dataset.host, format: button.dataset.format });
  }
});

// Keep the toolbar from taking focus away from the text.
document.getElementById('toolbar')?.addEventListener('mousedown', (event) => {
  if ((event.target as HTMLElement).closest('button')) {
    event.preventDefault();
  }
});

// Ctrl/Cmd+click follows a link; a plain click only places the cursor.
document.getElementById('editor')?.addEventListener('click', (event) => {
  const link = (event.target as HTMLElement).closest('a');
  if (link && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    post({ type: 'openLink', href: link.getAttribute('href') ?? '' });
  }
});

// The list of keyboard shortcuts, opened with the "?" button.
const shortcutsButton = document.getElementById('shortcuts-button') as HTMLButtonElement;
const shortcutsBox = document.getElementById('shortcuts') as HTMLElement;
const showShortcuts = (open: boolean) => {
  shortcutsBox.hidden = !open;
  shortcutsButton.setAttribute('aria-expanded', String(open));
  shortcutsButton.classList.toggle('active', open);
};
shortcutsButton.addEventListener('click', () => showShortcuts(shortcutsBox.hidden === true));
document.addEventListener('keydown', (event) => event.key === 'Escape' && showShortcuts(false));
document.addEventListener('mousedown', (event) => {
  if (!shortcutsBox.hidden && !shortcutsBox.contains(event.target as Node) && event.target !== shortcutsButton) {
    showShortcuts(false);
  }
});

window.addEventListener('message', (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  switch (message.type) {
    case 'update':
      if (editor) {
        update(message.text);
      } else if (creating) {
        // The editor is still being made; the newest text is applied when it is ready.
        waiting = message.text;
      } else {
        lastText = message.text;
        creating = true;
        void create(message.text).finally(() => {
          creating = false;
          if (waiting !== undefined) {
            const text = waiting;
            waiting = undefined;
            update(text);
          }
        });
      }
      break;
    case 'style':
      (document.getElementById('doc-css') as HTMLStyleElement).textContent = message.css;
      document.body.dataset.zoomMode = message.zoomMode;
      setFeatures(message.features);
      break;
    case 'math':
      receiveMath(message.items);
      break;
    case 'answer':
      receiveAnswer(message.id, message.value);
      break;
    case 'image':
      run(insertImageCommand.key, { src: message.src, alt: message.alt });
      break;
  }
});

setupZoom();
post({ type: 'ready' });
