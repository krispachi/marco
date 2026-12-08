import * as path from 'node:path';
import * as vscode from 'vscode';
import { readSettings } from '../config';
import { openLink, VISUAL_EDITOR_VIEW_TYPE } from '../documents';
import { documentCss, escapeHtml } from '../html/document';
import type { Assets } from '../render/assets';
import { loadStylesheets, prepareDocument } from '../render/prepare';
import type { ExportFormat } from '../types';
import { minimalChange } from './source';

type WebviewMessage =
  | { type: 'ready' }
  | { type: 'edit'; text: string }
  | { type: 'openLink'; href: string }
  | { type: 'requestLink' }
  | { type: 'requestImage' }
  | { type: 'command'; name: 'undo' | 'redo' | 'source' | 'preview' | 'export'; format?: ExportFormat };

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'];

/**
 * A visual (WYSIWYG) editor for Markdown files, opened with "Open With..." or the
 * Marco command. It edits the same document as the text editor: VS Code keeps
 * saving, undo and dirty state, and the two views stay in sync.
 */
export class VisualEditorProvider implements vscode.CustomTextEditorProvider {
  static register(context: vscode.ExtensionContext, assets: Assets): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(VISUAL_EDITOR_VIEW_TYPE, new VisualEditorProvider(context.extensionUri, assets), {
      // Undo history and unsaved edits live in the document, so the webview can be rebuilt freely.
      webviewOptions: { retainContextWhenHidden: false },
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

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly panel: vscode.WebviewPanel,
    private readonly extensionUri: vscode.Uri,
    private readonly assets: Assets,
  ) {
    panel.webview.options = { enableScripts: true, localResourceRoots: this.resourceRoots() };
    panel.webview.html = this.shellHtml();

    this.disposables.push(
      panel.webview.onDidReceiveMessage((message: WebviewMessage) => void this.onMessage(message)),
      vscode.workspace.onDidChangeTextDocument((event) => {
        // Changes made from this webview are already shown there.
        if (event.document === document && event.contentChanges.length > 0 && !this.writing) {
          this.postText();
        }
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('marco.style', document.uri) || event.affectsConfiguration('marco.browser', document.uri)) {
          panel.webview.html = this.shellHtml();
        }
      }),
      panel.onDidDispose(() => this.disposables.forEach((disposable) => disposable.dispose())),
    );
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
      case 'requestLink':
        await this.askLink();
        break;
      case 'requestImage':
        await this.askImage();
        break;
      case 'command':
        await this.runCommand(message.name, message.format);
        break;
    }
  }

  private postText(): void {
    void this.panel.webview.postMessage({ type: 'update', text: this.document.getText().replace(/\r\n/g, '\n') });
  }

  /**
   * Writes the webview's text into the document. Edits are applied one at a time;
   * while one is being applied, only the newest text is kept for the next round.
   */
  private async write(text: string): Promise<void> {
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
  }

  private async askLink(): Promise<void> {
    const href = await vscode.window.showInputBox({
      title: vscode.l10n.t('Insert link'),
      prompt: vscode.l10n.t('Web address, file path or #heading. Leave empty to remove the link.'),
      placeHolder: 'https://',
      ignoreFocusOut: true,
    });
    if (href !== undefined) {
      void this.panel.webview.postMessage({ type: 'link', href: href.trim() });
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
    const relative = path.relative(path.dirname(this.document.uri.fsPath), picked[0].fsPath).split(path.sep).join('/');
    const src = encodeURI(relative);
    void this.panel.webview.postMessage({ type: 'image', src, alt: path.parse(picked[0].fsPath).name });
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
    void this.panel.webview.postMessage({ type: 'style', css: documentCss(stylesheets, doc.options.style).join('\n') });
  }

  private resourceRoots(): vscode.Uri[] {
    const folder = vscode.Uri.joinPath(this.document.uri, '..');
    return [
      vscode.Uri.joinPath(this.extensionUri, 'media'),
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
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
    const button = (action: string, label: string, title: string) =>
      `<button type="button" data-action="${action}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${label}</button>`;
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
<link rel="stylesheet" href="${asset('dist', 'webview', 'editor.css')}">
<link rel="stylesheet" href="${asset('media', 'editor', 'editor.css')}">
</head>
<body class="marco-editor">
<header id="toolbar" role="toolbar">
  <div class="group">
    ${hostButton('undo', '↶', t('Undo'))}
    ${hostButton('redo', '↷', t('Redo'))}
  </div>
  <div class="group">
    ${button('paragraph', '¶', t('Normal text'))}
    ${button('h1', 'H1', t('Heading 1'))}
    ${button('h2', 'H2', t('Heading 2'))}
    ${button('h3', 'H3', t('Heading 3'))}
  </div>
  <div class="group">
    ${button('bold', '<b>B</b>', t('Bold'))}
    ${button('italic', '<i>I</i>', t('Italic'))}
    ${button('strike', '<s>S</s>', t('Strikethrough'))}
    ${button('code', '&lt;/&gt;', t('Inline code'))}
    ${button('link', escapeHtml(t('Link')), t('Link'))}
  </div>
  <div class="group">
    ${button('bullet', '• ' + escapeHtml(t('List')), t('Bulleted list'))}
    ${button('ordered', '1. ' + escapeHtml(t('List')), t('Numbered list'))}
    ${button('task', '☐ ' + escapeHtml(t('Tasks')), t('Task list'))}
    ${button('quote', '❝', t('Quote'))}
  </div>
  <div class="group">
    ${button('codeBlock', '{ }', t('Code block'))}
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
</header>
<div id="notice" class="notice" hidden>${escapeHtml(t('This document writes math as \\( \\) or \\[ \\]. Paragraphs you edit here will use $ $ and $$ $$ instead, which means the same.'))}</div>
<main id="scroller">
  <div class="page">
    <details id="front-matter" hidden>
      <summary>${escapeHtml(t('Front matter'))}</summary>
      <textarea id="front-matter-text" spellcheck="false" rows="6"></textarea>
    </details>
    <div id="editor" class="markdown-body"></div>
  </div>
</main>
<script nonce="${nonce}" src="${asset('dist', 'webview', 'editor.js')}"></script>
</body>
</html>`;
  }
}

function createNonce(): string {
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i++) {
    nonce += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return nonce;
}
