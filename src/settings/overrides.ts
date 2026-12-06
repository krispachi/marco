import { isPlainObject } from '../markdown/frontMatter';
import type { DocumentOptions } from '../types';

const OVERRIDABLE_SECTIONS = ['style', 'pdf', 'image', 'markdown', 'html', 'docx'] as const;

// Settings whose value is a map with keys chosen by the user, such as math macros.
// Their keys are merged as they are instead of being checked against the defaults.
const FREE_FORM_MAPS = new Set(['markdown.mathMacros']);

/**
 * Applies per-document overrides from front matter, for example:
 *
 *   ---
 *   pdf:
 *     format: Letter
 *     margin: { top: 25mm }
 *   style:
 *     linkColor: "#0055aa"
 *   ---
 *
 * Only keys that already exist in the settings are accepted, and a value must have
 * the same type as the setting it replaces. Anything else is reported back so the
 * user can see why an override had no effect.
 */
export function applyOverrides(
  base: DocumentOptions,
  overrides: Record<string, unknown>,
): { options: DocumentOptions; ignored: string[]; applied: string[] } {
  const options = structuredClone(base);
  const ignored: string[] = [];
  const applied: string[] = [];

  for (const section of OVERRIDABLE_SECTIONS) {
    const values = overrides[section];
    if (values === undefined) {
      continue;
    }
    if (!isPlainObject(values)) {
      ignored.push(section);
      continue;
    }
    mergeInto(options[section] as unknown as Record<string, unknown>, values, section, ignored, applied);
  }

  return { options, ignored, applied };
}

/** Turns { "style.fontSize": "12pt" } into { style: { fontSize: "12pt" } }. */
export function nestDraft(draft: Record<string, unknown>): Record<string, unknown> {
  const nested: Record<string, Record<string, unknown>> = {};
  for (const [key, value] of Object.entries(draft)) {
    const [section, ...rest] = key.split('.');
    if (rest.length > 0) {
      (nested[section] ??= {})[rest.join('.')] = value;
    }
  }
  return nested;
}

function mergeInto(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  path: string,
  ignored: string[],
  applied: string[],
): void {
  for (const [key, value] of Object.entries(source)) {
    const keyPath = `${path}.${key}`;
    if (!Object.prototype.hasOwnProperty.call(target, key)) {
      ignored.push(keyPath);
      continue;
    }

    const current = target[key];
    if (FREE_FORM_MAPS.has(keyPath)) {
      if (isPlainObject(value)) {
        target[key] = { ...(current as object), ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, String(v)])) };
        applied.push(keyPath);
      } else {
        ignored.push(keyPath);
      }
    } else if (isPlainObject(current)) {
      if (isPlainObject(value)) {
        mergeInto(current, value, keyPath, ignored, applied);
      } else {
        ignored.push(keyPath);
      }
    } else if (Array.isArray(current)) {
      if (Array.isArray(value)) {
        target[key] = value.map(String);
        applied.push(keyPath);
      } else {
        ignored.push(keyPath);
      }
    } else if (typeof current === 'string' && (typeof value === 'string' || typeof value === 'number')) {
      // YAML turns values like 12 or 1.5 into numbers; for CSS settings they are still valid text.
      target[key] = String(value);
      applied.push(keyPath);
    } else if (typeof value === typeof current) {
      target[key] = value;
      applied.push(keyPath);
    } else {
      ignored.push(keyPath);
    }
  }
}
