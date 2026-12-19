# Changelog

## 0.2.1 (2026-12-20)

- Fixed the README for the VS Code Marketplace.

## 0.2.0 (2026-12-20)

- Review before a PDF export: a panel with a copy of the text and the page settings, for adjustments that apply to that export only. Opened with **Marco: Review and Export to PDF...**, or before every PDF export with `marco.pdf.reviewBeforeExport`.
- The preview shows where the PDF pages will probably end, and about how many pages it will have.
- Visual editor: resize images by dragging their corner. A resized image is written as `<img ... width="...">`, which every export follows.
- Visual editor: find and replace (Ctrl+F, Ctrl+H), with match case.
- Visual editor: blocks of HTML (for example a centered logo in `<p align="center">`) are drawn instead of shown as source; click to edit them.
- Code blocks with a white code theme (such as the default `github-light`) get the page theme's light gray background in the editor, preview, PDF, HTML and Word, instead of looking unboxed.
- Font files: use fonts that are not installed (`marco.style.fontFiles`, or **Add font file...** in the preview). They are embedded in PDF and HTML, and TrueType fonts in Word.
- Zoom in the preview (up to 500%) and in the visual editor (up to 300%): - and + buttons, Ctrl+scroll, Ctrl+= / Ctrl+- / Ctrl+0. The editor wraps the zoomed text to the window, or zooms the whole page with `marco.editor.zoomMode: page`.
- More paper sizes: A6, B4, B5, F4 (215 x 330 mm), Executive, and a custom width and height.
- Margins per side in the preview, with presets (Normal, Narrow, Moderate, Wide, thesis 4-3-3-4 cm).
- Size fields in the preview say that they take any value; a number alone gets a unit (points, centimeters for margins, millimeters for the paper).
- Visual editor: the text cursor shows again in the HTML source box.
- Simple `<img>` tags are treated like Markdown images in every export: embedded in HTML, moved with the output folder, and placed in Word with their size.

## 0.1.0 (2026-12-11)

First working version.

- Export Markdown to PDF, Word (DOCX), HTML, PNG and JPEG.
- Visual (WYSIWYG) editor for Markdown files that keeps the formatting of untouched parts, with drawn formulas and Mermaid diagrams, GitHub alert boxes, a `/` block menu, a formatting bar for selected text, table tools (move, duplicate and sort rows and columns), colored code blocks with a language field, a link bar, footnotes, a live table of contents, title and author fields for front matter, a list of keyboard shortcuts, and pasting or dropping images.
- Live preview on the selected paper size, with a toolbar to adjust the look and save it to settings. Scrolling is synced both ways with the text editor.
- Word export with native headings, lists, tables, footnotes, header and footer, and editable equations. SVG and WebP images are included when a browser is available.
- Math with KaTeX, including mhchem chemistry and custom macros.
- Mermaid diagrams, drawn in PDF, images and HTML; as text or images in Word.
- Table of contents with `[[toc]]`.
- Academic and minimal themes.
- Option to embed local images in exported HTML.
- GitHub-like theme, with fonts, colors and sizes adjustable from the settings.
- Code highlighting with any Shiki theme. Background and text colors always match.
- PDF paper size, orientation, margins, header and footer with page numbers.
- Per-document overrides in front matter.
- Page breaks with `<!-- pagebreak -->`.
- Uses an installed browser: Chrome, Edge, Brave, Chromium, Vivaldi or Firefox.
- Export on save.
- Export, import and reset of the extension's settings.
- English and Indonesian interface.
