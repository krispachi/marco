// Reads and writes simple top-level "key: value" lines of front matter text (without
// the --- fences), for the title and author fields of the visual editor. Other lines,
// comments and nested values are left exactly as they are.

function linePattern(key: string): RegExp {
  return new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*:(.*)$`, 'm');
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  // A plain value ends where a comment starts.
  return trimmed.replace(/\s+#.*$/, '');
}

/** The value of a top-level key, or '' when it is missing or not a single-line value. */
export function readYamlValue(text: string, key: string): string {
  const match = linePattern(key).exec(text);
  if (!match) {
    return '';
  }
  const value = match[1].trim();
  // Block values (|, >) and lists or maps on the next lines are not simple text.
  if (value === '' || /^[|>]/.test(value)) {
    return '';
  }
  return unquote(value);
}

/** Quotes a value when YAML would read it as something other than plain text. */
function quote(value: string): string {
  const plain =
    /^[^\s\-?:,[\]{}#&*!|>'"%@`][^#]*$/.test(value) &&
    !/:\s|\s$/.test(value) &&
    !/^(true|false|yes|no|on|off|null|~|[-+]?[\d.]+(e[-+]?\d+)?)$/i.test(value);
  return plain ? value : JSON.stringify(value);
}

/** Sets (or removes, when empty) a top-level key, keeping every other line unchanged. */
export function writeYamlValue(text: string, key: string, value: string): string {
  const pattern = linePattern(key);
  const clean = value.replace(/[\r\n]+/g, ' ');
  if (pattern.test(text)) {
    if (!clean.trim()) {
      return text.replace(new RegExp(`${pattern.source}\\r?\\n?`, 'm'), '');
    }
    return text.replace(pattern, () => `${key}: ${quote(clean)}`);
  }
  if (!clean.trim()) {
    return text;
  }
  const line = `${key}: ${quote(clean)}`;
  return text.trim() ? `${text.replace(/\s+$/, '')}\n${line}` : line;
}
