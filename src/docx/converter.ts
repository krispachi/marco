import {
  AlignmentType,
  Bookmark,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  HeadingLevel,
  ImageRun,
  ImportedXmlComponent,
  InternalHyperlink,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
  type IBorderOptions,
  type ILevelsOptions,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx';
import type { Token } from 'markdown-it';
import type { CodeHighlighter } from '../markdown/highlighter';
import { sizeInPixels } from '../markdown/imgTag';
import { headingEntries, plainText } from '../markdown/toc';
import { fenceKind } from '../markdown/tokens';
import { languageFromInfo } from '../markdown/highlighter';
import { pageSize } from '../render/paper';
import type { DocumentOptions } from '../types';
import type { DocxImage } from './images';
import type { MathConverter } from './math';
import { ALERT_COLORS, docxTheme, type DocxTheme } from './theme';
import { firstFontFamily, lengthToPt, lineSpacing, parseColor, ptToTwips, type LineSpacing } from './units';

export interface DocxInput {
  tokens: Token[];
  title: string;
  options: DocumentOptions;
  highlighter: CodeHighlighter;
  /** Images by their src, as loaded by loadImages(). Missing ones are written as text. */
  images: Map<string, DocxImage>;
  /** Pictures of the Mermaid diagrams in document order, when they are drawn as images. */
  diagrams: Array<DocxImage | undefined>;
  /** Converts LaTeX to Word equations. Without it, formulas are written as LaTeX text. */
  math?: MathConverter;
  /** TrueType fonts to embed, so the file looks the same where they are not installed. */
  fonts?: EmbeddedFont[];
}

export interface EmbeddedFont {
  name: string;
  regular: Uint8Array;
  bold?: Uint8Array;
  italic?: Uint8Array;
  boldItalic?: Uint8Array;
}

/** Things worth telling the user about; the caller turns them into messages. */
export type DocxNotice =
  | { kind: 'htmlSimplified' }
  | { kind: 'mathAsText'; latex: string }
  | { kind: 'invalidColor'; setting: string; value: string };

export interface DocxResult {
  data: Uint8Array;
  notices: DocxNotice[];
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type ParagraphSpec = Mutable<IParagraphOptions> & { children: ParagraphChild[] };
type Block = { paragraph: ParagraphSpec } | { table: Table } | { pageBreak: true };

interface ListItemState {
  reference: string;
  level: number;
  /** Left indent of the item's text in twips; the bullet hangs before it. */
  left: number;
  /** True until the item's first paragraph, which carries the bullet or number, is written. */
  pending: boolean;
  task?: 'checked' | 'unchecked';
}

interface BlockContext {
  /** Left indent in twips. */
  indent: number;
  listDepth: number;
  item?: ListItemState;
  quoteColor?: string;
  textColor?: string;
  inTable?: boolean;
  compact?: boolean;
}

interface RunStyle {
  bold: number;
  italics: number;
  strike: number;
  underline: number;
  superScript: number;
  subScript: number;
  highlight: number;
  code: number;
  link: boolean;
  color?: string;
}

const LIST_STEP = 440; // about 2em at 11pt, like the HTML themes
const LIST_HANGING = 300;
const TWIPS_PER_PIXEL = 15; // at 96 pixels per inch
const BULLETS = ['•', '◦', '▪'];
const ORDERED_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];
const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];
// Characters that are not allowed in XML and would make Word refuse the file.
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

/** Converts parsed Markdown into a Word document. */
export async function buildDocx(input: DocxInput): Promise<DocxResult> {
  return new DocxBuilder(input).build();
}

class DocxBuilder {
  private pos = 0;
  private readonly tokens: Token[];
  private readonly theme: DocxTheme;
  private readonly notices: DocxNotice[] = [];
  private readonly bookmarks = new Map<string, string>();
  private readonly footnotes: Record<number, { children: Paragraph[] }> = {};
  private readonly numbering: Array<{ reference: string; levels: ILevelsOptions[] }> = [];
  private diagramIndex = 0;
  private htmlNoticeGiven = false;

  // Resolved look of the document.
  private readonly font: string;
  private readonly codeFont: string;
  private readonly sizePt: number;
  private readonly codeSize: number;
  private readonly line: LineSpacing;
  private readonly paragraphAfter: number;
  private readonly colors: DocxTheme['colors'];
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly margins: { top: number; right: number; bottom: number; left: number };
  private readonly contentWidth: number;

  constructor(private readonly input: DocxInput) {
    this.tokens = input.tokens;
    const { style, pdf } = input.options;
    this.theme = docxTheme(style.theme);

    this.font = firstFontFamily(style.fontFamily) ?? this.theme.font;
    this.codeFont = firstFontFamily(style.codeFontFamily) ?? this.theme.codeFont;
    this.sizePt = clamp(lengthToPt(style.fontSize, 11, this.theme.fontSizePt), 4, 96);
    this.codeSize = Math.round(clamp(lengthToPt(style.codeFontSize, this.sizePt, this.sizePt * this.theme.codeScale), 4, 96) * 2);
    this.line = lineSpacing(style.lineHeight, this.sizePt, this.theme.lineHeight);
    this.paragraphAfter = ptToTwips(clamp(lengthToPt(style.paragraphSpacing, this.sizePt, this.theme.paragraphSpacingPt), 0, 200));
    this.colors = {
      ...this.theme.colors,
      text: this.color('style.textColor', style.textColor, this.theme.colors.text),
      heading: this.color('style.headingColor', style.headingColor, this.theme.colors.heading),
      link: this.color('style.linkColor', style.linkColor, this.theme.colors.link),
    };

    // pageSize() already turns the paper for landscape.
    const paper = pageSize(pdf);
    this.pageWidth = ptToTwips(lengthToPt(paper.width, 11, 595));
    this.pageHeight = ptToTwips(lengthToPt(paper.height, 11, 842));
    const margin = (value: string) => ptToTwips(clamp(lengthToPt(value, this.sizePt, 72), 0, 400));
    this.margins = {
      top: margin(pdf.margin.top),
      right: margin(pdf.margin.right),
      bottom: margin(pdf.margin.bottom),
      left: margin(pdf.margin.left),
    };
    this.contentWidth = Math.max(1440, this.pageWidth - this.margins.left - this.margins.right);
  }

  async build(): Promise<DocxResult> {
    this.collectBookmarks();
    this.numbering.push({ reference: 'bullet', levels: this.bulletLevels() });

    const children = this.finalize(this.blocks({ indent: 0, listDepth: 0 }));
    const { options, title } = this.input;

    const document = new Document({
      title,
      creator: '',
      styles: this.styles(),
      numbering: { config: this.numbering },
      footnotes: this.footnotes,
      fonts: this.input.fonts?.map((font) => ({
        name: font.name,
        data: Buffer.from(font.regular),
        bold: font.bold && Buffer.from(font.bold),
        italic: font.italic && Buffer.from(font.italic),
        boldItalic: font.boldItalic && Buffer.from(font.boldItalic),
      })),
      sections: [
        {
          properties: {
            page: {
              // docx swaps width and height itself for landscape pages.
              size: {
                width: Math.min(this.pageWidth, this.pageHeight),
                height: Math.max(this.pageWidth, this.pageHeight),
                orientation: this.pageWidth > this.pageHeight ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
              },
              margin: {
                ...this.margins,
                header: Math.min(720, Math.round(this.margins.top / 2)),
                footer: Math.min(720, Math.round(this.margins.bottom / 2)),
              },
            },
          },
          headers: this.headerFooter(options.docx.header, AlignmentType.LEFT, (paragraph) => new Header({ children: [paragraph] })),
          footers: this.headerFooter(options.docx.footer, AlignmentType.CENTER, (paragraph) => new Footer({ children: [paragraph] })),
          children: children.length > 0 ? children : [new Paragraph({})],
        },
      ],
    });

    const data = await Packer.toBuffer(document);
    return { data: new Uint8Array(data), notices: this.notices };
  }

  // ---------------------------------------------------------------- blocks

  /** Reads block tokens until the given closing token (which is consumed) or the end. */
  private blocks(context: BlockContext, closeType?: string): Block[] {
    const blocks: Block[] = [];
    while (this.pos < this.tokens.length) {
      const token = this.tokens[this.pos];
      if (closeType && token.type === closeType) {
        this.pos++;
        break;
      }

      switch (token.type) {
        case 'heading_open':
          blocks.push(this.heading(token));
          break;
        case 'paragraph_open': {
          const inline = this.tokens[this.pos + 1];
          this.pos += 3;
          blocks.push(this.paragraph(this.inline(inline?.children ?? [], context), context));
          break;
        }
        case 'bullet_list_open':
        case 'ordered_list_open':
          blocks.push(...this.list(context, token));
          break;
        case 'blockquote_open':
          this.pos++;
          blocks.push(
            ...this.blocks(
              { ...context, indent: context.indent + 240, quoteColor: this.colors.border, textColor: this.colors.muted },
              'blockquote_close',
            ),
          );
          break;
        case 'alert_open':
          blocks.push(...this.alert(context, token));
          break;
        case 'fence':
          this.pos++;
          blocks.push(...this.fence(token, context));
          break;
        case 'code_block':
          this.pos++;
          blocks.push(...this.codeBlock(token.content, 'text', context));
          break;
        case 'math_block':
          this.pos++;
          blocks.push(this.displayMath(token.content, context));
          break;
        case 'hr':
          this.pos++;
          blocks.push({
            paragraph: {
              children: [],
              border: { bottom: { style: BorderStyle.SINGLE, size: 12, color: this.colors.border, space: 1 } },
              spacing: { before: 240, after: 240 },
            },
          });
          break;
        case 'table_open':
          blocks.push(...this.table(context));
          break;
        case 'html_block':
          this.pos++;
          blocks.push(...this.htmlBlock(token, context));
          break;
        case 'toc':
          this.pos++;
          blocks.push(...this.tableOfContents());
          break;
        case 'footnote_block_open':
          this.footnoteBlock();
          break;
        default:
          this.pos++;
      }
    }
    return blocks;
  }

  private heading(token: Token): Block {
    const level = clamp(Number(token.tag.slice(1)) || 1, 1, 6);
    const inline = this.tokens[this.pos + 1];
    this.pos += 3;

    let children = this.inline(inline?.children ?? [], { indent: 0, listDepth: 0 });
    const id = token.attrGet('id');
    const bookmark = id ? this.bookmarks.get(String(id)) : undefined;
    if (bookmark) {
      children = [new Bookmark({ id: bookmark, children }) as unknown as ParagraphChild];
    }
    return { paragraph: { children, heading: HEADINGS[level - 1] } };
  }

  private paragraph(children: ParagraphChild[], context: BlockContext, extra: Partial<ParagraphSpec> = {}): Block {
    const spec: ParagraphSpec = {
      spacing: { after: context.compact || context.inTable ? 0 : context.listDepth > 0 ? this.listAfter() : this.paragraphAfter },
      ...extra,
      children,
    };

    const item = context.item;
    if (item?.pending) {
      item.pending = false;
      spec.indent = { left: item.left, hanging: LIST_HANGING };
      if (item.task) {
        children.unshift(new TextRun({ text: item.task === 'checked' ? '☒ ' : '☐ ', color: this.colors.muted }));
      } else {
        spec.numbering = { reference: item.reference, level: item.level };
      }
    } else if (context.indent > 0 && !spec.indent) {
      spec.indent = { left: context.indent };
    }

    if (context.quoteColor) {
      spec.border = { left: { style: BorderStyle.SINGLE, size: 18, color: context.quoteColor, space: 10 } };
    }
    if (this.theme.justify && !context.inTable && !spec.alignment && !spec.heading) {
      spec.alignment = AlignmentType.JUSTIFIED;
    }
    return { paragraph: spec };
  }

  private list(context: BlockContext, open: Token): Block[] {
    const ordered = open.type === 'ordered_list_open';
    const closeType = ordered ? 'ordered_list_close' : 'bullet_list_close';
    const level = Math.min(context.listDepth, 8);
    const reference = ordered ? this.orderedNumbering(Number(open.attrGet('start') ?? 1) || 1) : 'bullet';
    const blocks: Block[] = [];

    // A list that starts before the parent item wrote anything: give the parent its bullet first.
    if (context.item?.pending) {
      blocks.push(this.paragraph([], context));
    }

    this.pos++;
    while (this.pos < this.tokens.length && this.tokens[this.pos].type !== closeType) {
      const token = this.tokens[this.pos];
      if (token.type !== 'list_item_open') {
        this.pos++;
        continue;
      }
      this.pos++;
      const left = context.indent + LIST_STEP;
      const item: ListItemState = { reference, level, left, pending: true, task: this.takeTaskCheckbox(token) };
      blocks.push(...this.blocks({ ...context, indent: left, listDepth: context.listDepth + 1, item }, 'list_item_close'));
      if (item.pending) {
        blocks.push(this.paragraph([], { ...context, indent: left, listDepth: context.listDepth + 1, item }));
      }
    }
    this.pos++;

    // Items sit close together; the list as a whole keeps normal spacing after it.
    if (context.listDepth === 0) {
      for (let i = blocks.length - 1; i >= 0; i--) {
        const block = blocks[i];
        if ('paragraph' in block) {
          block.paragraph.spacing = { ...block.paragraph.spacing, after: this.paragraphAfter };
          break;
        }
      }
    }
    return blocks;
  }

  /** Removes the checkbox that markdown-it-task-lists puts at the start of a task item. */
  private takeTaskCheckbox(item: Token): ListItemState['task'] {
    if (!String(item.attrGet('class') ?? '').includes('task-list-item')) {
      return undefined;
    }
    for (let i = this.pos; i < this.tokens.length && this.tokens[i].type !== 'list_item_close'; i++) {
      const inline = this.tokens[i];
      if (inline.type !== 'inline' || !inline.children) {
        continue;
      }
      const index = inline.children.findIndex((child) => child.type === 'html_inline' && /task-list-item-checkbox/.test(child.content));
      if (index === -1) {
        return undefined;
      }
      const checked = /\bchecked\b/.test(inline.children[index].content);
      inline.children.splice(index, 1);
      const next = inline.children[index];
      if (next?.type === 'text') {
        next.content = next.content.replace(/^\s+/, '');
      }
      return checked ? 'checked' : 'unchecked';
    }
    return undefined;
  }

  private alert(context: BlockContext, open: Token): Block[] {
    const type = String(open.meta?.type ?? 'note');
    const color = ALERT_COLORS[type] ?? this.colors.border;
    this.pos++;
    const inner: BlockContext = { ...context, indent: context.indent + 240, quoteColor: color, textColor: undefined };
    const title = this.paragraph(
      [new TextRun({ text: String(open.meta?.title ?? type), bold: true, color })],
      inner,
      { keepNext: true, spacing: { after: 60 } },
    );
    return [title, ...this.blocks(inner, 'alert_close')];
  }

  private fence(token: Token, context: BlockContext): Block[] {
    const kind = fenceKind(token.info, this.input.options.markdown);
    if (kind === 'math') {
      return [this.displayMath(token.content, context)];
    }
    if (kind === 'mermaid') {
      const picture = this.input.diagrams[this.diagramIndex++];
      if (picture && this.input.options.docx.mermaid === 'image') {
        return [this.paragraph([this.imageRun(picture, '', context)], context, { alignment: AlignmentType.CENTER, keepLines: true })];
      }
      return this.codeBlock(token.content, 'mermaid', context);
    }
    return this.codeBlock(token.content, languageFromInfo(token.info), context);
  }

  /** A code block is a one-cell table, which gives it a background and border in Word. */
  private codeBlock(code: string, language: string, context: BlockContext): Block[] {
    const highlighted = this.input.highlighter.tokenize(code.replace(/\n$/, ''), language);
    const foreground = parseColor(highlighted.foreground) ?? this.colors.text;
    const background = parseColor(highlighted.background) ?? this.colors.subtle;

    const lines = highlighted.lines.map(
      (pieces) =>
        new Paragraph({
          spacing: { before: 0, after: 0, line: 252, lineRule: 'auto' },
          keepLines: true,
          children:
            pieces.length > 0
              ? pieces.map(
                  (piece) =>
                    new TextRun({
                      text: cleanText(piece.text.replace(/\t/g, '    ')),
                      font: this.codeFont,
                      size: this.codeSize,
                      color: parseColor(piece.color) ?? foreground,
                      bold: piece.bold || undefined,
                      italics: piece.italic || undefined,
                      underline: piece.underline ? {} : undefined,
                    }),
                )
              : [new TextRun({ text: '', font: this.codeFont, size: this.codeSize })],
        }),
    );

    const blocks: Block[] = [];
    if (context.item?.pending) {
      blocks.push(this.paragraph([], context));
    }
    const border: IBorderOptions = { style: BorderStyle.SINGLE, size: 4, color: this.colors.border };
    const width = this.availableWidth(context);
    blocks.push({
      table: new Table({
        width: { size: width, type: WidthType.DXA },
        columnWidths: [width],
        indent: context.indent > 0 ? { size: context.indent, type: WidthType.DXA } : undefined,
        layout: TableLayoutType.FIXED,
        borders: { top: border, bottom: border, left: border, right: border },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                children: lines.length > 0 ? lines : [new Paragraph({})],
                shading: { type: ShadingType.CLEAR, fill: background, color: 'auto' },
                margins: { top: 120, bottom: 120, left: 160, right: 160 },
                width: { size: width, type: WidthType.DXA },
              }),
            ],
          }),
        ],
      }),
    });
    return blocks;
  }

  private displayMath(latex: string, context: BlockContext): Block {
    const omml = this.mathXml(latex, true);
    if (omml) {
      return this.paragraph([omml], context, { alignment: AlignmentType.CENTER, keepLines: true });
    }
    const runs = latex.split('\n').map(
      (line, index) =>
        new TextRun({ text: cleanText(line), font: this.codeFont, size: this.codeSize, break: index > 0 ? 1 : undefined }),
    );
    return this.paragraph(runs, context, { alignment: AlignmentType.CENTER, keepLines: true });
  }

  /** Returns a Word equation for the LaTeX, or undefined to fall back to the source text. */
  private mathXml(latex: string, display: boolean): ParagraphChild | undefined {
    if (this.input.options.docx.math !== 'equation') {
      return undefined;
    }
    const omml = this.input.math?.(latex, display);
    if (!omml) {
      this.notices.push({ kind: 'mathAsText', latex });
      return undefined;
    }
    const xml = display ? `<m:oMathPara>${omml}</m:oMathPara>` : omml;
    return ImportedXmlComponent.fromXmlString(xml) as unknown as ParagraphChild;
  }

  private table(context: BlockContext): Block[] {
    interface Cell {
      inline: Token[];
      align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    }
    const rows: Array<{ header: boolean; cells: Cell[] }> = [];
    let inHead = false;

    this.pos++;
    while (this.pos < this.tokens.length && this.tokens[this.pos].type !== 'table_close') {
      const token = this.tokens[this.pos];
      if (token.type === 'thead_open') inHead = true;
      if (token.type === 'thead_close') inHead = false;
      if (token.type === 'tr_open') rows.push({ header: inHead, cells: [] });
      if ((token.type === 'th_open' || token.type === 'td_open') && rows.length > 0) {
        const align = /text-align:\s*(left|center|right)/.exec(String(token.attrGet('style') ?? ''))?.[1];
        rows[rows.length - 1].cells.push({
          inline: this.tokens[this.pos + 1]?.children ?? [],
          align: align === 'center' ? AlignmentType.CENTER : align === 'right' ? AlignmentType.RIGHT : undefined,
        });
      }
      this.pos++;
    }
    this.pos++;

    const columns = Math.max(1, ...rows.map((row) => row.cells.length));
    const width = this.availableWidth(context);
    const columnWidths = this.columnWidths(rows.map((row) => row.cells.map((cell) => plainText(cell.inline).length)), columns, width);

    const rules = this.theme.tableStyle === 'rules';
    const line = (size: number, color: string): IBorderOptions => ({ style: BorderStyle.SINGLE, size, color });
    const none: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: 'auto' };
    const grid = line(4, this.colors.border);
    const strong = line(8, this.colors.text);
    let bodyIndex = 0;

    const table = new Table({
      width: { size: width, type: WidthType.DXA },
      columnWidths,
      indent: context.indent > 0 ? { size: context.indent, type: WidthType.DXA } : undefined,
      layout: TableLayoutType.FIXED,
      borders: rules
        ? { top: strong, bottom: strong, left: none, right: none, insideHorizontal: none, insideVertical: none }
        : { top: grid, bottom: grid, left: grid, right: grid, insideHorizontal: grid, insideVertical: grid },
      rows: rows.map((row) => {
        const striped = !row.header && this.theme.stripedTables && bodyIndex++ % 2 === 1;
        return new TableRow({
          tableHeader: row.header,
          cantSplit: true,
          children: Array.from({ length: columns }, (_, index) => {
            const cell = row.cells[index];
            const cellContext: BlockContext = { indent: 0, listDepth: 0, inTable: true };
            const runs = cell ? this.inline(cell.inline, cellContext, row.header ? { bold: 1 } : {}) : [];
            return new TableCell({
              width: { size: columnWidths[index], type: WidthType.DXA },
              margins: { top: 60, bottom: 60, left: 115, right: 115 },
              shading: striped ? { type: ShadingType.CLEAR, fill: this.colors.subtle, color: 'auto' } : undefined,
              borders: rules && row.header ? { bottom: line(6, this.colors.text) } : undefined,
              children: [new Paragraph({ children: runs, alignment: cell?.align, spacing: { after: 0 } })],
            });
          }),
        });
      }),
    });

    const blocks: Block[] = [];
    if (context.item?.pending) {
      blocks.push(this.paragraph([], context));
    }
    blocks.push({ table });
    return blocks;
  }

  /** Shares the width between columns by how much text they hold, so short columns stay narrow. */
  private columnWidths(lengths: number[][], columns: number, total: number): number[] {
    const weights = Array.from({ length: columns }, (_, column) => {
      const longest = Math.max(1, ...lengths.map((row) => row[column] ?? 0));
      return Math.sqrt(clamp(longest, 3, 60));
    });
    const sum = weights.reduce((a, b) => a + b, 0);
    const widths = weights.map((weight) => Math.floor((total * weight) / sum));
    widths[widths.length - 1] += total - widths.reduce((a, b) => a + b, 0);
    return widths;
  }

  private htmlBlock(token: Token, context: BlockContext): Block[] {
    const html = token.content;
    if (/<!--\s*page-?break\s*-->|class=["']page-break["']/i.test(html)) {
      return [{ pageBreak: true }];
    }
    const text = decodeEntities(
      html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, ''),
    ).trim();
    if (!text) {
      return [];
    }
    if (!this.htmlNoticeGiven) {
      this.htmlNoticeGiven = true;
      this.notices.push({ kind: 'htmlSimplified' });
    }
    return text
      .split(/\n\s*\n/)
      .map((part) => this.paragraph(this.textRuns(part, context), context));
  }

  private tableOfContents(): Block[] {
    const { tocMinLevel, tocMaxLevel } = this.input.options.markdown;
    const entries = headingEntries(this.tokens, { min: tocMinLevel, max: tocMaxLevel });
    const minLevel = Math.min(...entries.map((entry) => entry.level));
    const blocks: Block[] = entries.map((entry) => {
      const run = new TextRun({ text: cleanText(entry.text), style: 'Hyperlink' });
      const bookmark = this.bookmarks.get(entry.id);
      return {
        paragraph: {
          children: [bookmark ? new InternalHyperlink({ anchor: bookmark, children: [run] }) : run],
          indent: { left: (entry.level - minLevel) * 360 },
          spacing: { after: 40 },
        },
      };
    });
    const last = blocks[blocks.length - 1];
    if (last && 'paragraph' in last) {
      last.paragraph.spacing = { after: this.paragraphAfter };
    }
    return blocks;
  }

  private footnoteBlock(): void {
    this.pos++;
    while (this.pos < this.tokens.length && this.tokens[this.pos].type !== 'footnote_block_close') {
      const token = this.tokens[this.pos];
      if (token.type !== 'footnote_open') {
        this.pos++;
        continue;
      }
      const id = Number(token.meta?.id ?? 0) + 1;
      this.pos++;
      const blocks = this.blocks({ indent: 0, listDepth: 0, compact: true }, 'footnote_close');
      const paragraphs = this.finalize(blocks).filter((child): child is Paragraph => child instanceof Paragraph);
      this.footnotes[id] = { children: paragraphs.length > 0 ? paragraphs : [new Paragraph({})] };
    }
    this.pos++;
  }

  /** Turns the block list into docx objects, applying page breaks to what follows them. */
  private finalize(blocks: Block[]): Array<Paragraph | Table> {
    const result: Array<Paragraph | Table> = [];
    let breakPending = false;
    for (const block of blocks) {
      if ('pageBreak' in block) {
        breakPending = true;
      } else if ('paragraph' in block) {
        result.push(new Paragraph({ ...block.paragraph, pageBreakBefore: breakPending || undefined }));
        breakPending = false;
      } else {
        if (breakPending) {
          result.push(new Paragraph({ children: [new PageBreak()], spacing: { after: 0 } }));
          breakPending = false;
        } else if (result[result.length - 1] instanceof Table) {
          // Word joins two tables that touch into one, so keep a small paragraph between them.
          result.push(this.spacer());
        }
        result.push(block.table);
        result.push(this.spacer());
      }
    }
    return result;
  }

  /** An empty paragraph as tall as the paragraph spacing, used after tables. */
  private spacer(): Paragraph {
    return new Paragraph({
      spacing: { before: 0, after: 0, line: Math.max(20, this.paragraphAfter), lineRule: 'exact' },
      children: [new TextRun({ text: '', size: 2 })],
    });
  }

  // ---------------------------------------------------------------- inline

  private inline(children: Token[], context: BlockContext, initial: Partial<RunStyle> = {}): ParagraphChild[] {
    const style: RunStyle = {
      bold: 0,
      italics: 0,
      strike: 0,
      underline: 0,
      superScript: 0,
      subScript: 0,
      highlight: 0,
      code: 0,
      link: false,
      color: context.textColor,
      ...initial,
    };
    return this.inlineRange(children, 0, children.length, style, context);
  }

  private inlineRange(children: Token[], start: number, end: number, style: RunStyle, context: BlockContext): ParagraphChild[] {
    const result: ParagraphChild[] = [];

    for (let i = start; i < end; i++) {
      const token = children[i];
      switch (token.type) {
        case 'text':
          result.push(...this.textRuns(token.content, context, style));
          break;
        case 'emoji':
          result.push(new TextRun(this.runOptions(token.content, style)));
          break;
        case 'softbreak':
          result.push(new TextRun(this.input.options.markdown.breaks ? { break: 1 } : this.runOptions(' ', style)));
          break;
        case 'hardbreak':
          result.push(new TextRun({ break: 1 }));
          break;
        case 'strong_open':
        case 'strong_close':
          style.bold += token.nesting;
          break;
        case 'em_open':
        case 'em_close':
          style.italics += token.nesting;
          break;
        case 's_open':
        case 's_close':
          style.strike += token.nesting;
          break;
        case 'code_inline':
          result.push(new TextRun(this.runOptions(token.content, { ...style, code: 1 })));
          break;
        case 'link_open': {
          const close = findClose(children, i, 'link_open', 'link_close');
          const inner = this.inlineRange(children, i + 1, close, { ...style, link: true }, context);
          result.push(this.hyperlink(String(token.attrGet('href') ?? ''), inner));
          i = close;
          break;
        }
        case 'image': {
          const image = this.input.images.get(String(token.attrGet('src') ?? ''));
          const size = { width: String(token.attrGet('width') ?? ''), height: String(token.attrGet('height') ?? '') };
          result.push(image ? this.imageRun(image, token.content, context, size) : new TextRun({ ...this.runOptions(`[${token.content || 'image'}]`, style), italics: true }));
          break;
        }
        case 'html_inline':
          this.htmlInline(token.content, style, result);
          break;
        case 'footnote_ref':
          result.push(new FootnoteReferenceRun(Number(token.meta?.id ?? 0) + 1));
          break;
        case 'math_inline': {
          const display = token.meta?.display === true;
          const omml = this.mathXml(token.content, display);
          result.push(omml ?? new TextRun(this.runOptions(token.content, { ...style, code: 1 })));
          break;
        }
        default:
          // footnote_anchor (the back link in a footnote) and unknown tokens are left out.
          break;
      }
    }
    return result;
  }

  private textRuns(text: string, context: BlockContext, style?: RunStyle): TextRun[] {
    const runStyle = style ?? this.defaultStyle(context);
    return text.split('\n').map((line, index) => new TextRun({ ...this.runOptions(line, runStyle), break: index > 0 ? 1 : undefined }));
  }

  private defaultStyle(context: BlockContext): RunStyle {
    return { bold: 0, italics: 0, strike: 0, underline: 0, superScript: 0, subScript: 0, highlight: 0, code: 0, link: false, color: context.textColor };
  }

  private runOptions(text: string, style: RunStyle): Mutable<IRunOptions> {
    const options: Mutable<IRunOptions> = { text: cleanText(text) };
    if (style.bold > 0) options.bold = true;
    if (style.italics > 0) options.italics = true;
    if (style.strike > 0) options.strike = true;
    if (style.underline > 0) options.underline = {};
    if (style.superScript > 0) options.superScript = true;
    if (style.subScript > 0) options.subScript = true;
    if (style.highlight > 0) options.highlight = 'yellow';
    if (style.color) options.color = style.color;
    if (style.code > 0) {
      options.font = this.codeFont;
      options.size = this.codeSize;
      options.shading = { type: ShadingType.CLEAR, fill: this.colors.inlineCode, color: 'auto' };
    }
    if (style.link) {
      options.style = 'Hyperlink';
    }
    return options;
  }

  private hyperlink(href: string, children: ParagraphChild[]): ParagraphChild {
    if (href.startsWith('#')) {
      let id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch {
        // Keep the text as written.
      }
      const bookmark = this.bookmarks.get(id);
      return bookmark ? new InternalHyperlink({ anchor: bookmark, children }) : (children[0] ?? new TextRun(''));
    }
    if (!href) {
      return children[0] ?? new TextRun('');
    }
    return new ExternalHyperlink({ link: href, children });
  }

  /** Applies simple formatting tags written as HTML inside Markdown, such as <sup> or <br>. */
  private htmlInline(html: string, style: RunStyle, result: ParagraphChild[]): void {
    const tag = /^<\s*(\/)?\s*([a-z0-9]+)/i.exec(html);
    if (!tag) {
      return;
    }
    const step = tag[1] ? -1 : 1;
    switch (tag[2].toLowerCase()) {
      case 'br':
        result.push(new TextRun({ break: 1 }));
        break;
      case 'b':
      case 'strong':
        style.bold = Math.max(0, style.bold + step);
        break;
      case 'i':
      case 'em':
        style.italics = Math.max(0, style.italics + step);
        break;
      case 's':
      case 'del':
      case 'strike':
        style.strike = Math.max(0, style.strike + step);
        break;
      case 'u':
      case 'ins':
        style.underline = Math.max(0, style.underline + step);
        break;
      case 'sup':
        style.superScript = Math.max(0, style.superScript + step);
        break;
      case 'sub':
        style.subScript = Math.max(0, style.subScript + step);
        break;
      case 'mark':
        style.highlight = Math.max(0, style.highlight + step);
        break;
      case 'kbd':
      case 'code':
      case 'samp':
        style.code = Math.max(0, style.code + step);
        break;
    }
  }

  /** `size` is the width and height asked for in an <img> tag, if any (see imgTag.ts). */
  private imageRun(image: DocxImage, alt: string, context: BlockContext, size?: { width: string; height: string }): ImageRun {
    const maxWidth = Math.floor(this.availableWidth(context) / TWIPS_PER_PIXEL);
    let width = image.width;
    let height = image.height;
    const askedWidth = size ? sizeInPixels(size.width, maxWidth) : undefined;
    // A percentage height depends on the page layout in a browser; Word has no match for it.
    const askedHeight = size && !size.height.endsWith('%') ? sizeInPixels(size.height, maxWidth) : undefined;
    if (askedWidth && askedHeight) {
      [width, height] = [askedWidth, askedHeight];
    } else if (askedWidth) {
      [width, height] = [askedWidth, (image.height * askedWidth) / image.width];
    } else if (askedHeight) {
      [width, height] = [(image.width * askedHeight) / image.height, askedHeight];
    }
    const scale = Math.min(1, maxWidth / width);
    const transformation = { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
    const altText = { name: alt || 'image', description: alt, title: alt };
    if (image.svg) {
      return new ImageRun({ type: 'svg', data: image.svg, fallback: { type: image.type, data: image.data }, transformation, altText });
    }
    return new ImageRun({ type: image.type, data: image.data, transformation, altText });
  }

  // ---------------------------------------------------------------- document parts

  private styles() {
    const { headings, linkUnderline } = this.theme;
    const heading = (level: number) => {
      const sizePt = this.sizePt * headings.scale[level - 1];
      const ruled = headings.ruled.includes(level);
      return {
        run: {
          font: this.font,
          size: Math.round(sizePt * 2),
          bold: headings.bold,
          italics: false,
          color: level === 6 && this.theme === docxTheme('github') ? this.colors.muted : this.colors.heading,
        },
        paragraph: {
          spacing: { before: ptToTwips(Math.max(6, sizePt * 0.9)), after: ptToTwips(Math.max(3, sizePt * 0.4)), line: 300, lineRule: 'auto' as const },
          keepNext: true,
          keepLines: true,
          alignment: headings.centered.includes(level) ? AlignmentType.CENTER : undefined,
          border: ruled ? { bottom: { style: BorderStyle.SINGLE, size: 6, color: this.colors.border, space: 4 } } : undefined,
        },
      };
    };

    return {
      default: {
        document: {
          run: { font: this.font, size: Math.round(this.sizePt * 2), color: this.colors.text },
          paragraph: { spacing: { after: this.paragraphAfter, ...this.line } },
        },
        heading1: heading(1),
        heading2: heading(2),
        heading3: heading(3),
        heading4: heading(4),
        heading5: heading(5),
        heading6: heading(6),
        title: heading(1),
        hyperlink: {
          run: { color: this.colors.link, underline: linkUnderline ? { type: UnderlineType.SINGLE, color: this.colors.link } : { type: UnderlineType.NONE } },
        },
        footnoteText: {
          run: { size: Math.round(this.sizePt * 0.85 * 2), color: this.colors.muted },
          paragraph: { spacing: { after: 0 } },
        },
      },
    };
  }

  private headerFooter<T>(template: string, alignment: (typeof AlignmentType)[keyof typeof AlignmentType], wrap: (paragraph: Paragraph) => T) {
    if (!template.trim()) {
      return undefined;
    }
    const children: Array<string | (typeof PageNumber)[keyof typeof PageNumber]> = [];
    for (const part of template.split(/(\{(?:title|page|pages|date)\})/)) {
      if (part === '{title}') children.push(cleanText(this.input.title));
      else if (part === '{page}') children.push(PageNumber.CURRENT);
      else if (part === '{pages}') children.push(PageNumber.TOTAL_PAGES);
      else if (part === '{date}') children.push(new Date().toLocaleDateString());
      else if (part) children.push(cleanText(part));
    }
    const paragraph = new Paragraph({
      alignment,
      children: [new TextRun({ children, size: 16, color: this.colors.muted, font: this.font })],
    });
    return { default: wrap(paragraph) };
  }

  private bulletLevels(): ILevelsOptions[] {
    return Array.from({ length: 9 }, (_, level) => ({
      level,
      format: LevelFormat.BULLET,
      text: BULLETS[level % BULLETS.length],
      alignment: AlignmentType.LEFT,
      style: { paragraph: { indent: { left: LIST_STEP * (level + 1), hanging: LIST_HANGING } } },
    }));
  }

  /** Each ordered list gets its own numbering, so it starts at its own first number. */
  private orderedNumbering(start: number): string {
    const reference = `ordered-${this.numbering.length}`;
    this.numbering.push({
      reference,
      levels: Array.from({ length: 9 }, (_, level) => ({
        level,
        format: ORDERED_FORMATS[level % ORDERED_FORMATS.length],
        text: `%${level + 1}.`,
        start,
        alignment: AlignmentType.LEFT,
        style: { paragraph: { indent: { left: LIST_STEP * (level + 1), hanging: LIST_HANGING } } },
      })),
    });
    return reference;
  }

  /** Word bookmark names allow letters, digits and underscores, start with a letter, and are at most 40 long. */
  private collectBookmarks(): void {
    const used = new Set<string>();
    for (const token of this.tokens) {
      const id = token.type === 'heading_open' ? token.attrGet('id') : null;
      if (!id || this.bookmarks.has(String(id))) {
        continue;
      }
      const base = `h_${String(id).replace(/[^A-Za-z0-9_]/g, '_')}`.slice(0, 36);
      let name = base;
      for (let n = 1; used.has(name); n++) {
        name = `${base}_${n}`;
      }
      used.add(name);
      this.bookmarks.set(String(id), name);
    }
  }

  private availableWidth(context: BlockContext): number {
    return Math.max(1440, this.contentWidth - context.indent);
  }

  private listAfter(): number {
    return ptToTwips(this.sizePt * 0.25);
  }

  private color(setting: string, value: string, fallback: string): string {
    if (!value.trim()) {
      return fallback;
    }
    const parsed = parseColor(value);
    if (!parsed) {
      this.notices.push({ kind: 'invalidColor', setting, value });
    }
    return parsed ?? fallback;
  }
}

function findClose(tokens: Token[], openIndex: number, openType: string, closeType: string): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    if (tokens[i].type === openType) depth++;
    if (tokens[i].type === closeType && --depth === 0) return i;
  }
  return tokens.length;
}

function cleanText(text: string): string {
  return text.replace(INVALID_XML, '');
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name.startsWith('#x') || name.startsWith('#X')) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name.toLowerCase()] ?? entity;
  });
}
