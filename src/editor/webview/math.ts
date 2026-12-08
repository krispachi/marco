import { $markSchema, $nodeSchema, $remark } from '@milkdown/kit/utils';
import remarkMath from 'remark-math';

// Math in the visual editor is kept as editable LaTeX source, styled so it stands out:
// inline math is a mark (like inline code) and display math a code-like block. The
// Markdown writer turns them back into $...$ and $$...$$.

const mathRemark = $remark('marcoMath', () => remarkMath);

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * Applies the same rule for single dollars as the exporter (Pandoc's): the text right
 * inside the dollars may not start or end with a space, and the closing dollar may not
 * be followed by a digit. So "$5 and $10" stays text instead of becoming math.
 */
const pandocDollars = $remark('marcoPandocDollars', () => () => (tree: unknown, file: unknown) => {
  const source = String(file ?? '');
  const visit = (node: MdNode) => {
    if (!node.children) {
      return;
    }
    node.children = node.children.map((child) => {
      visit(child);
      const start = child.position?.start.offset;
      const end = child.position?.end.offset;
      if (child.type !== 'inlineMath' || start === undefined || end === undefined) {
        return child;
      }
      const raw = source.slice(start, end);
      const value = child.value ?? '';
      const single = raw.startsWith('$') && !raw.startsWith('$$');
      const valid = !single || (!/^\s|\s$/.test(value) && value.length > 0 && !/^\d/.test(source.charAt(end)));
      return valid ? child : { type: 'text', value: raw, position: child.position };
    });
  };
  visit(tree as MdNode);
});

const mathInline = $markSchema('math_inline', () => ({
  priority: 100,
  code: true,
  inclusive: false,
  excludes: '_',
  parseDOM: [{ tag: 'code.marco-math-inline' }],
  toDOM: () => ['code', { class: 'marco-math-inline' }],
  parseMarkdown: {
    match: (node) => node.type === 'inlineMath',
    runner: (state, node, markType) => {
      state.openMark(markType);
      state.addText(String(node.value ?? ''));
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === 'math_inline',
    runner: (state, mark, node) => {
      state.withMark(mark, 'inlineMath', node.text ?? '');
      return true;
    },
  },
}));

const mathBlock = $nodeSchema('math_block', () => ({
  content: 'text*',
  group: 'block',
  marks: '',
  defining: true,
  code: true,
  parseDOM: [{ tag: 'pre.marco-math-block', preserveWhitespace: 'full' }],
  toDOM: () => ['pre', { class: 'marco-math-block' }, ['code', 0]],
  parseMarkdown: {
    match: (node) => node.type === 'math',
    runner: (state, node, type) => {
      state.openNode(type);
      const value = String(node.value ?? '');
      if (value) {
        state.addText(value);
      }
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === 'math_block',
    runner: (state, node) => {
      state.addNode('math', undefined, node.textContent);
    },
  },
}));

export const math = [mathRemark, pandocDollars, mathInline, mathBlock].flat();
