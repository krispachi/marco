import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as vscode from 'vscode';
import { activeMarkdownUri } from '../documents';
import { resolveBrowser, supportsHeaderFooter, type BrowserInfo } from '../browser/detect';
import { showBrowserProblem, type BrowserProblem } from '../browser/select';
import { BrowserSession } from '../browser/session';
import { readSettings } from '../config';
import { EXTENSION_TITLE, TEMP_PREFIX } from '../constants';
import { buildHtmlDocument, escapeHtml } from '../html/document';
import { prepareHighlighter } from '../markdown/highlighter';
import { collectLanguages, parseMarkdown, renderMarkdown } from '../markdown/renderer';
import { fenceKind, walkTokens } from '../markdown/tokens';
import { mermaidElements, protectScript, type Assets } from '../render/assets';
import { loadStylesheets, prepareDocument, type DraftOverrides, type PreparedDocument } from '../render/prepare';
import type { ConvertibleImage, DocxImage } from '../docx/images';
import type { EmbeddedFont } from '../docx/converter';
import { loadFonts, type LoadedFont } from '../render/fonts';
import type { BrowserOptions, ConverterSettings, ExportFormat, StyleOptions } from '../types';
import { embeddableImage, relocateRelativeUrl, resolveOutputFile } from './paths';

export type ExportTrigger = 'command' | 'save';

type DocxModule = typeof import('../docx/index');

const FORMAT_LABELS: Record<ExportFormat, string> = {
  pdf: 'PDF',
  html: 'HTML',
  docx: 'Word (DOCX)',
  png: 'PNG',
  jpeg: 'JPEG',
};

interface SourceDocument {
  uri: vscode.Uri;
  text: string;
}

/** Thrown when no browser can be used; handled by offering to select or install one. */
class BrowserNotAvailableError extends Error {
  constructor(
    readonly problem: BrowserProblem,
    readonly preferred: string,
  ) {
    super(problem);
  }
}

/**
 * What one export needs from the outside world, created only when first needed and
 * cleaned up at the end: a temporary folder and a browser. Several formats exported
 * together share one browser start.
 */
class ExportScope {
  private tempDir: string | undefined;
  private browser: Promise<BrowserInfo> | undefined;
  private session: Promise<BrowserSession> | undefined;

  constructor(private readonly options: BrowserOptions) {}

  browserInfo(): Promise<BrowserInfo> {
    this.browser ??= resolveBrowser(this.options.preferred, this.options.executablePath).then(({ browser, problem }) => {
      if (!browser) {
        throw new BrowserNotAvailableError(problem ?? 'noneFound', this.options.preferred);
      }
      return browser;
    });
    return this.browser;
  }

  browserSession(): Promise<BrowserSession> {
    this.session ??= this.browserInfo().then((browser) =>
      BrowserSession.launch(browser, {
        timeoutMs: this.options.timeout * 1000,
        blockRemoteResources: this.options.blockRemoteResources,
      }),
    );
    return this.session;
  }

  /**
   * Writes a page to the temporary folder. Pages are loaded from a file rather than
   * from memory, because browsers only allow file:// pages to load local images.
   */
  async writeTemp(name: string, html: string): Promise<string> {
    this.tempDir ??= await fs.mkdtemp(path.join(os.tmpdir(), TEMP_PREFIX));
    const file = path.join(this.tempDir, name);
    await fs.writeFile(file, html, 'utf8');
    return file;
  }

  async dispose(): Promise<void> {
    const session = await this.session?.catch(() => undefined);
    await session?.close();
    if (this.tempDir) {
      await fs.rm(this.tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

export class Exporter implements vscode.Disposable {
  private outputChannel: vscode.OutputChannel | undefined;
  private readonly running = new Set<string>();
  private docxModule: DocxModule | undefined;

  constructor(private readonly assets: Assets) {}

  dispose(): void {
    this.outputChannel?.dispose();
  }

  /**
   * Exports one Markdown file. Without a target, the file in the active editor is used.
   * `draft` holds unsaved changes from the preview toolbar, and `text` a changed copy
   * of the document from the review panel; neither is written to the file or settings.
   */
  async run(target: vscode.Uri | undefined, formats: ExportFormat[], trigger: ExportTrigger, draft?: DraftOverrides, text?: string): Promise<void> {
    const source = await this.loadSource(target, text);
    if (!source) {
      return;
    }

    const key = source.uri.toString();
    if (this.running.has(key)) {
      if (trigger === 'command') {
        vscode.window.showInformationMessage(vscode.l10n.t('This file is already being exported.'));
      }
      return;
    }

    this.running.add(key);
    const fileName = path.basename(source.uri.fsPath);
    let result: { outputs: string[]; warnings: string[]; settings: ConverterSettings } | undefined;
    let failure: { error: unknown } | undefined;
    try {
      result = await vscode.window.withProgress(
        {
          location: trigger === 'save' ? vscode.ProgressLocation.Window : vscode.ProgressLocation.Notification,
          title: vscode.l10n.t('Exporting {0}', fileName),
        },
        async () => {
          const settings = readSettings(source.uri);
          const warnings: string[] = [];
          const outputs = await this.convert(source, formats, settings, warnings, draft);
          return { outputs, warnings, settings };
        },
      );
    } catch (error) {
      failure = { error };
    } finally {
      this.running.delete(key);
    }
    // Reported after the export is marked as done: the messages wait for a click,
    // and the progress (and new exports of this file) must not wait with them.
    // Not awaited either, so the command itself finishes when the file is written.
    const report = failure
      ? this.reportError(failure.error, fileName)
      : result
        ? this.reportResult(result.outputs, result.warnings, result.settings, trigger)
        : Promise.resolve();
    report.catch((error) => this.log(`Could not show the export result: ${errorMessage(error)}`));
  }

  private async loadSource(target: vscode.Uri | undefined, givenText?: string): Promise<SourceDocument | undefined> {
    const uri = target ?? activeMarkdownUri();
    if (!uri) {
      vscode.window.showErrorMessage(vscode.l10n.t('Open a Markdown file to export it.'));
      return undefined;
    }

    const openDocument = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === uri.toString());
    if (uri.scheme !== 'file' || openDocument?.isUntitled) {
      vscode.window.showWarningMessage(vscode.l10n.t('Save the file to disk before exporting it.'));
      return undefined;
    }

    // Use the editor content when the file is open, so unsaved changes are exported too.
    const text = givenText !== undefined
      ? givenText
      : openDocument
        ? openDocument.getText()
      : new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
    return { uri, text };
  }

  private async convert(
    source: SourceDocument,
    formats: ExportFormat[],
    settings: ConverterSettings,
    warnings: string[],
    draft?: DraftOverrides,
  ): Promise<string[]> {
    const doc = prepareDocument(source.text, source.uri, settings, draft);
    warnings.push(...doc.warnings);
    const stylesheets = await loadStylesheets(this.assets, doc.options.style, doc.sourceDir, doc.workspaceFolder, warnings);
    const outputFile = (format: ExportFormat) => resolveOutputFile(doc.sourceFile, format, settings.outputDirectory, doc.workspaceFolder);

    const outputs: string[] = [];
    const scope = new ExportScope(settings.browser);
    try {
      if (formats.includes('html')) {
        outputs.push(await this.exportHtml(doc, stylesheets, outputFile('html'), scope, warnings));
      }
      const browserFormats = formats.filter((format) => format === 'pdf' || format === 'png' || format === 'jpeg');
      if (browserFormats.length > 0) {
        outputs.push(...(await this.exportWithBrowser(doc, stylesheets, browserFormats, outputFile, scope, warnings)));
      }
      if (formats.includes('docx')) {
        outputs.push(await this.exportDocx(doc, settings, outputFile('docx'), scope, warnings));
      }
    } finally {
      await scope.dispose();
    }
    return outputs;
  }

  private async exportHtml(doc: PreparedDocument, stylesheets: string[], file: string, scope: ExportScope, warnings: string[]): Promise<string> {
    const { options } = doc;
    const outputDir = path.dirname(file);
    const rendered = await renderMarkdown(doc.body, {
      markdown: options.markdown,
      codeTheme: options.style.codeTheme,
      resolveImage: async (src) =>
        (options.html.embedImages ? await embeddableImage(src, doc.sourceDir) : undefined) ??
        relocateRelativeUrl(src, doc.sourceDir, outputDir),
    });
    warnings.push(...rendered.warnings);

    const head = rendered.features.math ? [`<style>\n${await this.assets.katexStyle()}\n</style>`] : [];
    const parts = { title: doc.title, bodyHtml: rendered.html, stylesheets, style: options.style, head };
    let html = buildHtmlDocument(parts);

    if (rendered.features.mermaid) {
      // Draw the diagrams once with the browser, so the HTML file needs no script.
      // Without a browser, the Mermaid script is put inside the file instead.
      try {
        const loader = `<script src="${escapeHtml(pathToFileURL(this.assets.mermaidFile).href)}" data-marco-runtime></script>`;
        const page = buildHtmlDocument({ ...parts, bodyEnd: mermaidElements(loader, options.markdown.mermaidTheme) });
        const session = await scope.browserSession();
        html = await session.renderStaticHtml(await scope.writeTemp('diagrams.html', page));
      } catch (error) {
        const loader = `<script data-marco-runtime>\n${protectScript(await this.assets.mermaidScript())}\n</script>`;
        html = buildHtmlDocument({ ...parts, bodyEnd: mermaidElements(loader, options.markdown.mermaidTheme) });
        warnings.push(
          error instanceof BrowserNotAvailableError
            ? vscode.l10n.t('No browser was found to draw the diagrams, so the HTML file contains the diagram script instead, which makes it about 5 MB larger.')
            : vscode.l10n.t('The diagrams could not be drawn in advance ({0}), so the HTML file contains the diagram script instead.', errorMessage(error)),
        );
      }
    }

    await writeOutput(file, html);
    return file;
  }

  private async exportWithBrowser(
    doc: PreparedDocument,
    stylesheets: string[],
    formats: ExportFormat[],
    outputFile: (format: ExportFormat) => string,
    scope: ExportScope,
    warnings: string[],
  ): Promise<string[]> {
    const { options } = doc;
    const rendered = await renderMarkdown(doc.body, { markdown: options.markdown, codeTheme: options.style.codeTheme });
    warnings.push(...rendered.warnings);

    const head = rendered.features.math ? [`<style>\n${await this.assets.katexStyle()}\n</style>`] : [];
    const loader = `<script src="${escapeHtml(pathToFileURL(this.assets.mermaidFile).href)}" data-marco-runtime></script>`;
    const html = buildHtmlDocument({
      title: doc.title,
      bodyHtml: rendered.html,
      stylesheets,
      style: options.style,
      // Relative links and images resolve against the Markdown file's folder.
      baseHref: pathToFileURL(doc.sourceDir + path.sep).href,
      head,
      bodyEnd: rendered.features.mermaid ? mermaidElements(loader, options.markdown.mermaidTheme) : [],
    });

    const browser = await scope.browserInfo();
    if (formats.includes('pdf') && options.pdf.displayHeaderFooter && !supportsHeaderFooter(browser.kind)) {
      warnings.push(vscode.l10n.t('{0} cannot print the custom header and footer, so they were left out of the PDF.', browser.name));
    }
    const htmlFile = await scope.writeTemp('document.html', html);
    const session = await scope.browserSession();

    const outputs: string[] = [];
    for (const format of formats) {
      const file = outputFile(format);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await withFriendlyWriteErrors(file, async () => {
        if (format === 'pdf') {
          await session.renderPdf(htmlFile, file, options.pdf);
        } else {
          await session.renderImage(htmlFile, file, format === 'png' ? 'png' : 'jpeg', options.image);
        }
      });
      outputs.push(file);
    }
    return outputs;
  }

  private async exportDocx(doc: PreparedDocument, settings: ConverterSettings, file: string, scope: ExportScope, warnings: string[]): Promise<string> {
    const docx = this.loadDocxModule();
    const { options } = doc;
    const { tokens } = parseMarkdown(doc.body, options.markdown);

    const prepared = await prepareHighlighter(options.style.codeTheme, collectLanguages(tokens));
    warnings.push(...prepared.warnings);

    const { images, convertible, problems } = await docx.loadImages(docx.collectImageSources(tokens), {
      sourceDir: doc.sourceDir,
      allowRemote: !settings.browser.blockRemoteResources,
      timeoutMs: Math.min(30, settings.browser.timeout) * 1000,
    });
    for (const { src, problem } of problems) {
      warnings.push(imageProblemMessage(src, problem));
    }
    if (convertible.length > 0) {
      for (const [src, image] of await this.convertImages(convertible, options.style, scope, warnings)) {
        images.set(src, image);
      }
    }

    const diagrams = options.docx.mermaid === 'image' ? await this.drawDiagrams(doc, tokens, scope, warnings) : [];
    const fonts = wordFonts(await loadFonts(options.style.fontFiles, doc.sourceDir, doc.workspaceFolder, warnings), options.style, warnings);
    const result = await docx.convertToDocx({ tokens, title: doc.title, options, highlighter: prepared.highlighter, images, diagrams, fonts });

    for (const notice of result.notices) {
      switch (notice.kind) {
        case 'htmlSimplified':
          warnings.push(vscode.l10n.t('HTML inside the Markdown was written as plain text in the DOCX file.'));
          break;
        case 'mathAsText':
          warnings.push(vscode.l10n.t('This formula could not be turned into a Word equation and was written as text: {0}', notice.latex));
          break;
        case 'invalidColor':
          warnings.push(vscode.l10n.t('The color "{0}" in {1} is not understood by Word, so the theme color was used.', notice.value, notice.setting));
          break;
      }
    }

    await fs.mkdir(path.dirname(file), { recursive: true });
    await withFriendlyWriteErrors(file, () => fs.writeFile(file, result.data));
    return file;
  }

  /**
   * Word cannot read SVG or WebP files directly, so the browser draws them as PNG
   * pictures. SVG files are also kept, so newer Word versions show them sharp.
   */
  private async convertImages(convertible: ConvertibleImage[], style: StyleOptions, scope: ExportScope, warnings: string[]): Promise<Map<string, DocxImage>> {
    const result = new Map<string, DocxImage>();
    try {
      const page = buildHtmlDocument({
        title: 'images',
        bodyHtml: convertible
          .map((image) => `<p><img class="marco-convert" alt="" src="data:${image.mime};base64,${Buffer.from(image.data).toString('base64')}"></p>`)
          .join('\n'),
        stylesheets: ['img.marco-convert { display: block; max-width: 1600px; height: auto; }'],
        style,
        bodyEnd: [],
      });
      const session = await scope.browserSession();
      const pictures = await session.captureElements(await scope.writeTemp('images.html', page), 'img.marco-convert', 1700);
      convertible.forEach((image, index) => {
        const picture = pictures[index];
        if (picture) {
          result.set(image.src, {
            data: picture.data,
            type: 'png',
            width: picture.width,
            height: picture.height,
            svg: image.mime === 'image/svg+xml' ? image.data : undefined,
          });
        } else {
          warnings.push(vscode.l10n.t('This image could not be drawn and was left out of the DOCX file: {0}', image.src));
        }
      });
    } catch (error) {
      const sources = convertible.map((image) => image.src).join(', ');
      warnings.push(
        error instanceof BrowserNotAvailableError
          ? vscode.l10n.t('SVG and WebP images need a browser to be put into a DOCX file. None was found, so they were left out: {0}', sources)
          : vscode.l10n.t('These images could not be converted ({0}) and were left out of the DOCX file: {1}', errorMessage(error), sources),
      );
    }
    return result;
  }

  /** Draws each Mermaid diagram with the browser and returns the pictures in document order. */
  private async drawDiagrams(doc: PreparedDocument, tokens: Parameters<DocxModule['collectImageSources']>[0], scope: ExportScope, warnings: string[]) {
    const sources: string[] = [];
    walkTokens(tokens, (token) => {
      if (token.type === 'fence' && fenceKind(token.info, doc.options.markdown) === 'mermaid') {
        sources.push(token.content);
      }
    });
    if (sources.length === 0) {
      return [];
    }

    try {
      const loader = `<script src="${escapeHtml(pathToFileURL(this.assets.mermaidFile).href)}" data-marco-runtime></script>`;
      const page = buildHtmlDocument({
        title: doc.title,
        bodyHtml: sources.map((source) => `<div class="mermaid-diagram"><pre class="mermaid">${escapeHtml(source)}</pre></div>`).join('\n'),
        stylesheets: [await this.assets.theme('base')],
        style: doc.options.style,
        bodyEnd: mermaidElements(loader, doc.options.markdown.mermaidTheme),
      });
      const session = await scope.browserSession();
      const pictures = await session.captureElements(await scope.writeTemp('diagrams.html', page), '.mermaid > svg', 1000);
      return pictures.map((picture) => picture && { data: picture.data, type: 'png' as const, width: picture.width, height: picture.height });
    } catch (error) {
      warnings.push(
        error instanceof BrowserNotAvailableError
          ? vscode.l10n.t('No browser was found to draw the diagrams, so they were written as text.')
          : vscode.l10n.t('The diagrams could not be drawn ({0}), so they were written as text.', errorMessage(error)),
      );
      return [];
    }
  }

  private loadDocxModule(): DocxModule {
    // Built as dist/docx.js next to this file and loaded on first use (see esbuild.mjs).
    this.docxModule ??= require(path.join(__dirname, 'docx.js')) as DocxModule;
    return this.docxModule;
  }

  private async reportResult(outputs: string[], warnings: string[], settings: ConverterSettings, trigger: ExportTrigger): Promise<void> {
    if (warnings.length > 0) {
      this.log(warnings.map((warning) => `Warning: ${warning}`).join('\n'));
    }
    if (outputs.length === 0) {
      return;
    }
    this.log(outputs.map((file) => `Exported ${file}`).join('\n'));

    const names = outputs.map((file) => path.basename(file)).join(', ');

    if (trigger === 'save') {
      vscode.window.setStatusBarMessage(vscode.l10n.t('Exported {0}', names), 4000);
      return;
    }

    if (warnings.length > 0) {
      const showDetails = vscode.l10n.t('Show Details');
      vscode.window
        .showWarningMessage(vscode.l10n.t('Exported {0} with {1} warning(s).', names, warnings.length), showDetails)
        .then((choice) => choice === showDetails && this.channel().show());
    }

    if (settings.afterExport === 'open') {
      await vscode.env.openExternal(vscode.Uri.file(outputs[0]));
    } else if (settings.afterExport === 'notify' && warnings.length === 0) {
      const open = vscode.l10n.t('Open');
      const reveal = vscode.l10n.t('Show in Folder');
      const choice = await vscode.window.showInformationMessage(vscode.l10n.t('Exported {0}', names), open, reveal);
      if (choice === open) {
        await vscode.env.openExternal(vscode.Uri.file(outputs[0]));
      } else if (choice === reveal) {
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(outputs[0]));
      }
    }
  }

  private async reportError(error: unknown, fileName: string): Promise<void> {
    if (error instanceof BrowserNotAvailableError) {
      await showBrowserProblem(error.problem, error.preferred);
      return;
    }

    const message = errorMessage(error);
    this.log(`Error while exporting ${fileName}:\n${error instanceof Error && error.stack ? error.stack : message}`);

    const showDetails = vscode.l10n.t('Show Details');
    const choice = await vscode.window.showErrorMessage(vscode.l10n.t('Could not export {0}: {1}', fileName, message), showDetails);
    if (choice === showDetails) {
      this.channel().show();
    }
  }

  private channel(): vscode.OutputChannel {
    this.outputChannel ??= vscode.window.createOutputChannel(EXTENSION_TITLE);
    return this.outputChannel;
  }

  private log(text: string): void {
    this.channel().appendLine(`[${new Date().toLocaleTimeString()}] ${text}`);
  }
}

/** Formats used by the "Export (choose format)" command, with readable labels. */
/**
 * The font files of the families the document uses, grouped by family for Word.
 * Word embeds TrueType fonts only; other kinds are named, and work where installed.
 */
function wordFonts(fonts: LoadedFont[], style: StyleOptions, warnings: string[]): EmbeddedFont[] {
  const used = new Set([style.fontFamily, style.codeFontFamily].map((value) => firstFamily(value)).filter(Boolean));
  const result: EmbeddedFont[] = [];
  for (const family of used) {
    const faces = fonts.filter((font) => font.family.toLowerCase() === family.toLowerCase());
    if (faces.length === 0) {
      continue;
    }
    const truetype = faces.filter((font) => font.format === 'truetype');
    const face = (bold: boolean, italic: boolean) =>
      truetype
        .filter((font) => font.weight >= 600 === bold && (font.style === 'italic') === italic)
        .sort((a, b) => Math.abs(a.weight - (bold ? 700 : 400)) - Math.abs(b.weight - (bold ? 700 : 400)))[0]?.data;
    const regular = face(false, false) ?? truetype[0]?.data;
    if (!regular) {
      warnings.push(vscode.l10n.t('Word can only embed TrueType (.ttf) fonts, so "{0}" shows in the Word file only where it is installed.', faces[0].family));
      continue;
    }
    result.push({ name: faces[0].family, regular, bold: face(true, false), italic: face(false, true), boldItalic: face(true, true) });
  }
  return result;
}

function firstFamily(value: string): string {
  return (value.split(',')[0] ?? '').trim().replace(/^["']|["']$/g, '');
}

export function formatLabel(format: ExportFormat): string {
  return FORMAT_LABELS[format];
}

function imageProblemMessage(src: string, problem: string): string {
  switch (problem) {
    case 'unsupported':
      return vscode.l10n.t('Word cannot show this image type, so it was left out of the DOCX file: {0}', src);
    case 'remoteBlocked':
      return vscode.l10n.t('Remote images are blocked, so this image was left out of the DOCX file: {0}', src);
    case 'remoteFailed':
      return vscode.l10n.t('This image could not be downloaded and was left out of the DOCX file: {0}', src);
    default:
      return vscode.l10n.t('Image not found: {0}', src);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function writeOutput(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await withFriendlyWriteErrors(file, () => fs.writeFile(file, content, 'utf8'));
}

// On Windows a file that is open in a PDF viewer or in Word is locked. The raw error
// ("EBUSY: resource busy or locked") does not tell the user what to do.
async function withFriendlyWriteErrors(file: string, write: () => Promise<void>): Promise<void> {
  try {
    await write();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
      throw new Error(
        vscode.l10n.t('{0} cannot be written. If it is open in another program, close it and try again.', path.basename(file)),
      );
    }
    throw error;
  }
}
