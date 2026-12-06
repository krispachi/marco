import { parse as parseYaml } from 'yaml';

export interface FrontMatterResult {
  /** Parsed YAML data, or an empty object when there is no front matter. */
  data: Record<string, unknown>;
  /** The Markdown source without the front matter block. */
  body: string;
  /** Set when a front matter block exists but is not valid YAML. */
  error?: string;
}

// A front matter block must start on the very first line with "---" and end with
// "---" or "..." on a line of its own. A leading BOM is allowed.
const FRONT_MATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export function extractFrontMatter(source: string): FrontMatterResult {
  const match = FRONT_MATTER.exec(source);
  if (!match) {
    return { data: {}, body: source };
  }

  const body = source.slice(match[0].length);
  try {
    const parsed: unknown = parseYaml(match[1]);
    const data = isPlainObject(parsed) ? parsed : {};
    return { data, body };
  } catch (error) {
    return { data: {}, body, error: error instanceof Error ? error.message : String(error) };
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
