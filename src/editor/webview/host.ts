// Messaging with the extension, and settings and texts the extension passes in.

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const api = acquireVsCodeApi();

export function post(message: unknown): void {
  api.postMessage(message);
}

/** State kept by VS Code while the editor tab is hidden or moved, such as the zoom. */
export function getState(): Record<string, unknown> {
  const state = api.getState();
  return state && typeof state === 'object' ? (state as Record<string, unknown>) : {};
}

export function setState(state: Record<string, unknown>): void {
  api.setState(state);
}

const body = document.body;

/** Nonce of the page's script, needed to load the Mermaid script later. */
export const nonce = (document.currentScript as HTMLScriptElement | null)?.nonce ?? '';
export const mermaidSrc = body.dataset.mermaidSrc ?? '';

const strings: Record<string, string> = JSON.parse(body.dataset.strings ?? '{}');

/** A translated text, given by the extension. Falls back to the English key. */
export function t(text: string): string {
  return strings[text] ?? text;
}

/** Document settings that change how things are drawn, sent by the extension. */
export const features = {
  math: true,
  mermaid: true,
  mermaidTheme: 'default',
  codeTheme: '',
  tocMinLevel: 1,
  tocMaxLevel: 3,
  /** The math macros, as JSON: only compared, so a change redraws the formulas. */
  mathMacros: '',
};

const listeners = new Set<() => void>();

/** Called when the settings above change, so drawn formulas and diagrams are redone. */
export function onFeaturesChanged(listener: () => void): void {
  listeners.add(listener);
}

export function setFeatures(next: typeof features): void {
  const changed = JSON.stringify(next) !== JSON.stringify(features);
  Object.assign(features, next);
  if (changed) {
    mathCache.clear();
    listeners.forEach((listener) => listener());
  }
}

// ---------------------------------------------------------------- math

// Formulas are drawn by the extension with the same KaTeX setup as the exports
// (macros, mhchem). Requests made in the same moment are sent together.
const mathCache = new Map<string, string>();
const waiting = new Map<string, Array<(html: string) => void>>();
let batch: Array<{ tex: string; display: boolean }> = [];
let nextRequest = 0;

export function renderMath(tex: string, display: boolean): Promise<string> {
  const key = `${display ? 'D' : 'I'}${tex}`;
  const cached = mathCache.get(key);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve) => {
    const callbacks = waiting.get(key);
    if (callbacks) {
      callbacks.push(resolve);
      return;
    }
    waiting.set(key, [resolve]);
    batch.push({ tex, display });
    if (batch.length === 1) {
      queueMicrotask(() => {
        post({ type: 'renderMath', id: ++nextRequest, items: batch });
        batch = [];
      });
    }
  });
}

export function receiveMath(items: Array<{ tex: string; display: boolean; html: string }>): void {
  for (const item of items) {
    const key = `${item.display ? 'D' : 'I'}${item.tex}`;
    mathCache.set(key, item.html);
    if (mathCache.size > 500) {
      mathCache.delete(mathCache.keys().next().value as string);
    }
    waiting.get(key)?.forEach((resolve) => resolve(item.html));
    waiting.delete(key);
  }
}

// ---------------------------------------------------------------- requests with an answer

const answers = new Map<number, (value: unknown) => void>();
let nextAnswer = 0;

/** Sends a request that the extension answers with { type: 'answer', id, value }. */
export function request<T>(message: Record<string, unknown>): Promise<T | undefined> {
  const id = ++nextAnswer;
  return new Promise((resolve) => {
    answers.set(id, resolve as (value: unknown) => void);
    post({ ...message, id });
  });
}

export function receiveAnswer(id: number, value: unknown): void {
  answers.get(id)?.(value);
  answers.delete(id);
}
