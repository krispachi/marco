// Small floating parts (menus, toolbars, popups) placed over the page. They live in
// the page element, outside the editable text, so they scroll with the document.

const page = document.querySelector('.page') as HTMLElement;

export function floating(className: string): HTMLElement {
  const element = document.createElement('div');
  element.className = `marco-floating ${className}`;
  element.hidden = true;
  // Clicks on menus must not move the cursor out of the text.
  element.addEventListener('mousedown', (event) => {
    if (!(event.target as HTMLElement).closest('input, textarea, select')) {
      event.preventDefault();
    }
  });
  page.appendChild(element);
  return element;
}

export interface Box {
  left: number;
  top: number;
  bottom: number;
}

/** Shows the element below (or above) a box given in window coordinates. */
export function place(element: HTMLElement, box: Box, where: 'below' | 'above' = 'below'): void {
  element.hidden = false;
  const pageBox = page.getBoundingClientRect();
  const width = element.offsetWidth;
  const left = Math.max(4, Math.min(box.left - pageBox.left, page.clientWidth - width - 4));
  let top = where === 'below' ? box.bottom - pageBox.top + 6 : box.top - pageBox.top - element.offsetHeight - 6;
  if (top < 0) {
    top = box.bottom - pageBox.top + 6;
  }
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
}

export function button(label: string, title: string, onClick: () => void, className = ''): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.innerHTML = label;
  element.title = title;
  element.setAttribute('aria-label', title);
  if (className) {
    element.className = className;
  }
  element.addEventListener('click', (event) => {
    event.preventDefault();
    onClick();
  });
  return element;
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Runs a function at most once per animation frame. */
export function throttleFrame(action: () => void): () => void {
  let queued = false;
  return () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        action();
      });
    }
  };
}
