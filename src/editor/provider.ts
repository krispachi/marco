import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings } from '../config';
import { openLink, VISUAL_EDITOR_VIEW_TYPE } from '../documents';
import { encodeUrlPath, linkToFile } from '../export/paths';
import { documentCss, escapeHtml } from '../html/document';
import { languageFromInfo, prepareHighlighter } from '../markdown/highlighter';
import { katexOptions, loadKatex } from '../markdown/katex';
import type { Assets } from '../render/assets';
import { loadStylesheets, prepareDocument } from '../render/prepare';
import type { ExportFormat } from '../types';
import { minimalChange, splitFrontMatter } from './source';
import { WEBVIEW_TEXTS } from './texts';

type WebviewMessage =
  | { type: 'ready' }
  | { type: 'edit'; text: string }
  | { type: 'openLink'; href: string }
  | { type: 'requestImage' }
  | { type: 'command'; name: 'undo' | 'redo' | 'source' | 'preview' | 'export'; format?: ExportFormat }
  | { type: 'renderMath'; items: Array<{ tex: string; display: boolean }> }
  | { type: 'saveImage'; id: number; name: string; mime: string; data: string }
  | { type: 'linkFiles'; id: number; uris: string[] }
  | { type: 'highlight'; id: number; language: string; code: string };

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'];

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
};

// Offered in the language field of code blocks.
const CODE_LANGUAGES = [
  'bash', 'c', 'cpp', 'csharp', 'css', 'diff', 'go', 'html', 'java', 'javascript', 'json', 'kotlin', 'latex', 'markdown',
  'math', 'mermaid', 'php', 'powershell', 'python', 'ruby', 'rust', 'shell', 'sql', 'swift', 'text', 'typescript', 'xml', 'yaml',
];

/**
 * A visual (WYSIWYG) editor for Markdown files, opened with "Open With..." or the
 * Marco command. It edits the same document as the text editor: VS Code keeps
 * saving, undo and dirty state, and the two views stay in sync.
 */
export class VisualEditorProvider implements vscode.CustomTextEditorProvider {
  static register(context: vscode.ExtensionContext, assets: Assets): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(VISUAL_EDITOR_VIEW_TYPE, new VisualEditorProvider(context.extensionUri, assets), {
      // Undo history and unsaved edits live in the document, so the webview can be rebuilt freely.
      // The find widget (Ctrl+F) searches the page like in a browser.
      webviewOptions: { retainContextWhenHidden: false, enableFindWidget: false },
      supportsMultipleEditorsPerDocument: true,
    });
  }

  private constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly assets: Assets,
  ) {}

  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    new VisualEditorSession(document, panel, this.extensionUri, this.assets);
  }
}

class VisualEditorSession {
  private readonly disposables: vscode.Disposable[] = [];
  /** Text from the webview that still has to be written to the document. */
  private pending: string | undefined;
  private writing = false;
  /** The webview's newest text (with \n line ends), to see whether the document still matches it. */
  private webviewText: string | undefined;
  /** Front matter at the last style update; macros and math settings can come from it. */
  private styledFrontMatter: string | undefined;
  /** Set when the editor tab is closed; work still running then must not touch the webview. */
  private disposed = false;

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly assets: Assets,
  ) {
    panel.webview.options = { enableScripts: true, localResourceRoots: this.resourceRoots() };
    panel.webview.html = this.shellHtml();

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: WebviewMessage) =>
        this.onMessage(message).catch((error) => {
          if (!this.disposed) {
            vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
          }
        }),
      ),
      vscode.workspace.onDidChangeTextDocument((event) => {
        // Changes made from this webview are already shown there.
        if (event.document !== document || event.contentChanges.length === 0) {
          return;
        }
        if (!this.writing) {
          this.postText();
        }
        if (splitFrontMatter(document.getText()).frontMatter !== this.styledFrontMatter) {
          this.sendStyle().catch(() => undefined);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (this.disposed) {
          return;
        }
        if (event.affectsConfiguration('marco.browser', document.uri)) {
          panel.webview.html = this.shellHtml();
        } else if (
          event.affectsConfiguration('marco.style', document.uri) ||
          event.affectsConfiguration('marco.markdown', document.uri) ||
          event.affectsConfiguration('marco.editor.zoomMode', document.uri)
        ) {
          this.sendStyle().catch(() => undefined);
        }
      }),
      panel.onDidDispose(() => {
        this.disposed = true;
        this.disposables.forEach((disposable) => disposable.dispose());
      }),
    );
  }

  /** Sends a message to the webview, unless the tab was closed in the meantime. */
  private post(message: Record<string, unknown>): void {
    if (!this.disposed) {
      this.panel.webview.postMessage(message).then(undefined, () => undefined);
    }
  }

  private async onMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        await this.sendStyle();
        this.postText();
        break;
      case 'edit':
        await this.write(message.text);
        break;
      case 'openLink':
        await openLink(this.document.uri, message.href);
        break;
      case 'requestImage':
        await this.askImage();
        break;
      case 'command':
        await this.runCommand(message.name, message.format);
        break;
      case 'renderMath':
        await this.renderMath(message.items);
        break;
      case 'saveImage':
        await this.answer(message.id, () => this.saveImage(message.name, message.mime, message.data));
        break;
      case 'linkFiles':
        await this.answer(message.id, async () => this.linkFiles(message.uris));
        break;
      case 'highlight':
        await this.answer(message.id, () => this.highlight(message.language, message.code));
        break;
    }
  }

  private async answer(id: number, compute: () => Promise<unknown>): Promise<void> {
    let value: unknown;
    try {
      value = await compute();
    } catch (error) {
      vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
    this.post({ type: 'answer', id, value });
  }

  /** Draws formulas with KaTeX, with the document's macros, for the editor to show. */
  private async renderMath(items: Array<{ tex: string; display: boolean }>): Promise<void> {
    const settings = readSettings(this.document.uri);
    const { markdown } = prepareDocument(this.document.getText(), this.document.uri, settings).options;
    const katex = await loadKatex();
    const results = items.map(({ tex, display }) => ({
      tex,
      display,
      html: katex.renderToString(tex, katexOptions(display, { ...markdown.mathMacros }, 'html')),
    }));
    this.post({ type: 'math', items: results });
  }

  /** Colors a code block with the document's code theme, as in the exports. */
  private async highlight(language: string, code: string) {
    const settings = readSettings(this.document.uri);
    const { style } = prepareDocument(this.document.getText(), this.document.uri, settings).options;
    const name = languageFromInfo(language);
    const { highlighter } = await prepareHighlighter(style.codeTheme, name ? [name] : []);
    return highlighter.tokenize(code, name || 'text');
  }

  /** Saves a pasted or dropped image in the image folder and returns its relative path. */
  private async saveImage(name: string, mime: string, data: string) {
    if (this.document.uri.scheme === 'untitled') {
      throw new Error(vscode.l10n.t('Save the document first, so the image can be stored next to it.'));
    }
    const setting = vscode.workspace.getConfiguration('marco', this.document.uri).get<string>('editor.imageFolder', 'images');
    const documentFolder = vscode.Uri.joinPath(this.document.uri, '..');
    const folder = setting.trim() ? vscode.Uri.joinPath(documentFolder, ...setting.trim().split(/[\\/]+/).filter(Boolean)) : documentFolder;
    await vscode.workspace.fs.createDirectory(folder);

    const parsed = path.parse(name || '');
    const extension = MIME_EXTENSIONS[mime] ?? (parsed.ext.slice(1).toLowerCase() || 'png');
    // Pasted screenshots are all called "image.png"; give them a date instead.
    let base = parsed.name && parsed.name.toLowerCase() !== 'image' ? parsed.name : `image-${timestamp()}`;
    base = base.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^-+|-+$/g, '') || `image-${timestamp()}`;
    let file = vscode.Uri.joinPath(folder, `${base}.${extension}`);
    for (let counter = 1; await exists(file); counter++) {
      file = vscode.Uri.joinPath(folder, `${base}-${counter}.${extension}`);
    }
    await vscode.workspace.fs.writeFile(file, Buffer.from(data, 'base64'));
    return { src: this.relativeSrc(file), alt: base, image: true };
  }

  /** Files dropped from the explorer: images are shown, other files linked. */
  private linkFiles(uris: string[]) {
    return uris.map((text) => {
      const uri = vscode.Uri.parse(text);
      const extension = path.extname(uri.path).slice(1).toLowerCase();
      const image = IMAGE_EXTENSIONS.includes(extension);
      return { src: this.relativeSrc(uri), alt: image ? path.posix.parse(uri.path).name : path.posix.basename(uri.path), image };
    });
  }

  /** A path from the document's folder to the file, written for Markdown. */
  private relativeSrc(file: vscode.Uri): string {
    if (file.scheme !== this.document.uri.scheme || file.authority !== this.document.uri.authority) {
      return file.toString();
    }
    if (file.scheme === 'file') {
      // Handles another drive on Windows, where only a file: URL can point to the file.
      return linkToFile(path.dirname(this.document.uri.fsPath), file.fsPath);
    }
    return encodeUrlPath(path.posix.relative(path.posix.dirname(this.document.uri.path), file.path));
  }

  private postText(): void {
    this.post({ type: 'update', text: this.document.getText().replace(/\r\n/g, '\n') });
  }

  /**
   * Writes the webview's text into the document. Edits are applied one at a time;
   * while one is being applied, only the newest text is kept for the next round.
   */
  private async write(text: string): Promise<void> {
    this.webviewText = text;
    this.pending = this.document.eol === vscode.EndOfLine.CRLF ? text.replace(/\r?\n/g, '\r\n') : text;
    if (this.writing) {
      return;
    }
    this.writing = true;
    try {
      while (this.pending !== undefined) {
        const target = this.pending;
        this.pending = undefined;
        const change = minimalChange(this.document.getText(), target);
        if (!change) {
          continue;
        }
        const edit = new vscode.WorkspaceEdit();
        edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(change.start), this.document.positionAt(change.end)), change.text);
        await vscode.workspace.applyEdit(edit);
      }
    } finally {
      this.writing = false;
    }
    // Changes made elsewhere while writing were not sent to the webview, and an edit
    // can be refused (a read-only file). Then the webview gets the document's text.
    if (this.document.getText().replace(/\r\n/g, '\n') !== this.webviewText) {
      this.postText();
    }
  }

  private async askImage(): Promise<void> {
    const folder = vscode.Uri.joinPath(this.document.uri, '..');
    const picked = await vscode.window.showOpenDialog({
      title: vscode.l10n.t('Insert image'),
      defaultUri: folder,
      canSelectMany: false,
      filters: { [vscode.l10n.t('Images')]: IMAGE_EXTENSIONS },
    });
    if (!picked?.[0]) {
      return;
    }
    this.post({ type: 'image', src: this.relativeSrc(picked[0]), alt: path.parse(picked[0].fsPath).name });
  }

  private async runCommand(name: string, format?: ExportFormat): Promise<void> {
    const uri = this.document.uri;
    switch (name) {
      case 'undo':
      case 'redo':
        await vscode.commands.executeCommand(name);
        break;
      case 'source':
        await vscode.commands.executeCommand('vscode.openWith', uri, 'default');
        break;
      case 'preview':
        await vscode.commands.executeCommand('marco.openPreview', uri);
        break;
      case 'export':
        await vscode.commands.executeCommand(format === 'docx' ? 'marco.exportDocx' : format === 'html' ? 'marco.exportHtml' : 'marco.exportPdf', uri);
        break;
    }
  }

  /** The document's own styles (theme, fonts, custom CSS), so the editor looks like the result. */
  private async sendStyle(): Promise<void> {
    const settings = readSettings(this.document.uri);
    const doc = prepareDocument(this.document.getText(), this.document.uri, settings);
    const warnings: string[] = [];
    const stylesheets = await loadStylesheets(this.assets, doc.options.style, doc.sourceDir, doc.workspaceFolder, warnings);
    this.styledFrontMatter = splitFrontMatter(this.document.getText()).frontMatter;
    const { markdown } = doc.options;
    this.post({
      type: 'style',
      css: documentCss(stylesheets, doc.options.style).join('\n'),
      zoomMode: vscode.workspace.getConfiguration('marco', this.document.uri).get<string>('editor.zoomMode', 'fitWindow') === 'page' ? 'page' : 'fitWindow',
      features: {
        math: markdown.math,
        mermaid: markdown.mermaid,
        mermaidTheme: markdown.mermaidTheme,
        codeTheme: doc.options.style.codeTheme,
        tocMinLevel: markdown.tocMinLevel,
        tocMaxLevel: markdown.tocMaxLevel,
        mathMacros: JSON.stringify(markdown.mathMacros ?? {}),
      },
    });
  }

  private resourceRoots(): vscode.Uri[] {
    const folder = vscode.Uri.joinPath(this.document.uri, '..');
    return [
      vscode.Uri.joinPath(this.extensionUri, 'media'),
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'assets'),
      folder,
      vscode.Uri.joinPath(folder, '..'),
      ...(vscode.workspace.workspaceFolders ?? []).map((workspaceFolder) => workspaceFolder.uri),
    ];
  }

  private shellHtml(): string {
    const webview = this.panel.webview;
    const nonce = createNonce();
    const asset = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...parts)).toString();
    const base = `${webview.asWebviewUri(vscode.Uri.joinPath(this.document.uri, '..')).toString()}/`;
    const blockRemote = readSettings(this.document.uri).browser.blockRemoteResources;
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data: blob:${blockRemote ? '' : ' https:'}`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');
    const t = vscode.l10n.t;
    const strings = Object.fromEntries(WEBVIEW_TEXTS.map((text) => [text, t(text)]));
    // Shortcut names as people see them on this system.
    const mac = process.platform === 'darwin';
    const keys = (shortcut: string) =>
      shortcut
        .replace(/Mod/g, mac ? 'Cmd' : 'Ctrl')
        .replace(/Alt/g, mac ? 'Option' : 'Alt')
        .replace(/-/g, '+')
        .replace('Minus', '-');
    const button = (action: string, label: string, title: string, shortcut = '') => {
      const full = shortcut ? `${title} (${keys(shortcut)})` : title;
      return `<button type="button" data-action="${action}" title="${escapeHtml(full)}" aria-label="${escapeHtml(title)}">${label}</button>`;
    };
    const shortcuts: Array<[string, string]> = [
      [t('Bold'), 'Mod-B'],
      [t('Italic'), 'Mod-I'],
      [t('Inline code'), 'Mod-E'],
      [t('Strikethrough'), 'Mod-Alt-X'],
      [t('Link'), 'Mod-K'],
      [t('Normal text'), 'Mod-Alt-0'],
      [t('Heading 1 to 6'), 'Mod-Alt-1 ... 6'],
      [t('Quote'), 'Mod-Shift-B'],
      [t('Code block'), 'Mod-Alt-C'],
      [t('Bulleted list'), 'Mod-Alt-8'],
      [t('Numbered list'), 'Mod-Alt-7'],
      [t('Indent or outdent a list item'), 'Tab / Shift-Tab'],
      [t('Line break in a paragraph'), 'Shift-Enter'],
      [t('Insert a block'), '/'],
      [t('Find'), 'Mod-F'],
      [t('Find and replace'), 'Mod-H'],
      [t('Zoom in'), 'Mod-='],
      [t('Zoom out'), 'Mod-Minus'],
      [t('Reset zoom'), 'Mod-0'],
      [t('Undo / Redo'), mac ? 'Mod-Z / Mod-Shift-Z' : 'Mod-Z / Mod-Y'],
    ];
    const shortcutList = shortcuts.map(([name, shortcut]) => `<tr><td>${escapeHtml(name)}</td><td><kbd>${escapeHtml(keys(shortcut))}</kbd></td></tr>`).join('');
    const hostButton = (name: string, label: string, title: string, format = '') =>
      `<button type="button" data-host="${name}"${format ? ` data-format="${format}"` : ''} title="${escapeHtml(title)}">${escapeHtml(label)}</button>`;

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base href="${escapeHtml(base)}">
<style id="doc-css"></style>
<link rel="stylesheet" href="${asset('dist', 'assets', 'katex', 'katex.min.css')}">
<link rel="stylesheet" href="${asset('dist', 'webview', 'editor.css')}">
<link rel="stylesheet" href="${asset('media', 'editor', 'editor.css')}">
</head>
<body class="marco-editor" data-mermaid-src="${asset('dist', 'assets', 'mermaid.min.js')}" data-strings="${escapeHtml(JSON.stringify(strings))}">
<header id="toolbar" role="toolbar">
  <div class="group">
    ${hostButton('undo', '↶', t('Undo'))}
    ${hostButton('redo', '↷', t('Redo'))}
  </div>
  <div class="group">
    ${button('paragraph', '¶', t('Normal text'), 'Mod-Alt-0')}
    ${button('h1', 'H1', t('Heading 1'), 'Mod-Alt-1')}
    ${button('h2', 'H2', t('Heading 2'), 'Mod-Alt-2')}
    ${button('h3', 'H3', t('Heading 3'), 'Mod-Alt-3')}
  </div>
  <div class="group">
    ${button('bold', '<b>B</b>', t('Bold'), 'Mod-B')}
    ${button('italic', '<i>I</i>', t('Italic'), 'Mod-I')}
    ${button('strike', '<s>S</s>', t('Strikethrough'), 'Mod-Alt-X')}
    ${button('code', '&lt;/&gt;', t('Inline code'), 'Mod-E')}
    ${button('link', escapeHtml(t('Link')), t('Link'), 'Mod-K')}
    ${button('formula', '∑', t('Insert formula'))}
    ${button('footnote', 'x¹', t('Insert footnote'))}
  </div>
  <div class="group">
    ${button('bullet', '• ' + escapeHtml(t('List')), t('Bulleted list'), 'Mod-Alt-8')}
    ${button('ordered', '1. ' + escapeHtml(t('List')), t('Numbered list'), 'Mod-Alt-7')}
    ${button('task', '☐ ' + escapeHtml(t('Tasks')), t('Task list'))}
    ${button('quote', '❝', t('Quote'), 'Mod-Shift-B')}
  </div>
  <div class="group">
    ${button('codeBlock', '{ }', t('Code block'), 'Mod-Alt-C')}
    ${button('table', escapeHtml(t('Table')), t('Insert table'))}
    ${button('image', escapeHtml(t('Image')), t('Insert image'))}
    ${button('rule', '―', t('Horizontal line'))}
  </div>
  <span class="spacer"></span>
  <div class="group">
    ${hostButton('source', t('Source'), t('Open the Markdown source'))}
    ${hostButton('preview', t('Preview'), t('Open the preview'))}
    ${hostButton('export', 'PDF', t('Export to PDF'), 'pdf')}
    ${hostButton('export', 'Word', t('Export to Word (DOCX)'), 'docx')}
    ${hostButton('export', 'HTML', t('Export to HTML'), 'html')}
  </div>
  <div class="group zoom-group">
    <button type="button" id="zoom-out" title="${escapeHtml(t('Zoom out (Ctrl+-, Ctrl+scroll)'))}" aria-label="${escapeHtml(t('Zoom out'))}">−</button>
    <select id="zoom" title="${escapeHtml(t('Zoom'))}">${[0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3].map((value) => `<option value="${value}">${value * 100}%</option>`).join('')}</select>
    <button type="button" id="zoom-in" title="${escapeHtml(t('Zoom in (Ctrl+=, Ctrl+scroll)'))}" aria-label="${escapeHtml(t('Zoom in'))}">+</button>
  </div>
  <div class="group">
    <button type="button" id="find-button" title="${escapeHtml(`${t('Find and replace')} (${keys('Mod-F')})`)}" aria-label="${escapeHtml(t('Find and replace'))}">${escapeHtml(t('Find'))}</button>
    <button type="button" id="shortcuts-button" title="${escapeHtml(t('Keyboard shortcuts'))}" aria-label="${escapeHtml(t('Keyboard shortcuts'))}" aria-expanded="false">?</button>
  </div>
</header>
<div id="shortcuts" class="shortcuts" hidden>
  <table>${shortcutList}</table>
</div>
<div id="notice" class="notice" hidden>${escapeHtml(t('This document writes math as \\( \\) or \\[ \\]. Paragraphs you edit here will use $ $ and $$ $$ instead, which means the same.'))}</div>
<main id="scroller">
  <div class="page">
    <button type="button" id="add-front-matter" class="add-front-matter" hidden>${escapeHtml(t('+ Add front matter (title, author, settings)'))}</button>
    <details id="front-matter" hidden>
      <summary>${escapeHtml(t('Front matter'))}</summary>
      <div class="front-matter-fields">
        <label>${escapeHtml(t('Title'))} <input type="text" id="front-matter-title" data-key="title" spellcheck="false"></label>
        <label>${escapeHtml(t('Author'))} <input type="text" id="front-matter-author" data-key="author" spellcheck="false"></label>
      </div>
      <textarea id="front-matter-text" spellcheck="false" rows="6"></textarea>
    </details>
    <div id="editor" class="markdown-body"></div>
  </div>
</main>
<datalist id="marco-languages">${CODE_LANGUAGES.map((language) => `<option value="${language}"></option>`).join('')}</datalist>
<div id="hint" class="hint">${escapeHtml(t('Type / for more blocks. Select text for formatting.'))}</div>
<script nonce="${nonce}" src="${asset('dist', 'webview', 'editor.js')}"></script>
</body>
</html>`;
  }
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}

function timestamp(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function createNonce(): string {
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i++) {
    nonce += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return nonce;
}
