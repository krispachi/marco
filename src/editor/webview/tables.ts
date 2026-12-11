import { type CmdKey, commandsCtx } from '@milkdown/kit/core';
import type { Ctx } from '@milkdown/kit/ctx';
import { addColAfterCommand, addColBeforeCommand, addRowAfterCommand, addRowBeforeCommand } from '@milkdown/kit/preset/gfm';
import type { Node as ProseNode } from '@milkdown/kit/prose/model';
import { Plugin, TextSelection, type EditorState } from '@milkdown/kit/prose/state';
import { deleteColumn, deleteRow, deleteTable, isInTable, selectedRect } from '@milkdown/kit/prose/tables';
import type { EditorView } from '@milkdown/kit/prose/view';
import { $prose } from '@milkdown/kit/utils';
import { t } from './host';
import { button, floating, place, throttleFrame } from './ui';

// A small bar above the table the cursor is in: add, remove, move and duplicate rows
// and columns, sort by a column, align the column, delete the table. Only what a
// Markdown table can hold: no merged cells and no column widths.

type Align = 'left' | 'center' | 'right';

interface TableInfo {
  pos: number;
  /** The cursor's row (0 is the header row) and column. */
  row: number;
  column: number;
  inHeader: boolean;
  bodyRows: number;
  columns: number;
  align: string;
}

function tableAt(state: EditorState): TableInfo | undefined {
  if (!isInTable(state)) {
    return undefined;
  }
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === 'table') {
      const rect = selectedRect(state);
      const row = $from.node(depth + 1);
      const cell = state.doc.nodeAt(rect.tableStart + rect.map.map[rect.top * rect.map.width + rect.left]);
      return {
        pos: $from.before(depth),
        row: $from.index(depth),
        column: rect.left,
        inHeader: row?.type.name === 'table_header_row',
        bodyRows: node.childCount - 1,
        columns: rect.map.width,
        align: String(cell?.attrs.alignment ?? 'left'),
      };
    }
  }
  return undefined;
}

/** Markdown aligns whole columns, so every cell of the cursor's column gets the alignment. */
function alignColumn(view: EditorView, align: Align): void {
  const rect = selectedRect(view.state);
  const tr = view.state.tr;
  const cells = rect.map.cellsInRect({ left: rect.left, right: rect.right, top: 0, bottom: rect.map.height });
  for (const relative of cells) {
    const pos = rect.tableStart + relative;
    const cell = tr.doc.nodeAt(pos);
    if (cell) {
      tr.setNodeMarkup(pos, undefined, { ...cell.attrs, alignment: align });
    }
  }
  view.dispatch(tr);
}

/**
 * Rebuilds the cursor's table from its rows (the first one is the header row) and
 * puts the cursor in the given cell. GFM tables have no merged cells, so every row
 * holds one cell per column.
 */
function rebuildTable(view: EditorView, change: (rows: ProseNode[][], info: TableInfo) => { row: number; column: number } | undefined): void {
  const info = tableAt(view.state);
  const table = info && view.state.doc.nodeAt(info.pos);
  if (!info || !table) {
    return;
  }
  const rows: ProseNode[][] = [];
  table.forEach((row) => {
    const cells: ProseNode[] = [];
    row.forEach((cell) => cells.push(cell));
    rows.push(cells);
  });
  const types = rows.map((_, index) => table.child(index));
  const target = change(rows, info);
  if (!target) {
    return;
  }
  // Rows keep their kind (header or body) by position, so cells are recreated with
  // the type of the row they end up in.
  const newRows = rows.map((cells, index) => {
    // The header row keeps its kind; every other row takes the body row kind.
    const rowNode = index === 0 ? types[0] : types[Math.max(1, Math.min(index, types.length - 1))];
    const cellType = rowNode.child(0).type;
    return rowNode.type.create(rowNode.attrs, cells.map((cell) => (cell.type === cellType ? cell : cellType.create(cell.attrs, cell.content, cell.marks))));
  });
  const tr = view.state.tr.replaceWith(info.pos, info.pos + table.nodeSize, table.type.create(table.attrs, newRows, table.marks));
  // Position of the target cell: table start, then rows and cells before it.
  let pos = info.pos + 1;
  const newTable = tr.doc.nodeAt(info.pos)!;
  for (let index = 0; index < target.row; index++) {
    pos += newTable.child(index).nodeSize;
  }
  pos += 1;
  const rowNode = newTable.child(target.row);
  for (let index = 0; index < target.column; index++) {
    pos += rowNode.child(index).nodeSize;
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1)));
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

function moveRow(view: EditorView, by: -1 | 1): void {
  rebuildTable(view, (rows, { row }) => {
    const to = row + by;
    // The header row stays first.
    if (row === 0 || to < 1 || to >= rows.length) {
      return undefined;
    }
    [rows[row], rows[to]] = [rows[to], rows[row]];
    return { row: to, column: 0 };
  });
}

function duplicateRow(view: EditorView): void {
  rebuildTable(view, (rows, { row, column }) => {
    if (row === 0) {
      return undefined;
    }
    rows.splice(row + 1, 0, [...rows[row]]);
    return { row: row + 1, column };
  });
}

function moveColumn(view: EditorView, by: -1 | 1): void {
  rebuildTable(view, (rows, { row, column }) => {
    const to = column + by;
    if (to < 0 || to >= rows[0].length) {
      return undefined;
    }
    for (const cells of rows) {
      [cells[column], cells[to]] = [cells[to], cells[column]];
    }
    return { row, column: to };
  });
}

/** Sorts the body rows by the cursor's column; numbers sort as numbers. */
function sortRows(view: EditorView, descending: boolean): void {
  rebuildTable(view, (rows, { column }) => {
    const body = rows.slice(1);
    const text = (cells: ProseNode[]) => cells[column]?.textContent.trim() ?? '';
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    body.sort((a, b) => {
      // Empty cells go last either way.
      const x = text(a);
      const y = text(b);
      if (!x || !y) {
        return x ? -1 : y ? 1 : 0;
      }
      return descending ? collator.compare(y, x) : collator.compare(x, y);
    });
    rows.splice(1, body.length, ...body);
    return { row: 0, column };
  });
}

class TableToolbar {
  private readonly bar = floating('marco-table-toolbar');
  private readonly buttons: Record<string, HTMLButtonElement>;
  private readonly reposition = throttleFrame(() => this.update(this.view));

  constructor(
    private readonly view: EditorView,
    ctx: Ctx,
  ) {
    const call = <T>(key: CmdKey<T>) => () => {
      ctx.get(commandsCtx).call(key);
      view.focus();
    };
    const run = (command: (state: EditorState, dispatch?: EditorView['dispatch']) => boolean) => () => {
      command(view.state, view.dispatch);
      view.focus();
    };
    this.buttons = {
      rowAbove: button('↑+', t('Insert row above'), call(addRowBeforeCommand.key)),
      rowBelow: button('↓+', t('Insert row below'), call(addRowAfterCommand.key)),
      colLeft: button('←+', t('Insert column left'), call(addColBeforeCommand.key)),
      colRight: button('→+', t('Insert column right'), call(addColAfterCommand.key)),
      deleteRow: button(t('Row') + ' ×', t('Delete row'), run(deleteRow)),
      rowUp: button('⇡', t('Move row up'), () => moveRow(view, -1)),
      rowDown: button('⇣', t('Move row down'), () => moveRow(view, 1)),
      duplicateRow: button('⧉', t('Duplicate row'), () => duplicateRow(view)),
      deleteColumn: button(t('Column') + ' ×', t('Delete column'), run(deleteColumn)),
      colMoveLeft: button('⇠', t('Move column left'), () => moveColumn(view, -1)),
      colMoveRight: button('⇢', t('Move column right'), () => moveColumn(view, 1)),
      sortUp: button('A→Z', t('Sort rows by this column, A to Z'), () => sortRows(view, false)),
      sortDown: button('Z→A', t('Sort rows by this column, Z to A'), () => sortRows(view, true)),
      left: button('⫷', t('Align column left'), () => alignColumn(view, 'left')),
      center: button('≡', t('Center column'), () => alignColumn(view, 'center')),
      right: button('⫸', t('Align column right'), () => alignColumn(view, 'right')),
      deleteTable: button(t('Table') + ' ×', t('Delete table'), () => {
        deleteTable(view.state, view.dispatch);
        view.focus();
      }),
    };
    const group = (...names: string[]) => {
      const element = document.createElement('span');
      element.className = 'group';
      element.append(...names.map((name) => this.buttons[name]));
      return element;
    };
    this.bar.append(
      group('rowAbove', 'rowBelow', 'rowUp', 'rowDown', 'duplicateRow', 'deleteRow'),
      group('colLeft', 'colRight', 'colMoveLeft', 'colMoveRight', 'deleteColumn'),
      group('sortUp', 'sortDown'),
      group('left', 'center', 'right'),
      group('deleteTable'),
    );
    this.buttons.deleteTable.classList.add('danger');
    window.addEventListener('resize', this.reposition);
    // Hide the bar when the editor loses focus to something else, show it again on return.
    view.dom.addEventListener('blur', this.reposition);
    view.dom.addEventListener('focus', this.reposition);
  }

  update(view: EditorView): void {
    const info = view.hasFocus() || this.bar.contains(document.activeElement) ? tableAt(view.state) : undefined;
    if (!info) {
      this.bar.hidden = true;
      return;
    }
    const { buttons } = this;
    buttons.rowAbove.disabled = info.inHeader;
    buttons.deleteRow.disabled = info.inHeader || info.bodyRows <= 1;
    buttons.rowUp.disabled = info.row <= 1;
    buttons.rowDown.disabled = info.inHeader || info.row >= info.bodyRows;
    buttons.duplicateRow.disabled = info.inHeader;
    buttons.colMoveLeft.disabled = info.column <= 0;
    buttons.colMoveRight.disabled = info.column >= info.columns - 1;
    buttons.sortUp.disabled = info.bodyRows < 2;
    buttons.sortDown.disabled = info.bodyRows < 2;
    buttons.deleteColumn.disabled = info.columns <= 1;
    for (const align of ['left', 'center', 'right']) {
      buttons[align].classList.toggle('active', info.align === align);
    }
    const dom = view.nodeDOM(info.pos) as HTMLElement | null;
    const table = dom?.querySelector('table') ?? dom;
    if (table) {
      const box = table.getBoundingClientRect();
      place(this.bar, { left: box.left, top: box.top, bottom: box.bottom }, 'above');
    }
  }

  destroy(): void {
    window.removeEventListener('resize', this.reposition);
    this.view.dom.removeEventListener('blur', this.reposition);
    this.view.dom.removeEventListener('focus', this.reposition);
    this.bar.remove();
  }
}

export const tableTools = $prose((ctx) => new Plugin({ view: (view) => new TableToolbar(view, ctx) }));
