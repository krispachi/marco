import { htmlSchema, imageSchema } from '@milkdown/kit/preset/commonmark';
import type { Node } from '@milkdown/kit/prose/model';
import { NodeSelection } from '@milkdown/kit/prose/state';
import type { EditorView, NodeView } from '@milkdown/kit/prose/view';
import { $view } from '@milkdown/kit/utils';
import { parseImgTag, writeImgTag, type ImgTag } from '../../markdown/imgTag';
import { t } from './host';
import { HtmlBlockView, isDrawableHtml, standsAlone } from './htmlBlocks';

// Images get a handle to change their size. Markdown cannot store a size, so a
// resized image is written as <img src="..." alt="..." width="320">, which every
// export reads (see imgTag.ts). Double-clicking the handle goes back to a plain
// Markdown image.

const MIN_WIDTH = 16;

function imageOf(node: Node): ImgTag | undefined {
  if (node.type.name === 'image') {
    const { src, alt, title } = node.attrs as { src: string; alt: string; title: string };
    return { src, alt: alt ?? '', title: title ?? '', width: '', height: '' };
  }
  return node.type.name === 'html' ? parseImgTag(String(node.attrs.value ?? '')) : undefined;
}

function cssSize(value: string): string {
  return /^\d+(\.\d+)?$/.test(value) ? `${value}px` : value;
}

class ImageView implements NodeView {
  readonly dom: HTMLElement;
  private readonly img: HTMLImageElement;
  private readonly handle: HTMLElement;
  private readonly label: HTMLElement;
  private image: ImgTag;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
  ) {
    this.image = imageOf(node)!;
    this.dom = document.createElement('span');
    this.dom.className = 'marco-image';
    this.img = document.createElement('img');
    this.img.draggable = false;
    this.handle = document.createElement('span');
    this.handle.className = 'marco-image-handle';
    this.handle.title = t('Drag to resize. Double-click to reset the size.');
    this.label = document.createElement('span');
    this.label.className = 'marco-image-size';
    this.label.hidden = true;
    this.dom.append(this.img, this.handle, this.label);
    this.show();

    this.handle.addEventListener('pointerdown', (event) => this.startResize(event));
    this.handle.addEventListener('dblclick', (event) => {
      event.preventDefault();
      this.resetSize();
    });
  }

  private show(): void {
    const { src, alt, title, width, height } = this.image;
    if (this.img.getAttribute('src') !== src) {
      this.img.setAttribute('src', src);
    }
    this.img.alt = alt;
    this.img.title = title;
    this.img.style.width = width ? cssSize(width) : '';
    this.img.style.height = height && !height.endsWith('%') ? cssSize(height) : '';
    this.dom.classList.toggle('sized', !!(width || height));
  }

  private startResize(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    // Mouse moves are in screen pixels; with the editor zoomed, the image's own pixels differ.
    const zoom = this.img.getBoundingClientRect().width / (this.img.offsetWidth || 1) || 1;
    const startWidth = this.img.offsetWidth;
    const maxWidth = Math.max(MIN_WIDTH, this.view.dom.clientWidth);
    let width = Math.round(startWidth);
    this.handle.setPointerCapture(event.pointerId);
    this.dom.classList.add('resizing');
    this.label.hidden = false;

    const move = (moveEvent: PointerEvent) => {
      width = Math.round(Math.max(MIN_WIDTH, Math.min(maxWidth, startWidth + (moveEvent.clientX - startX) / zoom)));
      this.img.style.width = `${width}px`;
      this.img.style.height = 'auto';
      this.label.textContent = `${width} px`;
    };
    const end = () => {
      this.handle.removeEventListener('pointermove', move);
      this.handle.removeEventListener('pointerup', end);
      this.handle.removeEventListener('pointercancel', end);
      this.dom.classList.remove('resizing');
      this.label.hidden = true;
      if (Math.abs(width - startWidth) >= 1) {
        this.setSize(String(width));
      } else {
        this.show();
      }
    };
    this.handle.addEventListener('pointermove', move);
    this.handle.addEventListener('pointerup', end);
    this.handle.addEventListener('pointercancel', end);
  }

  private setSize(width: string): void {
    const pos = this.getPos();
    if (pos === undefined) {
      return;
    }
    const { schema } = this.view.state;
    const value = writeImgTag({ ...this.image, width, height: '' });
    let tr = this.view.state.tr;
    if (this.node.type.name === 'image') {
      tr = tr.replaceWith(pos, pos + this.node.nodeSize, schema.nodes.html.create({ value }));
    } else {
      tr = tr.setNodeMarkup(pos, undefined, { value });
    }
    tr.setSelection(NodeSelection.create(tr.doc, pos));
    this.view.dispatch(tr);
    this.view.focus();
  }

  private resetSize(): void {
    const pos = this.getPos();
    if (pos === undefined || this.node.type.name !== 'html') {
      return;
    }
    const { src, alt, title } = this.image;
    const tr = this.view.state.tr.replaceWith(pos, pos + this.node.nodeSize, this.view.state.schema.nodes.image.create({ src, alt, title }));
    tr.setSelection(NodeSelection.create(tr.doc, pos));
    this.view.dispatch(tr);
    this.view.focus();
  }

  update(node: Node): boolean {
    const image = node.type === this.node.type ? imageOf(node) : undefined;
    if (!image) {
      return false;
    }
    this.node = node;
    this.image = image;
    this.show();
    return true;
  }

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
  }

  stopEvent(event: Event): boolean {
    return this.handle.contains(event.target as globalThis.Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}

/** Other HTML (comments, loose tags inside a line) is shown as its source. */
class HtmlSourceView implements NodeView {
  readonly dom: HTMLElement;

  constructor(
    private node: Node,
    private readonly view: EditorView,
    private readonly getPos: () => number | undefined,
  ) {
    this.dom = document.createElement('span');
    this.dom.dataset.type = 'html';
    this.show();
  }

  private show(): void {
    const value = String(this.node.attrs.value ?? '');
    this.dom.dataset.value = value;
    this.dom.textContent = value;
  }

  update(node: Node): boolean {
    const value = String(node.attrs.value ?? '');
    if (node.type !== this.node.type || parseImgTag(value) || (isDrawableHtml(value) && standsAlone(this.view, this.getPos))) {
      return false;
    }
    this.node = node;
    this.show();
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}

const imageView = $view(imageSchema.node, () => (node, view, getPos) => new ImageView(node, view, getPos));
const htmlView = $view(htmlSchema.node, () => (node, view, getPos) => {
  const value = String(node.attrs.value ?? '');
  if (parseImgTag(value)) {
    return new ImageView(node, view, getPos);
  }
  return isDrawableHtml(value) && standsAlone(view, getPos) ? new HtmlBlockView(node, view, getPos) : new HtmlSourceView(node, view, getPos);
});

export const imageResize = [imageView, htmlView];
