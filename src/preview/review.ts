import * as path from 'node:path';
import * as vscode from 'vscode';
import { getConfiguration } from '../config';
import { openLink } from '../documents';
import type { Exporter } from '../export/exporter';
import type { Assets } from '../render/assets';
import type { DraftOverrides } from '../render/prepare';
import { buildUpdate, changeFontDraft, openExtensionSettings, readDocumentText, resourceRoots, saveDraftSettings, shellHtml, TOOLBAR_KEYS } from './panel';

type WebviewMessage =
  | { type: 'ready' }
  | { type: 'text'; text: string }
  | { type: 'resetText' }
  | { type: 'draft'; key: string; value: unknown }
  | { type: 'discard' }
  | { type: 'save'; target: 'user' | 'workspace' }
  | { type: 'exportReview' }
  | { type: 'close' }
  | { type: 'always'; value: boolean }
  | { type: 'openSettings' }
  | { type: 'openLink'; href: string }
  | { type: 'addFont' }
  | { type: 'removeFont'; entries: string[] };

/** Whether PDF exports started by hand open the review panel first. */
export function reviewBeforePdf(uri: vscode.Uri | undefined): boolean {
  return getConfiguration(uri).get<boolean>('pdf.reviewBeforeExport') === true;
}

/**
 * The review panel shown before a PDF export: the preview with its settings, next to
 * a copy of the Markdown text. Changes to the text and the settings are used for that
 * export only; the file and the settings stay as they are unless saved on purpose.
 */
export class ReviewManager implements vscode.Disposable {
  static readonly viewType = 'marco.review';

  private panel: vscode.WebviewPanel | undefined;
  private documentUri: vscode.Uri | undefined;
  private text = '';
  private original = '';
  private draft: DraftOverrides = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private renderVersion = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly assets: Assets,
    private readonly exporter: Exporter,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (this.panel && event.affectsConfiguration('marco')) {
          this.scheduleRender(0);
        }
      }),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.panel?.dispose();
    this.disposables.forEach((disposable) => disposable.dispose());
  }

  /** Opens the panel for a document, starting from its current text and the given draft settings. */
  async open(uri: vscode.Uri, draft: DraftOverrides = {}): Promise<void> {
    const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
    if (uri.scheme !== 'file' || open?.isUntitled) {
      vscode.window.showWarningMessage(vscode.l10n.t('Save the file to disk before exporting it.'));
      return;
    }
    this.documentUri = uri;
    this.original = await readDocumentText(uri);
    this.text = this.original;
    this.draft = { ...draft };
    const title = vscode.l10n.t('Review PDF: {0}', path.basename(uri.fsPath));

    if (this.panel) {
      this.panel.title = title;
      this.panel.webview.options = { ...this.panel.webview.options, localResourceRoots: resourceRoots(this.extensionUri, uri) };
      this.panel.reveal();
      this.sendSource();
      this.scheduleRender(0);
      return;
    }

    this.panel = vscode.window.createWebviewPanel(ReviewManager.viewType, title, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: false,
      localResourceRoots: resourceRoots(this.extensionUri, uri),
    });
    this.panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.png');
    this.panel.webview.html = shellHtml(this.panel.webview, this.extensionUri, uri, 'review');
    this.panel.webview.onDidReceiveMessage((message: WebviewMessage) =>
      this.onMessage(message).catch((error) => vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error))),
    );
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      clearTimeout(this.timer);
    });
  }

  private post(message: unknown): void {
    this.panel?.webview.postMessage(message).then(undefined, () => undefined);
  }

  private sendSource(): void {
    this.post({ type: 'source', text: this.text });
  }

  private scheduleRender(delay: number): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.render(), delay);
  }

  private async render(): Promise<void> {
    const panel = this.panel;
    const uri = this.documentUri;
    if (!panel || !uri) {
      return;
    }
    const version = ++this.renderVersion;
    try {
      const update = await buildUpdate(panel.webview, this.assets, uri, this.text, this.draft);
      if (version === this.renderVersion && panel === this.panel) {
        this.post({ ...update, line: -1, review: { always: reviewBeforePdf(uri) } });
      }
    } catch (error) {
      if (version === this.renderVersion && panel === this.panel) {
        this.post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  private async onMessage(message: WebviewMessage): Promise<void> {
    const uri = this.documentUri;
    switch (message.type) {
      case 'ready':
        this.sendSource();
        this.scheduleRender(0);
        break;
      case 'text':
        if (message.text !== this.text) {
          this.text = message.text;
          this.scheduleRender(150);
        }
        break;
      case 'resetText':
        this.text = this.original;
        this.sendSource();
        this.scheduleRender(0);
        break;
      case 'draft':
        if ((TOOLBAR_KEYS as readonly string[]).includes(message.key)) {
          this.draft[message.key] = message.value;
          this.scheduleRender(0);
        }
        break;
      case 'discard':
        this.draft = {};
        this.scheduleRender(0);
        break;
      case 'save':
        if (await saveDraftSettings(uri, this.draft, message.target)) {
          this.draft = {};
          this.scheduleRender(0);
        }
        break;
      case 'exportReview':
        if (uri) {
          await this.exporter.run(uri, ['pdf'], 'command', this.draft, this.text);
        }
        break;
      case 'close':
        this.panel?.dispose();
        break;
      case 'always':
        await getConfiguration(uri).update('pdf.reviewBeforeExport', message.value, vscode.ConfigurationTarget.Global);
        break;
      case 'openSettings':
        await openExtensionSettings(this.extensionUri);
        break;
      case 'addFont':
      case 'removeFont':
        if (await changeFontDraft(uri, this.draft, message)) {
          this.scheduleRender(0);
        }
        break;
      case 'openLink':
        await openLink(uri, message.href);
        break;
    }
  }
}
