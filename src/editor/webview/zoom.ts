// Zoom of the visual editor: the toolbar buttons and list, Ctrl+scroll, and
// Ctrl+= / Ctrl+- / Ctrl+0. Only the document is zoomed; menus keep their size.

import { getState, setState } from './host';

const STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const MIN = STEPS[0];
const MAX = STEPS[STEPS.length - 1];

const scroller = document.getElementById('scroller') as HTMLElement;
const list = document.getElementById('zoom') as HTMLSelectElement | null;
let scale = 1;

function show(): void {
  if (!list) {
    return;
  }
  const value = String(scale);
  let extra = list.querySelector<HTMLOptionElement>('option[data-extra]');
  const known = [...list.options].some((option) => option.value === value && !option.dataset.extra);
  if (known) {
    extra?.remove();
  } else {
    if (!extra) {
      extra = document.createElement('option');
      extra.dataset.extra = 'true';
      list.appendChild(extra);
    }
    extra.value = value;
    extra.textContent = `${Math.round(scale * 100)}%`;
  }
  list.value = value;
}

/** Zooms to `next`, keeping the point at (x, y) of the scrolling area in place. */
function setZoom(next: number, x = scroller.clientWidth / 2, y = scroller.clientHeight / 2): void {
  next = Math.round(Math.max(MIN, Math.min(MAX, next)) * 100) / 100;
  if (next === scale) {
    return;
  }
  const ratio = next / scale;
  const left = scroller.scrollLeft;
  const top = scroller.scrollTop;
  scale = next;
  document.body.style.setProperty('--marco-zoom', String(scale));
  setState({ ...getState(), zoom: scale });
  show();
  scroller.scrollLeft = (left + x) * ratio - x;
  scroller.scrollTop = (top + y) * ratio - y;
}

function step(direction: 1 | -1, x?: number, y?: number): void {
  const next = direction > 0 ? STEPS.find((value) => value > scale + 0.001) : [...STEPS].reverse().find((value) => value < scale - 0.001);
  if (next) {
    setZoom(next, x, y);
  }
}

export function setupZoom(): void {
  const saved = Number(getState().zoom);
  if (saved && saved !== 1) {
    setZoom(saved, 0, 0);
  }
  show();
  list?.addEventListener('change', () => setZoom(Number(list.value)));
  document.getElementById('zoom-in')?.addEventListener('click', () => step(1));
  document.getElementById('zoom-out')?.addEventListener('click', () => step(-1));
  scroller.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const box = scroller.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.002));
      setZoom(scale * factor, event.clientX - box.left, event.clientY - box.top);
    },
    { passive: false },
  );
  // Capture, so the keys zoom even while typing in the document.
  document.addEventListener(
    'keydown',
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey && event.key !== '+') {
        return;
      }
      if (event.key === '=' || event.key === '+') {
        step(1);
      } else if (event.key === '-') {
        step(-1);
      } else if (event.key === '0') {
        setZoom(1);
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
}
