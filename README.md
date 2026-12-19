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
- Run **Marco: Review and Export to PDF...** to adjust the PDF before exporting it. See [Review before a PDF export](#review-before-a-pdf-export).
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
- Zoom with the - and + buttons, the zoom list, Ctrl+scroll (or pinch), Ctrl+= and Ctrl+-; Ctrl+0 goes back to 100%.
- Size fields take any value, such as `10.5pt`, `1.3` or `18mm`; their lists only offer suggestions. A number alone means points for text sizes, centimeters for margins and millimeters for the paper.
- Margins are set per side, or with a preset: Normal, Narrow, Moderate, Wide, and a thesis layout (4 cm top and left, 3 cm right and bottom).
- **Add font file...** uses a font file (`.ttf`, `.otf`, `.woff`, `.woff2`) even when the font is not installed. See [Fonts](#fonts).
- **Save** stores the draft in your user or workspace settings. **Discard** drops it.
- The preview and the editor follow each other's scroll position. Double-click the preview to jump to that line in the editor.
- Red dashed lines show where the PDF pages will probably end, and the toolbar shows about how many pages it will have. The browser decides the exact breaks when exporting, so treat them as a close guess. Turn them off with **Page breaks** in the toolbar.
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
- A block of HTML on its own, such as `<p align="center"><img src="logo.svg" width="96"></p>`, is drawn as in the exports. Click it to edit its source below it. Scripts, frames and forms are not drawn. A loose tag inside a line, such as `<b>` around a word, stays visible as source.
- Click a link to edit its address, open it or remove it. Ctrl+K (Cmd+K on macOS) links the selected text.
- The footnote button adds a numbered footnote and moves to its note at the end. Hover a footnote number to read the note; click it to go there.
- A `[[toc]]` line shows the table of contents it will become, updated as you type. Click an entry to go to the heading.
- The **?** button lists the keyboard shortcuts; the toolbar tooltips show them too.
- Zoom with the - and + buttons in the toolbar, Ctrl+scroll, Ctrl+= and Ctrl+-; Ctrl+0 goes back to 100%. Each editor keeps its zoom. By default the text wraps to the window like a zoomed web page; set `marco.editor.zoomMode` to `page` to zoom the whole page like the preview and scroll sideways.
- Ctrl+F (Cmd+F on macOS) finds text in the document and Ctrl+H replaces it, one match at a time or all at once, with an option to match case.
- Drag the corner handle of an image to resize it. Markdown cannot store a size, so a resized image is written as an HTML tag, `<img src="photo.png" alt="Photo" width="320">`, which PDF, Word, HTML and the preview all follow. Double-click the handle to go back to the normal size and a plain Markdown image.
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
| `marco.style.codeTheme` | `github-dark` | Code block colors, any [Shiki theme](https://shiki.style/themes). Themes with a white background get the page theme's light gray instead, so code blocks stand out |
| `marco.style.customCss` | `h1 { text-align: center; }` | Small CSS tweaks |
| `marco.style.stylesheets` | `["styles/report.css"]` | Your own CSS files |
| `marco.style.fontFiles` | `["${workspaceFolder}/fonts/Inter.ttf"]` | Font files to use, see [Fonts](#fonts) |

The themes use CSS variables, so a custom stylesheet can change them without rewriting rules:

```css
:root {
  --doc-font-family: "Times New Roman", serif;
  --doc-link-color: #004d40;
  --doc-border-color: #cccccc;
}
```

### Fonts

Any font installed on your computer can be named in `marco.style.fontFamily`. To use a font that is not installed, or to make sure a document looks the same on other computers, add its files to `marco.style.fontFiles`, or click **Add font file...** in the preview's Customize panel and save.

- The family name is read from each file, so `Inter-Regular.ttf` and `Inter-Bold.ttf` both become the family `Inter`, with their own weights.
- The fonts are embedded in PDF and HTML files. Word files embed TrueType (`.ttf`) fonts; other kinds are only named there and show where installed.
- Relative paths are looked up next to the Markdown file, then in the workspace folder. Files added inside the workspace are saved as `${workspaceFolder}/...`, so the setting works on other computers too.

## PDF options

| Setting | Default |
|---|---|
| `marco.pdf.reviewBeforeExport` | `false` (see [Review before a PDF export](#review-before-a-pdf-export)) |
| `marco.pdf.format` | `A4` (also A3, A5, A6, B4, B5, F4 215 x 330 mm, Letter, Legal, Executive, Tabloid, or `Custom`) |
| `marco.pdf.width`, `marco.pdf.height` | `210mm`, `297mm` (used when the format is `Custom`) |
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

### Review before a PDF export

Sometimes a PDF needs a small fix that should not go into the Markdown file, such as a page break before a table or a narrower margin. **Marco: Review and Export to PDF...** opens a panel with:

- A copy of the Markdown text on the left. Edit it, or place the cursor and click **Insert page break**. The file itself is not changed.
- The pages on the right, with the probable page ends and the page count. Double-click the pages to select that line in the text.
- **Customize** for the paper size, orientation, margins, header and footer, fonts and colors, for this export only. Save them to your settings if you want to keep them.
- **Export PDF** (or Ctrl+Enter) writes the PDF. The panel stays open, so you can adjust and export again.

To show this panel every time a PDF is exported by hand (from the command, the menus, the preview or the visual editor), check **Show before every PDF export** in the panel or turn on `marco.pdf.reviewBeforeExport`. Exports made on save never show it.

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
- The preview shows page breaks as a close guess, and no header or footer; the exported PDF has the exact pages.
- The visual editor draws only whole HTML blocks; loose tags inside a line are shown as source.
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
