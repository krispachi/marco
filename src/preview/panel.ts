import * as path from 'node:path';
import * as vscode from 'vscode';
import { getConfiguration, readSettings } from '../config';
import { activeMarkdownUri, openLink } from '../documents';
import { docxTheme } from '../docx/theme';
import type { Exporter } from '../export/exporter';
import { documentCss, escapeHtml } from '../html/document';
import { listCodeThemes, type CodeThemeInfo } from '../markdown/highlighter';
import { renderMarkdown } from '../markdown/renderer';
import type { Assets } from '../render/assets';
import { loadStylesheets, prepareDocument, type DraftOverrides } from '../render/prepare';
import type { DocumentOptions, ExportFormat, PaperFormat } from '../types';

// Paper sizes as CSS lengths, portrait.
const PAPER: Record<PaperFormat, [string, string]> = {
  A3: ['297mm', '420mm'],
  A4: ['210mm', '297mm'],
  A5: ['148mm', '210mm'],
  Letter: ['8.5in', '11in'],
  Legal: ['8.5in', '14in'],
  Tabloid: ['11in', '17in'],
};

/** Settings that the preview toolbar can change, keyed without the prefix. */
const TOOLBAR_KEYS = [
  'style.theme',
  'style.fontFamily',
  'style.fontSize',
  'style.lineHeight',
  'style.paragraphSpacing',
  'style.textColor',
  'style.headingColor',
  'style.linkColor',
  'style.codeTheme',
  'style.codeFontFamily',
  'style.codeFontSize',
  'pdf.format',
  'pdf.landscape',
  'pdf.margin',
  'pdf.displayHeaderFooter',
] as const;

type ToolbarKey = (typeof TOOLBAR_KEYS)[number];

type WebviewMessage =
  | { type: 'ready' }
  | { type: 'draft'; key: string; value: unknown }
  | { type: 'discard' }
  | { type: 'save'; target: 'user' | 'workspace' }
  | { type: 'export'; format: ExportFormat }
  | { type: 'openSettings' }
  | { type: 'openLink'; href: string }
  | { type: 'reveal'; line: number }
  | { type: 'scrolled'; line: number };

/**
 * A live preview that looks like the exported document: same themes, settings and
 * page size. Its toolbar changes the look without opening the settings; changes stay
 * a draft until saved, and exports started from the preview use the draft.
 *
 * Kept light on purpose: the webview is not kept alive while hidden, updates wait
 * until typing pauses, and diagram and math assets are only loaded when used.
 */
export class PreviewManager implements vscode.Disposable {
  static readonly viewType = 'marco.preview';

  private panel: vscode.WebviewPanel | undefined;
  private documentUri: vscode.Uri | undefined;
  private draft: DraftOverrides = {};
  private timer: ReturnType<typeof setTimeout> | undefined;
  private renderVersion = 0;
  private codeThemes: CodeThemeInfo[] | undefined;
  private lastScrollLine = -1;
  /** Editor scrolling caused by the preview is not sent back to it until then. */
  private ignoreEditorScrollUntil = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly assets: Assets,
    private readonly exporter: Exporter,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (this.panel && event.document.uri.toString() === this.documentUri?.toString()) {
          this.scheduleRender(300);
        }
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (this.panel && editor?.document.languageId === 'markdown' && editor.document.uri.toString() !== this.documentUri?.toString()) {
          this.setDocument(editor.document.uri);
        }
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!this.panel || !event.affectsConfiguration('marco')) {
          return;
        }
        if (event.affectsConfiguration('marco.browser.blockRemoteResources')) {
          this.panel.webview.html = this.shellHtml(this.panel.webview);
        } else {
          this.scheduleRender(0);
        }
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges((event) => {
        if (!this.panel?.visible || event.textEditor.document.uri.toString() !== this.documentUri?.toString()) {
          return;
        }
        const line = event.visibleRanges[0]?.start.line ?? 0;
        if (Date.now() < this.ignoreEditorScrollUntil) {
          this.lastScrollLine = line;
          return;
        }
        if (line !== this.lastScrollLine) {
          this.lastScrollLine = line;
          this.panel.webview.postMessage({ type: 'scroll', line }).then(undefined, () => undefined);
        }
      }),
    );
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.panel?.dispose();
    this.disposables.forEach((disposable) => disposable.dispose());
  }

  /** Opens the preview beside the editor, or brings it forward and switches to the document. */
  show(uri?: vscode.Uri): void {
    const target = uri instanceof vscode.Uri ? uri : activeMarkdownUri();
    if (!target) {
      vscode.window.showErrorMessage(vscode.l10n.t('Open a Markdown file to preview it.'));
      return;
    }

    if (this.panel) {
      this.panel.reveal(undefined, true);
      this.setDocument(target);
      return;
    }

    this.documentUri = target;
    this.panel = vscode.window.createWebviewPanel(
      PreviewManager.viewType,
      this.title(target),
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: this.resourceRoots(target) },
    );
    this.panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.png');
    this.panel.webview.html = this.shellHtml(this.panel.webview);
    this.panel.webview.onDidReceiveMessage((message: WebviewMessage) =>
      this.onMessage(message).catch((error) => vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error))),
    );
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      clearTimeout(this.timer);
    });
  }

  private setDocument(uri: vscode.Uri): void {
    this.documentUri = uri;
    this.lastScrollLine = -1;
    if (this.panel) {
      this.panel.title = this.title(uri);
      this.panel.webview.options = { ...this.panel.webview.options, localResourceRoots: this.resourceRoots(uri) };
      this.scheduleRender(0);
    }
  }

  private title(uri: vscode.Uri): string {
    return vscode.l10n.t('Preview {0}', path.basename(uri.fsPath));
  }

  /** The preview may show images from the document's folder, its parent, and the workspace. */
  private resourceRoots(uri: vscode.Uri): vscode.Uri[] {
    const folder = vscode.Uri.joinPath(uri, '..');
    return [
      vscode.Uri.joinPath(this.extensionUri, 'media'),
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'assets'),
      folder,
      vscode.Uri.joinPath(folder, '..'),
      ...(vscode.workspace.workspaceFolders ?? []).map((workspaceFolder) => workspaceFolder.uri),
    ];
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
      const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
      const text = open ? open.getText() : new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
      const settings = readSettings(uri);
      const doc = prepareDocument(text, uri, settings, this.draft);
      const warnings = [...doc.warnings];
      const stylesheets = await loadStylesheets(this.assets, doc.options.style, doc.sourceDir, doc.workspaceFolder, warnings);
      const rendered = await renderMarkdown(doc.body, {
        markdown: doc.options.markdown,
        codeTheme: doc.options.style.codeTheme,
        sourceLines: true,
      });
      this.codeThemes ??= await listCodeThemes();

      // A newer render started while this one was running; its result wins.
      if (version !== this.renderVersion || panel !== this.panel) {
        return;
      }

      const { pdf } = doc.options;
      const [width, height] = PAPER[pdf.format] ?? PAPER.A4;
      await panel.webview.postMessage({
        type: 'update',
        html: rendered.html,
        css: documentCss(stylesheets, doc.options.style).join('\n'),
        baseHref: `${panel.webview.asWebviewUri(vscode.Uri.joinPath(uri, '..')).toString()}/`,
        page: {
          width: pdf.landscape ? height : width,
          height: pdf.landscape ? width : height,
          margin: pdf.margin,
        },
        mermaid: rendered.features.mermaid ? { theme: doc.options.markdown.mermaidTheme } : undefined,
        lineOffset: text.endsWith(doc.body) ? countLines(text.slice(0, text.length - doc.body.length)) : 0,
        warnings: [...warnings, ...rendered.warnings],
        toolbar: this.toolbarState(doc.options, doc.frontMatterKeys),
        line: this.lastScrollLine,
      });
    } catch (error) {
      // The panel may have been closed while rendering; then there is nobody to tell.
      if (version === this.renderVersion && panel === this.panel) {
        await panel.webview.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) }).then(undefined, () => undefined);
      }
    }
  }

  private toolbarState(options: DocumentOptions, frontMatterKeys: string[]) {
    const values: Record<string, unknown> = {};
    for (const key of TOOLBAR_KEYS) {
      values[key] = readOption(options, key);
    }
    const theme = docxTheme(options.style.theme);
    return {
      values,
      // Shown in the color pickers while a color setting is empty.
      themeColors: {
        'style.textColor': `#${theme.colors.text}`,
        'style.headingColor': `#${theme.colors.heading}`,
        'style.linkColor': `#${theme.colors.link}`,
      },
      draftKeys: Object.keys(this.draft),
      frontMatterKeys: frontMatterKeys.filter((key) => (TOOLBAR_KEYS as readonly string[]).some((toolbarKey) => key.startsWith(toolbarKey))),
      codeThemes: this.codeThemes ?? [],
      hasWorkspace: (vscode.workspace.workspaceFolders?.length ?? 0) > 0,
    };
  }

  private async onMessage(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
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
        await this.saveDraft(message.target);
        break;
      case 'export':
        if (this.documentUri) {
          await this.exporter.run(this.documentUri, [message.format], 'command', this.draft);
        }
        break;
      case 'openSettings':
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + this.extensionId());
        break;
      case 'openLink':
        await openLink(this.documentUri, message.href);
        break;
      case 'reveal':
        await this.revealLine(message.line);
        break;
      case 'scrolled':
        this.followPreview(message.line);
        break;
    }
  }

  private async saveDraft(target: 'user' | 'workspace'): Promise<void> {
    const keys = Object.keys(this.draft);
    if (keys.length === 0) {
      return;
    }
    const config = getConfiguration(this.documentUri);
    const configTarget = target === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    for (const key of keys) {
      const value = this.draft[key];
      // A value equal to the default is removed instead, which keeps settings.json tidy.
      const isDefault = JSON.stringify(config.inspect(key)?.defaultValue) === JSON.stringify(value);
      await config.update(key, isDefault ? undefined : value, configTarget);
    }
    this.draft = {};
    this.scheduleRender(0);
    vscode.window.showInformationMessage(
      target === 'workspace'
        ? vscode.l10n.t('Saved {0} style setting(s) to the workspace settings.', keys.length)
        : vscode.l10n.t('Saved {0} style setting(s) to your user settings.', keys.length),
    );
  }

  /** Scrolling the preview scrolls a visible text editor of the document to match. */
  private followPreview(line: number): void {
    const uri = this.documentUri?.toString();
    const editor = vscode.window.visibleTextEditors.find((candidate) => candidate.document.uri.toString() === uri);
    if (!editor) {
      return;
    }
    const target = Math.max(0, Math.min(line, editor.document.lineCount - 1));
    this.ignoreEditorScrollUntil = Date.now() + 300;
    editor.revealRange(new vscode.Range(target, 0, target, 0), vscode.TextEditorRevealType.AtTop);
  }

  /** Double-clicking the preview moves the editor to the matching source line. */
  private async revealLine(line: number): Promise<void> {
    if (!this.documentUri) {
      return;
    }
    const document = await vscode.workspace.openTextDocument(this.documentUri);
    const editor = await vscode.window.showTextDocument(document, {
      viewColumn: vscode.window.visibleTextEditors.find((e) => e.document === document)?.viewColumn ?? vscode.ViewColumn.One,
    });
    const position = new vscode.Position(Math.min(line, document.lineCount - 1), 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private extensionId(): string {
    return vscode.extensions.all.find((extension) => extension.extensionUri.toString() === this.extensionUri.toString())?.id ?? '';
  }

  private shellHtml(webview: vscode.Webview): string {
    const nonce = createNonce();
    const asset = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...parts)).toString();
    const blockRemote = readSettings(this.documentUri).browser.blockRemoteResources;
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data: blob:${blockRemote ? '' : ' https:'}`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource} data:`,
      `script-src 'nonce-${nonce}'`,
    ].join('; ');

    const t = vscode.l10n.t;
    const text = (key: ToolbarKey, label: string, suggestions: string[], placeholder: string) => `
      <label class="field"><span>${escapeHtml(label)}</span>
        <input type="text" data-key="${key}" list="list-${key}" placeholder="${escapeHtml(placeholder)}" spellcheck="false">
        <datalist id="list-${key}">${suggestions.map((value) => `<option value="${escapeHtml(value)}"></option>`).join('')}</datalist>
      </label>`;
    const color = (key: ToolbarKey, label: string) => `
      <div class="field"><span>${escapeHtml(label)}</span>
        <div class="color-row">
          <input type="color" data-key="${key}">
          <button type="button" class="link-button" data-reset="${key}">${escapeHtml(t('Use theme color'))}</button>
        </div>
      </div>`;
    const select = (key: ToolbarKey, label: string, options: Array<[string, string]>) => `
      <label class="field"><span>${escapeHtml(label)}</span>
        <select data-key="${key}">${options.map(([value, name]) => `<option value="${escapeHtml(value)}">${escapeHtml(name)}</option>`).join('')}</select>
      </label>`;
    const check = (key: ToolbarKey, label: string) => `
      <label class="field check"><input type="checkbox" data-key="${key}"><span>${escapeHtml(label)}</span></label>`;

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<base id="doc-base" href="">
<style id="doc-css"></style>
<link rel="stylesheet" href="${asset('dist', 'assets', 'katex', 'katex.min.css')}">
<link rel="stylesheet" href="${asset('media', 'preview', 'preview.css')}">
</head>
<body class="marco-preview" data-mermaid-src="${asset('dist', 'assets', 'mermaid.min.js')}">
<header id="toolbar">
  <button type="button" id="toggle-customize" aria-expanded="false">${escapeHtml(t('Customize'))}</button>
  <select id="zoom" title="${escapeHtml(t('Zoom'))}">
    <option value="fit">${escapeHtml(t('Fit width'))}</option>
    <option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option>
    <option value="1.25">125%</option><option value="1.5">150%</option><option value="2">200%</option>
  </select>
  <span id="draft-note" hidden>${escapeHtml(t('Unsaved style changes'))}</span>
  <span class="spacer"></span>
  <span class="export-label">${escapeHtml(t('Export'))}</span>
  <button type="button" data-export="pdf">PDF</button>
  <button type="button" data-export="docx">DOCX</button>
  <button type="button" data-export="html">HTML</button>
  <button type="button" data-export="png">PNG</button>
</header>
<section id="customize" hidden>
  <div class="grid">
    ${select('style.theme', t('Theme'), [
      ['github', 'GitHub'],
      ['academic', t('Academic')],
      ['minimal', t('Minimal')],
      ['none', t('None')],
    ])}
    ${text('style.fontFamily', t('Font'), ['Calibri', 'Arial', 'Segoe UI', 'Helvetica', 'Georgia', 'Cambria', 'Times New Roman', 'Garamond', 'Verdana', 'Tahoma'], t('Theme font'))}
    ${text('style.fontSize', t('Text size'), ['10pt', '11pt', '12pt', '14pt', '14px', '16px'], '11pt')}
    ${text('style.lineHeight', t('Line height'), ['1', '1.15', '1.5', '2'], '1.15')}
    ${text('style.paragraphSpacing', t('Paragraph spacing'), ['0', '6pt', '8pt', '12pt', '1em'], '8pt')}
    ${color('style.textColor', t('Text color'))}
    ${color('style.headingColor', t('Heading color'))}
    ${color('style.linkColor', t('Link color'))}
    <label class="field"><span>${escapeHtml(t('Code theme'))}</span><select data-key="style.codeTheme" id="code-themes" data-light="${escapeHtml(t('Light'))}" data-dark="${escapeHtml(t('Dark'))}"></select></label>
    ${text('style.codeFontFamily', t('Code font'), ['Consolas', 'Cascadia Code', 'Courier New', 'Menlo', 'JetBrains Mono', 'Fira Code', 'Source Code Pro'], t('Theme font'))}
    ${text('style.codeFontSize', t('Code size'), ['0.8em', '0.85em', '0.9em', '9pt', '10pt'], '0.85em')}
    ${select('pdf.format', t('Paper size'), (Object.keys(PAPER) as PaperFormat[]).map((format) => [format, format]))}
    <label class="field"><span>${escapeHtml(t('Margins (all sides)'))}</span>
      <input type="text" data-key="pdf.margin" list="list-margin" placeholder="2.54cm" spellcheck="false">
      <datalist id="list-margin"><option value="1cm"></option><option value="1.5cm"></option><option value="2cm"></option><option value="2.54cm"></option><option value="1in"></option><option value="3cm"></option></datalist>
    </label>
    ${check('pdf.landscape', t('Landscape'))}
    ${check('pdf.displayHeaderFooter', t('PDF header and footer'))}
  </div>
  <p id="front-matter-note" hidden></p>
  <div class="actions">
    <button type="button" data-save="user">${escapeHtml(t('Save to User Settings'))}</button>
    <button type="button" data-save="workspace" id="save-workspace">${escapeHtml(t('Save to Workspace Settings'))}</button>
    <button type="button" id="discard" class="secondary">${escapeHtml(t('Discard Changes'))}</button>
    <span class="spacer"></span>
    <button type="button" id="open-settings" class="link-button">${escapeHtml(t('All settings'))}</button>
  </div>
</section>
<div id="message" hidden></div>
<main id="viewport"><div id="page"><article class="markdown-body" id="content"></article></div></main>
<script nonce="${nonce}" src="${asset('media', 'preview', 'preview.js')}" data-front-matter-label="${escapeHtml(t('This document\'s front matter sets these values itself, so they stay in effect for it after saving:'))}"></script>
</body>
</html>`;
  }
}

function countLines(text: string): number {
  return text.split('\n').length - 1;
}

function readOption(options: DocumentOptions, key: string): unknown {
  const [section, name] = key.split('.') as [keyof DocumentOptions, string];
  return (options[section] as unknown as Record<string, unknown>)[name];
}

function createNonce(): string {
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let nonce = '';
  for (let i = 0; i < 32; i++) {
    nonce += characters.charAt(Math.floor(Math.random() * characters.length));
  }
  return nonce;
}
