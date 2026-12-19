// Shared types. This file must not import 'vscode' so that the rendering code
// can be unit tested with plain Node.

export type ExportFormat = 'pdf' | 'html' | 'docx' | 'png' | 'jpeg';

export type BrowserKind = 'chrome' | 'edge' | 'brave' | 'chromium' | 'vivaldi' | 'firefox';

export type PaperFormat = 'A3' | 'A4' | 'A5' | 'A6' | 'B4' | 'B5' | 'F4' | 'Letter' | 'Legal' | 'Executive' | 'Tabloid' | 'Custom';

export type ThemeName = 'github' | 'academic' | 'minimal' | 'none';

export type MermaidTheme = 'default' | 'neutral' | 'forest' | 'dark' | 'base';

export interface PageMargin {
  top: string;
  right: string;
  bottom: string;
  left: string;
}

export interface StyleOptions {
  theme: ThemeName;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  paragraphSpacing: string;
  textColor: string;
  headingColor: string;
  linkColor: string;
  codeFontFamily: string;
  codeFontSize: string;
  codeTheme: string;
  customCss: string;
  stylesheets: string[];
  /** Font files (.ttf, .otf, .woff, .woff2) embedded in the documents. */
  fontFiles: string[];
}

export interface PdfOptions {
  format: PaperFormat;
  /** Paper size when the format is "Custom", as CSS lengths such as "21cm". */
  width: string;
  height: string;
  landscape: boolean;
  margin: PageMargin;
  printBackground: boolean;
  displayHeaderFooter: boolean;
  headerTemplate: string;
  footerTemplate: string;
}

export interface ImageOptions {
  width: number;
  quality: number;
}

export interface MarkdownOptions {
  breaks: boolean;
  typographer: boolean;
  emoji: boolean;
  math: boolean;
  mathMacros: Record<string, string>;
  mermaid: boolean;
  mermaidTheme: MermaidTheme;
  tocMinLevel: number;
  tocMaxLevel: number;
}

export interface HtmlOptions {
  embedImages: boolean;
}

export interface DocxOptions {
  /** "equation" writes native Word equations, "text" writes the LaTeX source in the code font. */
  math: 'equation' | 'text';
  /** "text" writes the diagram source in the code font, "image" draws it with the browser. */
  mermaid: 'text' | 'image';
  header: string;
  footer: string;
}

export interface BrowserOptions {
  preferred: 'auto' | BrowserKind;
  executablePath: string;
  blockRemoteResources: boolean;
  timeout: number;
}

/** Everything that influences how a single document is converted. */
export interface DocumentOptions {
  style: StyleOptions;
  pdf: PdfOptions;
  image: ImageOptions;
  markdown: MarkdownOptions;
  html: HtmlOptions;
  docx: DocxOptions;
}

export interface ConverterSettings extends DocumentOptions {
  outputDirectory: string;
  afterExport: 'notify' | 'open' | 'nothing';
  convertOnSave: boolean;
  convertOnSaveFormats: ExportFormat[];
  browser: BrowserOptions;
}
