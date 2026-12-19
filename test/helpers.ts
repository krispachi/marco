import type { DocumentOptions } from '../src/types';

/** The same defaults as package.json, for tests that run without VS Code. */
export function defaultDocumentOptions(): DocumentOptions {
  return {
    style: {
      theme: 'github',
      fontFamily: '',
      fontSize: '',
      lineHeight: '',
      paragraphSpacing: '',
      textColor: '',
      headingColor: '',
      linkColor: '',
      codeFontFamily: '',
      codeFontSize: '',
      codeTheme: 'github-light',
      customCss: '',
      stylesheets: [],
      fontFiles: [],
    },
    pdf: {
      format: 'A4',
      width: '210mm',
      height: '297mm',
      landscape: false,
      margin: { top: '2.54cm', right: '2.54cm', bottom: '2.54cm', left: '2.54cm' },
      printBackground: true,
      displayHeaderFooter: false,
      headerTemplate: '',
      footerTemplate: '',
    },
    image: { width: 900, quality: 90 },
    markdown: {
      breaks: false,
      typographer: false,
      emoji: true,
      math: true,
      mathMacros: {},
      mermaid: true,
      mermaidTheme: 'default',
      tocMinLevel: 1,
      tocMaxLevel: 3,
    },
    html: { embedImages: false },
    docx: { math: 'equation', mermaid: 'text', header: '{title}', footer: '{page} / {pages}' },
  };
}
