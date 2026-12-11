# Marco: Markdown Converter

Convert Markdown to PDF, Word (DOCX), HTML, PNG and JPEG from inside VS Code, with full control over how the result looks.

- **Works offline.** Everything happens on your computer. The extension has no telemetry and sends nothing anywhere.
- **Looks right by default.** Sensible margins, clean typography, and code blocks whose background and text colors always match.
- **Easy to adjust.** Change fonts, colors, paper size, margins, header and footer from the live preview, the Settings UI, per document in front matter, or with your own CSS.
- **Edit visually.** A WYSIWYG editor for Markdown files, next to the normal text editor, with drawn formulas and diagrams.
- **Math and diagrams.** KaTeX formulas (with chemistry via mhchem) and Mermaid diagrams. In Word, formulas become real, editable equations.
- **Light on resources.** A browser you already have is started hidden only while a file is exported, and closed right after. Math, diagram and Word code is loaded only when a document needs it.

## Usage

Open a Markdown file, then use one of these:

- Click the preview button in the editor title bar, or run **Marco: Open Preview**. See [Live preview](#live-preview).
- Click the edit button in the editor title bar, or run **Marco: Open in Visual Editor**. See [Visual editor](#visual-editor).
- Right-click in the editor or on a `.md` file in the Explorer and choose **Export Markdown**.
- Open the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on macOS) and run **Marco: Export to PDF** (or Word, HTML, PNG, JPEG).
- Run **Marco: Export (Choose Formats)** to export several formats at once.

Exported files are saved next to the Markdown file unless you set `marco.outputDirectory`. Several files selected in the Explorer can be exported together.

The right-click menu can be hidden per location with `marco.contextMenu.editor`, `marco.contextMenu.explorer` and `marco.contextMenu.editorTab`. The commands stay available in the Command Palette.

To export every time you save, turn on `marco.convertOnSave` and pick the formats in `marco.convertOnSaveFormats`.

## Requirements

VS Code 1.90 or newer.

PDF and image export use a browser that is already installed:
Google Chrome, Microsoft Edge, Brave, Chromium, Vivaldi or Firefox.

- **Windows:** Microsoft Edge is part of Windows, so it usually works without installing anything.
- **macOS:** install Chrome or Edge in the Applications folder.
- **Linux:** install Chromium or Chrome, for example `sudo apt install chromium`.

The first supported browser found is used. Run **Marco: Select Browser** to choose a specific one or point to an executable.

Firefox works, but it cannot print the custom PDF header and footer.

Word (DOCX) and HTML export do not need a browser. If one is available, HTML export uses it to draw Mermaid diagrams into the file.

## Live preview

**Marco: Open Preview** shows the document beside the editor, laid out on the selected paper size, and updates as you type.

- The toolbar changes the theme, fonts, sizes, spacing, colors, code theme, paper size, orientation and margins. Changes are a draft that applies only to the preview and to exports started from it.
- **Save** stores the draft in your user or workspace settings. **Discard** drops it.
- The preview and the editor follow each other's scroll position. Double-click the preview to jump to that line in the editor.
- Hide the title bar button with `marco.previewButton`.

## Visual editor

**Marco: Open in Visual Editor** opens a Markdown file as a formatted page that you edit directly, like a word processor. You can also right-click a file and choose **Open With... > Marco Visual Editor**. The normal text editor stays the default.

- Type as usual, or use the toolbar for headings, bold, italic, strikethrough, inline code, links, formulas, lists, task lists, quotes, code blocks, tables, images and lines. Markdown shortcuts work too, for example `# ` for a heading, `- ` for a list or `$x^2$` for a formula.
- Type `/` at the start of a line (or after a space) for a menu of blocks: headings, lists, quotes, alerts, code, formulas, footnotes, Mermaid diagrams, tables, images, a table of contents and page breaks. Keep typing to filter, then press Enter.
- Select text to get a small bar for bold, italic, strikethrough, code, links and turning the text into a formula.
- Formulas are drawn with KaTeX, using your macros. Click an inline formula to edit it in a small box; click a display formula or a Mermaid diagram to show its source above the drawing.
- GitHub alerts (`> [!NOTE]` and the others) are shown as colored boxes. Click the marker to change the type.
- In a table, a bar above it adds, removes, moves and duplicates rows and columns, sorts the rows by a column, aligns the column and deletes the table. Markdown tables cannot hold merged cells or column widths, so those are not offered.
- Code blocks have a field for their language and are colored with the document's code theme.
- Click a link to edit its address, open it or remove it. Ctrl+K (Cmd+K on macOS) links the selected text.
- The footnote button adds a numbered footnote and moves to its note at the end. Hover a footnote number to read the note; click it to go there.
- A `[[toc]]` line shows the table of contents it will become, updated as you type. Click an entry to go to the heading.
- The **?** button lists the keyboard shortcuts; the toolbar tooltips show them too. Ctrl+F finds text on the page. To replace text, use Find and Replace in the Markdown source.
- Paste or drop an image file to save it in an `images` folder next to the document and insert it. Choose the folder with `marco.editor.imageFolder`. Files dragged from the Explorer (hold Shift while dropping) are linked where they are.
- It edits the same file as the text editor. Saving, undo and redo work as usual, and both editors stay in sync when open side by side.
- Only the parts you change are rewritten. The rest of the file keeps its exact formatting.
- The page uses the document's theme and styles. The toolbar also opens the source, the preview and the exports.
- Front matter is edited at the top: title and author fields, and the full text below them. Hover above the first line to add front matter to a file that has none.
- To always open Markdown files in the visual editor, right-click a file, choose **Open With...** and then **Configure default editor for '*.md'...**.
- Ctrl+click (Cmd+click on macOS) opens a link.
- Hide the title bar button with `marco.editorButton`.

## Styling

All style settings are under **Settings > Extensions > Marco**. Empty values fall back to the theme.

| Setting | Example | Purpose |
|---|---|---|
| `marco.style.theme` | `github` | Base look: `github`, `academic` (serif and justified, like a paper), `minimal`, or `none` for only minimal print styles. |
| `marco.style.fontFamily` | `Georgia, serif` | Text font |
| `marco.style.fontSize` | `11pt` | Base text size |
| `marco.style.lineHeight` | `1.15` | Line height (Word default) |
| `marco.style.paragraphSpacing` | `8pt` | Space after paragraphs (Word default) |
| `marco.style.textColor` | `#1f2328` | Body text color |
| `marco.style.headingColor` | `#0b3d91` | Heading color |
| `marco.style.linkColor` | `#c2185b` | Link color |
| `marco.style.codeTheme` | `github-dark` | Code block colors, any [Shiki theme](https://shiki.style/themes) |
| `marco.style.customCss` | `h1 { text-align: center; }` | Small CSS tweaks |
| `marco.style.stylesheets` | `["styles/report.css"]` | Your own CSS files |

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
| `marco.pdf.format` | `A4` (also A3, A5, Letter, Legal, Tabloid) |
| `marco.pdf.landscape` | `false` |
| `marco.pdf.margin` | `2.54cm` on every side, like Microsoft Word |
| `marco.pdf.displayHeaderFooter` | `false` (no header or footer) |
| `marco.pdf.headerTemplate` | Document title |
| `marco.pdf.footerTemplate` | Page number and total pages |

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
| `marco.docx.math` | `equation` | `equation` makes native Word equations. `text` keeps the LaTeX source as text. |
| `marco.docx.mermaid` | `text` | `text` keeps the diagram source as a code block. `image` draws the diagram, which needs a browser. |
| `marco.docx.header` | empty (none) | Header text, for example `{title}` |
| `marco.docx.footer` | empty (none) | Footer text, for example `{page} / {pages}` |

Header and footer accept `{title}`, `{page}`, `{pages}` and `{date}`.

PNG, JPEG, GIF and BMP images are embedded. SVG and WebP images are drawn with the browser (like PDF export) and embedded as pictures; SVG files are kept as well, so newer Word versions show them sharp. Without a browser they are replaced by their alternative text.

## Math, diagrams and table of contents

Math uses KaTeX. Write `$...$` or `\(...\)` inline, and `$$...$$`, `\[...\]` or a `math` code block for display formulas. Chemistry works with `\ce{...}` (mhchem). Define your own macros in `marco.markdown.mathMacros`, for example `{ "\\RR": "\\mathbb{R}" }`. Prices such as `$5 and $10` are not treated as math, because a closing `$` followed by a digit does not end a formula.

Mermaid diagrams go in a `mermaid` code block. Choose their look with `marco.markdown.mermaidTheme`.

Put `[[toc]]` on its own line to insert a table of contents. `marco.markdown.tocMinLevel` and `marco.markdown.tocMaxLevel` choose the heading levels (1 to 3 by default).

Turn math or Mermaid off with `marco.markdown.math` and `marco.markdown.mermaid`.

## HTML

Exported HTML is a single file with its styles and math fonts included. Turn on `marco.html.embedImages` to put local images into the file as well, so it can be sent on its own.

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

For safety, `style.stylesheets` in front matter only reads files inside the document's folder or workspace, and only in a trusted workspace.

## Supported Markdown

CommonMark plus the common extensions:
tables, task lists, strikethrough, autolinks, footnotes, emoji shortcodes, GitHub alerts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`), heading anchors, math, Mermaid diagrams, a table of contents and raw HTML.
Code blocks are highlighted for all languages supported by Shiki.

## Settings backup and removal

- **Marco: Export Settings** saves this extension's settings to a JSON file. Only configuration is saved, never document content. The browser path is left out because it differs between computers.
- **Marco: Import Settings** loads such a file, on any operating system. You can merge it with your current settings or replace them.
- **Marco: Remove All Extension Data** resets every setting of this extension and deletes its stored data. Other settings and your files are not touched. Run it before uninstalling if you want a clean removal; otherwise your settings are kept for the next install.

## Languages

The commands, settings and messages are available in English and Indonesian. They follow the display language of VS Code (**Configure Display Language**; Indonesian needs the Indonesian language pack).

## Privacy

The extension does not collect, store or send any data. Documents are rendered locally. The browser used for export is started with background networking, sync and extensions turned off. Images from the internet referenced in your document are loaded as usual; turn on `marco.browser.blockRemoteResources` to block them so an export makes no network requests at all. This also applies to Word export.

## Limitations

- VS Code for the Web (vscode.dev) is not supported yet.
- In remote sessions (WSL, SSH, containers), the browser must be installed on the remote machine.
- Word export needs a browser for SVG and WebP images, and its table of contents has no page numbers.
- The preview does not show page breaks, header or footer; the exported PDF does.
- The visual editor shows raw HTML as text, and it cannot resize images.
- Chromium installed as a Snap package on Linux may not be able to read temporary files. Use a non-Snap Chromium or Chrome if exporting fails.

<br />

|    |    |    |
| :- | :- | :- |
|    |    |    |
|    |    |    |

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
