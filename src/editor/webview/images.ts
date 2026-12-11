import { Plugin, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { request } from './host';

// Pasting or dropping an image file saves it next to the document (the extension
// does the writing) and inserts it. Files dragged from the VS Code explorer are
// linked where they are: images as images, other files as links.

interface SavedFile {
  src: string;
  alt: string;
  image: boolean;
}

function imageFiles(list: FileList | null | undefined): File[] {
  return [...(list ?? [])].filter((file) => file.type.startsWith('image/'));
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function insertFiles(view: EditorView, pos: number, files: SavedFile[]): void {
  const { schema } = view.state;
  const nodes = files.map((file) =>
    file.image
      ? schema.nodes.image.create({ src: file.src, alt: file.alt, title: '' })
      : schema.text(file.alt, [schema.marks.link.create({ href: file.src })]),
  );
  // Saving takes a moment; the document may have become shorter in between.
  const at = Math.min(pos, view.state.doc.content.size);
  let tr = view.state.tr;
  const $at = tr.doc.resolve(at);
  // An image needs a text block around it.
  if (!$at.parent.inlineContent) {
    tr = tr.insert(at, schema.nodes.paragraph.create(null, nodes));
  } else {
    tr = tr.insert(at, nodes);
  }
  const end = tr.mapping.map(at, 1);
  tr.setSelection(TextSelection.near(tr.doc.resolve(end)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

async function saveAndInsert(view: EditorView, pos: number, files: File[]): Promise<void> {
  const saved: SavedFile[] = [];
  for (const file of files) {
    const data = await readBase64(file);
    const result = await request<SavedFile>({ type: 'saveImage', name: file.name, mime: file.type, data });
    if (result) {
      saved.push(result);
    }
  }
  if (saved.length > 0) {
    insertFiles(view, pos, saved);
  }
}

export const imageDrop = $prose(
  () =>
    new Plugin({
      props: {
        handlePaste(view, event) {
          const files = imageFiles(event.clipboardData?.files);
          if (files.length === 0) {
            return false;
          }
          if (!view.state.selection.empty) {
            view.dispatch(view.state.tr.deleteSelection());
          }
          void saveAndInsert(view, view.state.selection.from, files);
          return true;
        },
        handleDrop(view, event) {
          const transfer = event.dataTransfer;
          if (!transfer) {
            return false;
          }
          const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
          const pos = target?.pos ?? view.state.selection.from;
          const files = imageFiles(transfer.files);
          if (files.length > 0) {
            event.preventDefault();
            void saveAndInsert(view, pos, files);
            return true;
          }
          const uris = (transfer.getData('application/vnd.code.uri-list') || transfer.getData('text/uri-list'))
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line && !line.startsWith('#'));
          if (uris.length === 0) {
            return false;
          }
          event.preventDefault();
          void request<SavedFile[]>({ type: 'linkFiles', uris }).then((result) => {
            if (result && result.length > 0) {
              insertFiles(view, pos, result);
            }
          });
          return true;
        },
      },
    }),
);
