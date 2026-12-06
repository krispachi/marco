// Repairs for the Office Math (OMML) that mathml2omml produces, so Word shows it well.
// The input is small and regular (one formula), so a minimal XML reader is enough.

interface XmlElement {
  name: string;
  /** The raw attribute text, kept as written. */
  attributes: string;
  children: XmlNode[];
}

type XmlNode = XmlElement | string;

const ZERO_WIDTH_RUN = '<m:r><m:t>​</m:t></m:r>';

// Opening and closing delimiters that Word can stretch around tall content.
const FENCES: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '|': '|',
  '‖': '‖',
  '⟨': '⟩',
  '⌊': '⌋',
  '⌈': '⌉',
};

// Containers that Word shows as a dotted placeholder box when they are empty.
const NEEDS_CONTENT = new Set(['m:e', 'm:sub', 'm:sup', 'm:lim', 'm:num', 'm:den', 'm:fName']);

/**
 * Fixes what Word would reject or show badly:
 * - an invalid style value (m:val="undefined");
 * - bare text outside a run (each text must sit in <m:r><m:t>);
 * - empty parts, which Word draws as placeholder boxes (mhchem produces them);
 * - parentheses around tall content such as matrices, which become real delimiters
 *   that grow with their content.
 */
export function sanitizeOmml(xml: string): string {
  const root = parse(xml.replace(/<m:sty m:val="undefined"\/>/g, ''));
  repair(root);
  return root.children.map(serialize).join('');
}

function repair(element: XmlElement): void {
  for (const child of element.children) {
    if (typeof child !== 'string') {
      repair(child);
    }
  }

  if (element.name !== 'm:t' && element.name !== 'w:t') {
    element.children = element.children.map((child) =>
      typeof child === 'string' && child.trim() ? parse(`<m:r><m:t xml:space="preserve">${child}</m:t></m:r>`).children[0] : child,
    );
  }

  if (NEEDS_CONTENT.has(element.name) && !element.children.some((child) => typeof child !== 'string' && !child.name.endsWith('Pr'))) {
    element.children.push(parse(ZERO_WIDTH_RUN).children[0]);
  }

  element.children = wrapFences(element.children);
}

/** Turns "(" ... ")" runs around structured content into an <m:d> delimiter. */
function wrapFences(children: XmlNode[]): XmlNode[] {
  const result: XmlNode[] = [];
  for (let i = 0; i < children.length; i++) {
    const open = runText(children[i]);
    const close = open !== undefined ? FENCES[open] : undefined;
    if (close === undefined) {
      result.push(children[i]);
      continue;
    }
    const end = children.findIndex((child, index) => index > i && runText(child) === close);
    const inner = end === -1 ? [] : children.slice(i + 1, end);
    const structured = inner.some((child) => typeof child !== 'string' && child.name !== 'm:r');
    if (!structured) {
      result.push(children[i]);
      continue;
    }
    const delimiter = parse(
      `<m:d><m:dPr><m:begChr m:val="${escapeAttribute(open!)}"/><m:endChr m:val="${escapeAttribute(close)}"/></m:dPr><m:e></m:e></m:d>`,
    ).children[0] as XmlElement;
    (delimiter.children[1] as XmlElement).children = wrapFences(inner);
    result.push(delimiter);
    i = end;
  }
  return result;
}

/** The text of a run holding nothing but text, such as <m:r><m:t>(</m:t></m:r>. */
function runText(node: XmlNode): string | undefined {
  if (typeof node === 'string' || node.name !== 'm:r') {
    return undefined;
  }
  const text = node.children.find((child): child is XmlElement => typeof child !== 'string' && child.name === 'm:t');
  if (!text || node.children.some((child) => typeof child !== 'string' && child.name !== 'm:t' && !child.name.endsWith('rPr'))) {
    return undefined;
  }
  return decode(text.children.filter((child): child is string => typeof child === 'string').join('')).trim();
}

function parse(xml: string): XmlElement {
  const root: XmlElement = { name: '', attributes: '', children: [] };
  const stack = [root];
  for (const part of xml.split(/(<[^>]+>)/)) {
    if (!part) {
      continue;
    }
    const current = stack[stack.length - 1];
    if (part.startsWith('</')) {
      if (stack.length > 1) {
        stack.pop();
      }
    } else if (part.startsWith('<?') || part.startsWith('<!')) {
      continue;
    } else if (part.startsWith('<')) {
      const match = /^<([^\s/>]+)([\s\S]*?)(\/?)>$/.exec(part);
      if (!match) {
        continue;
      }
      const element: XmlElement = { name: match[1], attributes: match[2], children: [] };
      current.children.push(element);
      if (!match[3]) {
        stack.push(element);
      }
    } else {
      current.children.push(part);
    }
  }
  return root;
}

function serialize(node: XmlNode): string {
  if (typeof node === 'string') {
    return node;
  }
  if (node.children.length === 0) {
    return `<${node.name}${node.attributes}/>`;
  }
  return `<${node.name}${node.attributes}>${node.children.map(serialize).join('')}</${node.name}>`;
}

function decode(text: string): string {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function escapeAttribute(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
