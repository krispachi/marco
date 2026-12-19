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
import { fontFamilyOf, loadFonts, type LoadedFont } from '../render/fonts';
import { FONT_EXTENSIONS } from '../render/fontInfo';
import { PAPER_FORMATS, PAPER_SIZES, pageSize } from '../render/paper';
import type { DocumentOptions, ExportFormat, PaperFormat } from '../types';
import { reviewBeforePdf, type ReviewManager } from './review';

/** Settings that the preview toolbar can change, keyed without the prefix. */
export const TOOLBAR_KEYS = [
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
  'style.fontFiles',
  'pdf.format',
  'pdf.width',
  'pdf.height',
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
  | { type: 'scrolled'; line: number }
  | { type: 'addFont' }
  | { type: 'removeFont'; entries: string[] };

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
  private lastScrollLine = -1;
  /** Editor scrolling caused by the preview is not sent back to it until then. */
  private ignoreEditorScrollUntil = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly assets: Assets,
    private readonly exporter: Exporter,
    private readonly review: ReviewManager,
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
          this.panel.webview.html = shellHtml(this.panel.webview, this.extensionUri, this.documentUri, 'preview');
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
      { enableScripts: true, retainContextWhenHidden: false, localResourceRoots: resourceRoots(this.extensionUri, target) },
    );
    this.panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'icon.png');
    this.panel.webview.html = shellHtml(this.panel.webview, this.extensionUri, target, 'preview');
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
      this.panel.webview.options = { ...this.panel.webview.options, localResourceRoots: resourceRoots(this.extensionUri, uri) };
      this.scheduleRender(0);
    }
  }

  private title(uri: vscode.Uri): string {
    return vscode.l10n.t('Preview {0}', path.basename(uri.fsPath));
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
      const text = await readDocumentText(uri);
      const update = await buildUpdate(panel.webview, this.assets, uri, text, this.draft);

      // A newer render started while this one was running; its result wins.
      if (version !== this.renderVersion || panel !== this.panel) {
        return;
      }
      await panel.webview.postMessage({ ...update, line: this.lastScrollLine });
    } catch (error) {
      // The panel may have been closed while rendering; then there is nobody to tell.
      if (version === this.renderVersion && panel === this.panel) {
        await panel.webview.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) }).then(undefined, () => undefined);
      }
    }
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
        if (await saveDraftSettings(this.documentUri, this.draft, message.target)) {
          this.draft = {};
          this.scheduleRender(0);
        }
        break;
      case 'export':
        if (!this.documentUri) {
          break;
        }
        if (message.format === 'pdf' && reviewBeforePdf(this.documentUri)) {
          await this.review.open(this.documentUri, this.draft);
        } else {
          await this.exporter.run(this.documentUri, [message.format], 'command', this.draft);
        }
        break;
      case 'openSettings':
        await openExtensionSettings(this.extensionUri);
        break;
      case 'addFont':
      case 'removeFont':
        if (await changeFontDraft(this.documentUri, this.draft, message)) {
          this.scheduleRender(0);
        }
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
}

// ---------------------------------------------------------------- shared with the review panel

let codeThemes: CodeThemeInfo[] | undefined;

/** The editor content when the file is open (unsaved changes included), else the file. */
export async function readDocumentText(uri: vscode.Uri): Promise<string> {
  const open = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
  return open ? open.getText() : new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
}

/** The preview may show images from the document's folder, its parent, and the workspace. */
export function resourceRoots(extensionUri: vscode.Uri, uri: vscode.Uri): vscode.Uri[] {
  const folder = vscode.Uri.joinPath(uri, '..');
  return [
    vscode.Uri.joinPath(extensionUri, 'media'),
    vscode.Uri.joinPath(extensionUri, 'dist', 'assets'),
    folder,
    vscode.Uri.joinPath(folder, '..'),
    ...(vscode.workspace.workspaceFolders ?? []).map((workspaceFolder) => workspaceFolder.uri),
  ];
}

/** Renders `text` (the document at `uri`, or a changed copy of it) into an 'update' message. */
export async function buildUpdate(webview: vscode.Webview, assets: Assets, uri: vscode.Uri, text: string, draft: DraftOverrides) {
  const settings = readSettings(uri);
  const doc = prepareDocument(text, uri, settings, draft);
  const warnings = [...doc.warnings];
  const stylesheets = await loadStylesheets(assets, doc.options.style, doc.sourceDir, doc.workspaceFolder, warnings);
  const rendered = await renderMarkdown(doc.body, {
    markdown: doc.options.markdown,
    codeTheme: doc.options.style.codeTheme,
    sourceLines: true,
  });
  codeThemes ??= await listCodeThemes();
  // Already loaded (and cached) for the stylesheets; read again for the names only.
  const fonts = await loadFonts(doc.options.style.fontFiles, doc.sourceDir, doc.workspaceFolder, []);

  const { pdf } = doc.options;
  return {
    type: 'update' as const,
    html: rendered.html,
    css: documentCss(stylesheets, doc.options.style).join('\n'),
    baseHref: `${webview.asWebviewUri(vscode.Uri.joinPath(uri, '..')).toString()}/`,
    page: { ...pageSize(pdf), margin: pdf.margin },
    mermaid: rendered.features.mermaid ? { theme: doc.options.markdown.mermaidTheme } : undefined,
    lineOffset: text.endsWith(doc.body) ? countLines(text.slice(0, text.length - doc.body.length)) : 0,
    warnings: [...warnings, ...rendered.warnings],
    toolbar: toolbarState(doc.options, doc.frontMatterKeys, draft, fonts),
  };
}

function toolbarState(options: DocumentOptions, frontMatterKeys: string[], draft: DraftOverrides, fonts: LoadedFont[]) {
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
    draftKeys: Object.keys(draft),
    frontMatterKeys: frontMatterKeys.filter((key) => (TOOLBAR_KEYS as readonly string[]).some((toolbarKey) => key.startsWith(toolbarKey))),
    codeThemes: codeThemes ?? [],
    // Each entry of style.fontFiles with the family found in it, for the list under the font field.
    fonts: options.style.fontFiles.map((entry) => ({
      entry,
      family: fonts.find((font) => sameFile(font.file, entry))?.family ?? '',
    })),
    hasWorkspace: (vscode.workspace.workspaceFolders?.length ?? 0) > 0,
  };
}

function sameFile(file: string, entry: string): boolean {
  const name = entry.replace(/\$\{workspaceFolder\}/g, '').replace(/\\/g, '/');
  return file.replace(/\\/g, '/').toLowerCase().endsWith(name.replace(/^\.?\//, '').toLowerCase());
}

/**
 * "Add font file" asks for font files and adds them to the draft (style.fontFiles),
 * and uses the first one's family as the text font. "Remove" takes one out again.
 * Paths inside the workspace are written with ${workspaceFolder}, so saved settings
 * keep working on another computer. Returns whether the draft changed.
 */
export async function changeFontDraft(
  uri: vscode.Uri | undefined,
  draft: DraftOverrides,
  message: { type: 'addFont' } | { type: 'removeFont'; entries: string[] },
): Promise<boolean> {
  const current = Array.isArray(draft['style.fontFiles'])
    ? (draft['style.fontFiles'] as string[])
    : readSettings(uri).style.fontFiles;
  if (message.type === 'removeFont') {
    draft['style.fontFiles'] = current.filter((entry) => !message.entries.includes(entry));
    return true;
  }
  const files = await vscode.window.showOpenDialog({
    canSelectMany: true,
    defaultUri: uri ? vscode.Uri.joinPath(uri, '..') : undefined,
    filters: { [vscode.l10n.t('Fonts')]: FONT_EXTENSIONS },
    openLabel: vscode.l10n.t('Add Font'),
  });
  if (!files || files.length === 0) {
    return false;
  }
  const workspaceFolder = uri ? vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath : undefined;
  const added: string[] = [];
  let family: string | undefined;
  for (const file of files) {
    const name = await fontFamilyOf(file.fsPath);
    if (!name) {
      vscode.window.showWarningMessage(vscode.l10n.t('Not a font file that can be used: {0}', path.basename(file.fsPath)));
      continue;
    }
    family ??= name;
    const relative = workspaceFolder ? path.relative(workspaceFolder, file.fsPath) : '';
    const entry = relative && !relative.startsWith('..') && !path.isAbsolute(relative)
      ? `\${workspaceFolder}/${relative.replace(/\\/g, '/')}`
      : file.fsPath;
    if (!current.includes(entry) && !added.includes(entry)) {
      added.push(entry);
    }
  }
  if (!family) {
    return false;
  }
  draft['style.fontFiles'] = [...current, ...added];
  draft['style.fontFamily'] = /[\s,]/.test(family) ? `"${family}"` : family;
  return true;
}

/** Writes the draft to the settings. Returns false when there was nothing to save. */
export async function saveDraftSettings(uri: vscode.Uri | undefined, draft: DraftOverrides, target: 'user' | 'workspace'): Promise<boolean> {
  const keys = Object.keys(draft);
  if (keys.length === 0) {
    return false;
  }
  const config = getConfiguration(uri);
  const configTarget = target === 'workspace' ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  for (const key of keys) {
    const value = draft[key];
    // A value equal to the default is removed instead, which keeps settings.json tidy.
    const isDefault = JSON.stringify(config.inspect(key)?.defaultValue) === JSON.stringify(value);
    await config.update(key, isDefault ? undefined : value, configTarget);
  }
  vscode.window.showInformationMessage(
    target === 'workspace'
      ? vscode.l10n.t('Saved {0} style setting(s) to the workspace settings.', keys.length)
      : vscode.l10n.t('Saved {0} style setting(s) to your user settings.', keys.length),
  );
  return true;
}

export async function openExtensionSettings(extensionUri: vscode.Uri): Promise<void> {
  const id = vscode.extensions.all.find((extension) => extension.extensionUri.toString() === extensionUri.toString())?.id ?? '';
  await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:' + id);
}

/** The page of the preview, and of the review panel shown before a PDF export. */
export function shellHtml(webview: vscode.Webview, extensionUri: vscode.Uri, documentUri: vscode.Uri | undefined, mode: 'preview' | 'review'): string {
  const nonce = createNonce();
  const asset = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...parts)).toString();
  const blockRemote = readSettings(documentUri).browser.blockRemoteResources;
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
  const side = (name: string, label: string) => `
        <label><span>${escapeHtml(label)}</span><input type="text" data-key="pdf.margin" data-side="${name}" list="list-margin" placeholder="2.54cm" spellcheck="false"></label>`;
  const paperLabel = (format: PaperFormat) => {
    if (format === 'Custom') {
      return t('Custom size');
    }
    const [width, height] = PAPER_SIZES[format];
    return `${format} (${width.replace(/[a-z]+$/, '')} × ${height.replace(/[a-z]+$/, '')} ${width.endsWith('in') ? 'in' : 'mm'})`;
  };

  const review = mode === 'review';
  const actions = review
    ? `<label class="check" title="${escapeHtml(t('Can be changed later in the setting "PDF: Review Before Export".'))}"><input type="checkbox" id="always"> ${escapeHtml(t('Show before every PDF export'))}</label>
  <button type="button" id="review-cancel" class="secondary">${escapeHtml(t('Cancel'))}</button>
  <button type="button" id="review-export" title="${escapeHtml(t('Export to PDF'))} (Ctrl+Enter)">${escapeHtml(t('Export PDF'))}</button>`
    : `<span class="export-label">${escapeHtml(t('Export'))}</span>
  <button type="button" data-export="pdf">PDF</button>
  <button type="button" data-export="docx">DOCX</button>
  <button type="button" data-export="html">HTML</button>
  <button type="button" data-export="png">PNG</button>`;
  const viewport = '<main id="viewport"><div id="page"><article class="markdown-body" id="content"></article></div></main>';
  const body = review
    ? `<div id="review">
  <section id="source-pane">
    <div class="source-bar">
      <span>${escapeHtml(t('Text for this export only. The file is not changed.'))}</span>
      <span class="spacer"></span>
      <button type="button" id="insert-break">${escapeHtml(t('Insert page break'))}</button>
      <button type="button" id="reset-text" class="secondary">${escapeHtml(t('Undo text changes'))}</button>
    </div>
    <textarea id="source" spellcheck="false" aria-label="${escapeHtml(t('Markdown text for this export'))}"></textarea>
  </section>
  ${viewport}
</div>`
    : viewport;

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
<body class="marco-preview" data-mode="${mode}" data-mermaid-src="${asset('dist', 'assets', 'mermaid.min.js')}">
<header id="toolbar">
  <button type="button" id="toggle-customize" aria-expanded="false">${escapeHtml(t('Customize'))}</button>
  <span class="zoom-group">
    <button type="button" id="zoom-out" class="icon" title="${escapeHtml(t('Zoom out (Ctrl+-, Ctrl+scroll)'))}" aria-label="${escapeHtml(t('Zoom out'))}">−</button>
    <select id="zoom" title="${escapeHtml(t('Zoom'))}">
      <option value="fit">${escapeHtml(t('Fit width'))}</option>
      <option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option>
      <option value="1.25">125%</option><option value="1.5">150%</option><option value="2">200%</option>
      <option value="3">300%</option><option value="4">400%</option>
    </select>
    <button type="button" id="zoom-in" class="icon" title="${escapeHtml(t('Zoom in (Ctrl+=, Ctrl+scroll)'))}" aria-label="${escapeHtml(t('Zoom in'))}">+</button>
  </span>
  <label class="check" title="${escapeHtml(t('Where the PDF pages will probably end. The browser decides the exact breaks when exporting.'))}"><input type="checkbox" id="toggle-pages"> ${escapeHtml(t('Page breaks'))}</label>
  <span id="page-count"></span>
  <span id="draft-note" hidden>${escapeHtml(t('Unsaved style changes'))}</span>
  <span class="spacer"></span>
  ${actions}
</header>
<section id="customize" hidden>
  <div class="grid">
    ${select('style.theme', t('Theme'), [
      ['github', 'GitHub'],
      ['academic', t('Academic')],
      ['minimal', t('Minimal')],
      ['none', t('None')],
    ])}
    <div class="field font-field">
      ${text('style.fontFamily', t('Font'), ['Calibri', 'Arial', 'Segoe UI', 'Helvetica', 'Georgia', 'Cambria', 'Times New Roman', 'Garamond', 'Verdana', 'Tahoma'], t('Theme font'))}
      <button type="button" id="add-font" class="link-button" title="${escapeHtml(t('Use a font file (.ttf, .otf, .woff, .woff2), even one that is not installed'))}">${escapeHtml(t('Add font file...'))}</button>
      <div id="font-files" class="font-files" hidden>
        <select id="font-file-list" aria-label="${escapeHtml(t('Added fonts'))}"></select>
        <button type="button" id="remove-font" class="secondary">${escapeHtml(t('Remove'))}</button>
      </div>
    </div>
    ${text('style.fontSize', t('Text size'), ['9pt', '10pt', '10.5pt', '11pt', '12pt', '13pt', '14pt', '16pt', '18pt'], '11pt')}
    ${text('style.lineHeight', t('Line height'), ['1', '1.15', '1.3', '1.5', '1.75', '2', '2.5'], '1.15')}
    ${text('style.paragraphSpacing', t('Paragraph spacing'), ['0', '3pt', '6pt', '8pt', '10pt', '12pt', '18pt', '24pt'], '8pt')}
    ${color('style.textColor', t('Text color'))}
    ${color('style.headingColor', t('Heading color'))}
    ${color('style.linkColor', t('Link color'))}
    <label class="field"><span>${escapeHtml(t('Code theme'))}</span><select data-key="style.codeTheme" id="code-themes" data-light="${escapeHtml(t('Light'))}" data-dark="${escapeHtml(t('Dark'))}"></select></label>
    ${text('style.codeFontFamily', t('Code font'), ['Consolas', 'Cascadia Code', 'Courier New', 'Menlo', 'JetBrains Mono', 'Fira Code', 'Source Code Pro'], t('Theme font'))}
    ${text('style.codeFontSize', t('Code size'), ['0.75em', '0.8em', '0.85em', '0.9em', '1em', '8pt', '9pt', '10pt', '11pt'], '0.85em')}
    ${select('pdf.format', t('Paper size'), PAPER_FORMATS.map((format) => [format, paperLabel(format)]))}
    <div class="field paper-custom">
      <span>${escapeHtml(t('Paper width and height'))}</span>
      <div class="pair">
        <input type="text" data-key="pdf.width" placeholder="210mm" spellcheck="false" aria-label="${escapeHtml(t('Width'))}">
        <span>×</span>
        <input type="text" data-key="pdf.height" placeholder="297mm" spellcheck="false" aria-label="${escapeHtml(t('Height'))}">
      </div>
    </div>
    <div class="field margins">
      <label><span>${escapeHtml(t('Margins'))}</span>
        <select id="margin-preset">
          <option value="">${escapeHtml(t('Choose a preset...'))}</option>
          <option value="2.54cm 2.54cm 2.54cm 2.54cm">${escapeHtml(t('Normal (2.54 cm)'))}</option>
          <option value="1.27cm 1.27cm 1.27cm 1.27cm">${escapeHtml(t('Narrow (1.27 cm)'))}</option>
          <option value="2.54cm 1.91cm 2.54cm 1.91cm">${escapeHtml(t('Moderate (2.54 and 1.91 cm)'))}</option>
          <option value="2.54cm 5.08cm 2.54cm 5.08cm">${escapeHtml(t('Wide (5.08 cm at the sides)'))}</option>
          <option value="4cm 3cm 3cm 4cm">${escapeHtml(t('Thesis (4 cm top and left, 3 cm right and bottom)'))}</option>
          <option value="3cm 3cm 3cm 3cm">${escapeHtml(t('3 cm on every side'))}</option>
          <option value="0 0 0 0">${escapeHtml(t('None'))}</option>
        </select>
      </label>
      <div class="sides">
        ${side('top', t('Top'))}
        ${side('right', t('Right'))}
        ${side('bottom', t('Bottom'))}
        ${side('left', t('Left'))}
      </div>
      <datalist id="list-margin"><option value="0"></option><option value="1cm"></option><option value="1.27cm"></option><option value="1.5cm"></option><option value="1.91cm"></option><option value="2cm"></option><option value="2.54cm"></option><option value="3cm"></option><option value="4cm"></option><option value="1in"></option></datalist>
    </div>
    ${check('pdf.landscape', t('Landscape'))}
    ${check('pdf.displayHeaderFooter', t('PDF header and footer'))}
  </div>
  <p class="hint">${escapeHtml(t('Size fields take any value, such as 10.5pt, 1.3 or 18mm; the list only offers suggestions. A number alone means points for text sizes, centimeters for margins and millimeters for the paper.'))}</p>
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
${body}
<script nonce="${nonce}" src="${asset('media', 'preview', 'preview.js')}" data-front-matter-label="${escapeHtml(t('This document\'s front matter sets these values itself, so they stay in effect for it after saving:'))}" data-page-label="${escapeHtml(t('Page {0}'))}" data-page-count-label="${escapeHtml(t('About {0} page(s)'))}" data-missing-label="${escapeHtml(t('not found'))}" data-files-label="${escapeHtml(t('{0} files'))}"></script>
</body>
</html>`;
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
