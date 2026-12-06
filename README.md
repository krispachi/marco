# MD Converter

Convert Markdown to PDF, Word (DOCX), HTML, PNG and JPEG from inside VS Code, with full control over how the result looks.

- **Works offline.** Everything happens on your computer. The extension has no telemetry and sends nothing anywhere.
- **Looks right by default.** Sensible margins, clean typography, and code blocks whose background and text colors always match.
- **Easy to adjust.** Change fonts, colors, paper size, margins, header and footer from the live preview, the Settings UI, per document in front matter, or with your own CSS.
- **Math and diagrams.** KaTeX formulas (with chemistry via mhchem) and Mermaid diagrams. In Word, formulas become real, editable equations.
- **Light on resources.** A browser you already have is started hidden only while a file is exported, and closed right after. Math, diagram and Word code is loaded only when a document needs it.

> The name "MD Converter" is a working title and will change before the first release.

## Usage

Open a Markdown file, then use one of these:

- Click the preview button in the editor title bar, or run **MD Converter: Open Preview**. See [Live preview](#live-preview).
- Right-click in the editor or on a `.md` file in the Explorer and choose **Export Markdown**.
- Open the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on macOS) and run **MD Converter: Export to PDF** (or Word, HTML, PNG, JPEG).
- Run **MD Converter: Export (Choose Formats)** to export several formats at once.

Exported files are saved next to the Markdown file unless you set `mdConverter.outputDirectory`. Several files selected in the Explorer can be exported together.

The right-click menu can be hidden per location with `mdConverter.contextMenu.editor`, `mdConverter.contextMenu.explorer` and `mdConverter.contextMenu.editorTab`. The commands stay available in the Command Palette.

To export every time you save, turn on `mdConverter.convertOnSave` and pick the formats in `mdConverter.convertOnSaveFormats`.

## Requirements

VS Code 1.90 or newer.

PDF and image export use a browser that is already installed:
Google Chrome, Microsoft Edge, Brave, Chromium, Vivaldi or Firefox.

- **Windows:** Microsoft Edge is part of Windows, so it usually works without installing anything.
- **macOS:** install Chrome or Edge in the Applications folder.
- **Linux:** install Chromium or Chrome, for example `sudo apt install chromium`.

The first supported browser found is used. Run **MD Converter: Select Browser** to choose a specific one or point to an executable.

Firefox works, but it cannot print the custom PDF header and footer.

Word (DOCX) and HTML export do not need a browser. If one is available, HTML export uses it to draw Mermaid diagrams into the file.

## Live preview

**MD Converter: Open Preview** shows the document beside the editor, laid out on the selected paper size, and updates as you type.

- The toolbar changes the theme, fonts, sizes, spacing, colors, code theme, paper size, orientation and margins. Changes are a draft that applies only to the preview and to exports started from it.
- **Save** stores the draft in your user or workspace settings. **Discard** drops it.
- The preview follows the editor's scroll position. Double-click the preview to jump to that line in the editor.
- Hide the title bar button with `mdConverter.previewButton`.

## Styling

All style settings are under **Settings > Extensions > MD Converter**. Empty values fall back to the theme.

| Setting | Example | Purpose |
|---|---|---|
| `mdConverter.style.theme` | `github` | Base look: `github`, `academic` (serif and justified, like a paper), `minimal`, or `none` for only minimal print styles. |
| `mdConverter.style.fontFamily` | `Georgia, serif` | Text font |
| `mdConverter.style.fontSize` | `11pt` | Base text size |
| `mdConverter.style.lineHeight` | `1.15` | Line height (Word default) |
| `mdConverter.style.paragraphSpacing` | `8pt` | Space after paragraphs (Word default) |
| `mdConverter.style.textColor` | `#1f2328` | Body text color |
| `mdConverter.style.headingColor` | `#0b3d91` | Heading color |
| `mdConverter.style.linkColor` | `#c2185b` | Link color |
| `mdConverter.style.codeTheme` | `github-dark` | Code block colors, any [Shiki theme](https://shiki.style/themes) |
| `mdConverter.style.customCss` | `h1 { text-align: center; }` | Small CSS tweaks |
| `mdConverter.style.stylesheets` | `["styles/report.css"]` | Your own CSS files |

The themes use CSS variables, so a custom stylesheet can change them without rewriting rules:

```css
:root {
  --doc-font-family: "Times New Roman", serif;
  --doc-link-color: #004d40;
  --doc-border-color: #cccccc;
}
```

## PDF options

| Setting | Default |
|---|---|
| `mdConverter.pdf.format` | `A4` (also A3, A5, Letter, Legal, Tabloid) |
| `mdConverter.pdf.landscape` | `false` |
| `mdConverter.pdf.margin` | `2.54cm` on every side, like Microsoft Word |
| `mdConverter.pdf.displayHeaderFooter` | `true` |
| `mdConverter.pdf.headerTemplate` | Document title |
| `mdConverter.pdf.footerTemplate` | Page number and total pages |

Header and footer templates are HTML. These elements are filled in automatically:
`<span class="title"></span>`, `<span class="date"></span>`, `<span class="pageNumber"></span>`, `<span class="totalPages"></span>`.
Give the template a font size, because the default is tiny.

Start a new page anywhere with:

```markdown
<!-- pagebreak -->
```

## Word (DOCX)

Word files are built directly from the Markdown, so they contain real Word headings, lists, tables, footnotes and styles that you can keep editing. Theme, fonts, colors, paper size and margins follow the same settings as PDF.

| Setting | Default | Purpose |
|---|---|---|
| `mdConverter.docx.math` | `equation` | `equation` makes native Word equations. `text` keeps the LaTeX source as text. |
| `mdConverter.docx.mermaid` | `text` | `text` keeps the diagram source as a code block. `image` draws the diagram, which needs a browser. |
| `mdConverter.docx.header` | `{title}` | Header text |
| `mdConverter.docx.footer` | `{page} / {pages}` | Footer text |

Header and footer accept `{title}`, `{page}`, `{pages}` and `{date}`.

PNG, JPEG, GIF and BMP images are embedded. SVG and WebP images are replaced by their alternative text.

## Math, diagrams and table of contents

Math uses KaTeX. Write `$...$` or `\(...\)` inline, and `$$...$$`, `\[...\]` or a `math` code block for display formulas. Chemistry works with `\ce{...}` (mhchem). Define your own macros in `mdConverter.markdown.mathMacros`, for example `{ "\\RR": "\\mathbb{R}" }`. Prices such as `$5 and $10` are not treated as math, because a closing `$` followed by a digit does not end a formula.

Mermaid diagrams go in a `mermaid` code block. Choose their look with `mdConverter.markdown.mermaidTheme`.

Put `[[toc]]` on its own line to insert a table of contents. `mdConverter.markdown.tocMinLevel` and `mdConverter.markdown.tocMaxLevel` choose the heading levels (1 to 3 by default).

Turn math or Mermaid off with `mdConverter.markdown.math` and `mdConverter.markdown.mermaid`.

## HTML

Exported HTML is a single file with its styles and math fonts included. Turn on `mdConverter.html.embedImages` to put local images into the file as well, so it can be sent on its own.

## Per-document settings

Front matter at the top of a file overrides the `style`, `pdf`, `image`, `markdown`, `html` and `docx` settings for that file only. `title` is used for the document title and the header.

```markdown
---
title: Quarterly Report
pdf:
  format: Letter
  landscape: true
  margin:
    top: 25mm
style:
  fontFamily: Georgia, serif
  linkColor: "#0055aa"
  codeTheme: one-dark-pro
---
```

## Supported Markdown

CommonMark plus the common extensions:
tables, task lists, strikethrough, autolinks, footnotes, emoji shortcodes, GitHub alerts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`), heading anchors, math, Mermaid diagrams, a table of contents and raw HTML.
Code blocks are highlighted for all languages supported by Shiki.

## Settings backup and removal

- **MD Converter: Export Settings** saves this extension's settings to a JSON file. Only configuration is saved, never document content. The browser path is left out because it differs between computers.
- **MD Converter: Import Settings** loads such a file, on any operating system. You can merge it with your current settings or replace them.
- **MD Converter: Remove All Extension Data** resets every setting of this extension and deletes its stored data. Other settings and your files are not touched. Run it before uninstalling if you want a clean removal; otherwise your settings are kept for the next install.

## Privacy

The extension does not collect, store or send any data. Documents are rendered locally. The browser used for export is started with background networking, sync and extensions turned off. Images from the internet referenced in your document are loaded as usual; turn on `mdConverter.browser.blockRemoteResources` to block them so an export makes no network requests at all. This also applies to Word export.

## Limitations

- VS Code for the Web (vscode.dev) is not supported yet.
- In remote sessions (WSL, SSH, containers), the browser must be installed on the remote machine.
- Word export does not include SVG or WebP images, and its table of contents has no page numbers.
- The preview does not show page breaks, header or footer; the exported PDF does.
- Chromium installed as a Snap package on Linux may not be able to read temporary files. Use a non-Snap Chromium or Chrome if exporting fails.

## Development

```bash
npm install
npm run compile     # build into dist/
npm run watch       # rebuild on change
npm run typecheck   # TypeScript checks
npm test            # unit tests
npm run package     # create a .vsix file
```

Press `F5` in VS Code to start a development window with the extension loaded.

## License

MIT. See the LICENSE file.
