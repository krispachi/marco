import { pathToFileURL } from 'node:url';
import type { Browser, Page, PDFOptions } from 'puppeteer-core';
import { supportsHeaderFooter, type BrowserInfo } from './detect';
import { pageSize } from '../render/paper';
import type { ImageOptions, PdfOptions } from '../types';

/** A picture of one element, with its size in CSS pixels. Undefined when it has no size. */
export type CapturedElement = { data: Uint8Array; width: number; height: number } | undefined;

export interface SessionOptions {
  timeoutMs: number;
  blockRemoteResources: boolean;
}

// Flags that keep a headless Chromium quiet and private: no first-run screens,
// no extensions, and no background traffic such as update checks or sync.
const CHROMIUM_ARGS = [
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-sync',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-default-apps',
  '--metrics-recording-only',
];

/**
 * A short-lived headless browser. It is started only for an export and closed
 * right after, so nothing keeps running in the background. Several files can be
 * rendered with one session, for example when PDF and PNG are exported together.
 */
export class BrowserSession {
  private constructor(
    private readonly browser: Browser,
    private readonly info: BrowserInfo,
    private readonly options: SessionOptions,
  ) {}

  static async launch(info: BrowserInfo, options: SessionOptions): Promise<BrowserSession> {
    const puppeteer = await import('puppeteer-core');
    const isFirefox = info.kind === 'firefox';
    const browser = await puppeteer.launch({
      executablePath: info.executablePath,
      browser: isFirefox ? 'firefox' : 'chrome',
      headless: true,
      timeout: options.timeoutMs,
      args: isFirefox ? [] : CHROMIUM_ARGS,
    });
    return new BrowserSession(browser, info, options);
  }

  async renderPdf(htmlFile: string, outputFile: string, pdf: PdfOptions): Promise<void> {
    await this.withPage(htmlFile, async (page) => {
      const headerFooter = pdf.displayHeaderFooter && supportsHeaderFooter(this.info.kind);
      const options: PDFOptions = {
        path: outputFile,
        // Width and height instead of a format name, so every paper size works.
        ...pageSize(pdf),
        landscape: false,
        margin: pdf.margin,
        printBackground: pdf.printBackground,
        displayHeaderFooter: headerFooter,
        preferCSSPageSize: false,
        timeout: this.options.timeoutMs,
      };
      if (headerFooter) {
        // Chromium prints its own default header (date and title) when a template is
        // empty, so an empty template is replaced by an empty element.
        options.headerTemplate = pdf.headerTemplate.trim() || '<span></span>';
        options.footerTemplate = pdf.footerTemplate.trim() || '<span></span>';
      }
      await page.pdf(options);
    });
  }

  async renderImage(htmlFile: string, outputFile: string, type: 'png' | 'jpeg', image: ImageOptions): Promise<void> {
    await this.withPage(htmlFile, async (page) => {
      // A full-page screenshot is never shorter than the viewport, so a small height
      // lets short documents produce short images.
      await page.setViewport({ width: Math.round(image.width), height: 100 });
      await page.screenshot({
        path: outputFile as `${string}.png`,
        type,
        fullPage: true,
        quality: type === 'jpeg' ? Math.round(image.quality) : undefined,
      });
    });
  }

  /**
   * Loads the page, lets its scripts finish (Mermaid diagrams), and returns the
   * resulting HTML without those scripts. Used to give exported HTML files
   * ready-made diagrams instead of a 5 MB script.
   */
  async renderStaticHtml(htmlFile: string): Promise<string> {
    let html = '';
    await this.withPage(htmlFile, async (page) => {
      html = await page.evaluate(() => {
        document.querySelectorAll('script[data-marco-runtime]').forEach((element) => element.remove());
        return document.documentElement.outerHTML;
      });
    });
    return `<!DOCTYPE html>\n${html}\n`;
  }

  /** Takes a picture of every element matching the selector, at twice the screen resolution. */
  async captureElements(htmlFile: string, selector: string, width: number): Promise<CapturedElement[]> {
    const captured: CapturedElement[] = [];
    await this.withPage(htmlFile, async (page) => {
      await page.setViewport({ width: Math.round(width), height: 600, deviceScaleFactor: 2 });
      for (const element of await page.$$(selector)) {
        const box = await element.boundingBox();
        if (!box || box.width < 1 || box.height < 1) {
          captured.push(undefined);
          continue;
        }
        const data = await element.screenshot({ type: 'png', omitBackground: false });
        captured.push({ data: new Uint8Array(data), width: box.width, height: box.height });
      }
    });
    return captured;
  }

  async close(): Promise<void> {
    try {
      await this.browser.close();
    } catch {
      // The browser may already be gone, for example after a crash. Nothing to clean up then.
    }
  }

  private async withPage(htmlFile: string, action: (page: Page) => Promise<void>): Promise<void> {
    const page = await this.browser.newPage();
    try {
      page.setDefaultTimeout(this.options.timeoutMs);
      if (this.options.blockRemoteResources) {
        await page.setRequestInterception(true);
        page.on('request', (request) => {
          if (/^(https?|wss?|ftp):/i.test(request.url())) {
            void request.abort();
          } else {
            void request.continue();
          }
        });
      }
      await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
      // Wait for diagrams (see mermaidElements) and web fonts, otherwise the page
      // could be printed half drawn or measured with a fallback font.
      await page.evaluate(async () => {
        await (window as unknown as { marcoReady?: Promise<void> }).marcoReady;
        await document.fonts.ready;
      });
      await action(page);
    } finally {
      await page.close().catch(() => undefined);
    }
  }
}
