// Script of the preview webview. It only displays what the extension sends and
// reports what the user does; all rendering happens in the extension.
(function () {
  const vscode = acquireVsCodeApi();
  const script = document.currentScript;
  const nonce = script.nonce;
  const frontMatterLabel = script.dataset.frontMatterLabel;
  const mermaidSrc = document.body.dataset.mermaidSrc;

  const state = Object.assign({ zoom: 'fit', customize: false }, vscode.getState());
  const $ = (selector) => document.querySelector(selector);

  const viewport = $('#viewport');
  const pageElement = $('#page');
  const content = $('#content');
  const docCss = $('#doc-css');
  const base = $('#doc-base');
  const customize = $('#customize');
  const toggle = $('#toggle-customize');
  const zoom = $('#zoom');
  const messageBox = $('#message');
  const codeThemes = $('#code-themes');

  let page = { width: '210mm', height: '297mm', margin: {} };
  // Lines taken by the front matter, which is not part of the rendered body.
  let lineOffset = 0;
  let firstUpdate = true;
  let mermaidLoading;
  let diagramCounter = 0;
  const diagramCache = new Map();

  // ---------------------------------------------------------------- messages from the extension

  window.addEventListener('message', (event) => {
    const message = event.data;
    switch (message.type) {
      case 'update':
        update(message);
        break;
      case 'scroll':
        scrollToLine(message.line);
        break;
      case 'error':
        showMessage([message.message], true);
        break;
    }
  });

  function update(message) {
    docCss.textContent = message.css;
    base.href = message.baseHref;
    page = message.page;
    lineOffset = message.lineOffset || 0;
    applyPage();
    content.innerHTML = message.html;
    showMessage(message.warnings, false);
    applyToolbar(message.toolbar);
    if (message.mermaid) {
      void renderDiagrams(message.mermaid.theme);
    }
    if (firstUpdate) {
      firstUpdate = false;
      if (message.line > 0) {
        scrollToLine(message.line);
      }
    }
  }

  function showMessage(lines, isError) {
    const text = (lines || []).filter(Boolean).join('\n');
    messageBox.hidden = !text;
    messageBox.textContent = text;
    messageBox.classList.toggle('error', !!isError);
  }

  // ---------------------------------------------------------------- page and zoom

  function applyPage() {
    pageElement.style.width = page.width;
    pageElement.style.minHeight = page.height;
    const margin = page.margin || {};
    pageElement.style.padding = [margin.top, margin.right, margin.bottom, margin.left].map((value) => value || '2.54cm').join(' ');
    applyZoom();
  }

  function applyZoom() {
    let scale = Number(state.zoom);
    if (state.zoom === 'fit') {
      const ruler = document.createElement('div');
      ruler.style.cssText = `position:absolute;visibility:hidden;width:${page.width}`;
      document.body.appendChild(ruler);
      const pageWidth = ruler.offsetWidth || 794;
      ruler.remove();
      scale = Math.max(0.25, Math.min(1.5, (viewport.clientWidth - 48) / pageWidth));
    }
    pageElement.style.zoom = String(scale || 1);
  }

  zoom.value = state.zoom;
  zoom.addEventListener('change', () => {
    state.zoom = zoom.value;
    vscode.setState(state);
    applyZoom();
  });
  window.addEventListener('resize', () => state.zoom === 'fit' && applyZoom());

  // ---------------------------------------------------------------- scrolling with the editor

  function lineOf(element) {
    return Number(element.dataset.line) + lineOffset;
  }

  // Scrolling caused by the editor must not be sent back to the editor.
  let ignoreScrollUntil = 0;

  function scrollToLine(line) {
    ignoreScrollUntil = Date.now() + 250;
    const blocks = content.querySelectorAll('[data-line]');
    let before;
    let after;
    for (const block of blocks) {
      const blockLine = lineOf(block);
      if (blockLine <= line) {
        before = { element: block, line: blockLine };
      } else {
        after = { element: block, line: blockLine };
        break;
      }
    }
    if (!before) {
      viewport.scrollTop = 0;
      return;
    }
    const top = (element) => element.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop;
    let y = top(before.element);
    if (after && after.line > before.line) {
      y += ((top(after.element) - y) * (line - before.line)) / (after.line - before.line);
    }
    viewport.scrollTop = Math.max(0, y - 12);
  }

  // The source line at the top of the preview, between two marked blocks.
  function topLine() {
    const viewportTop = viewport.getBoundingClientRect().top;
    let before;
    for (const block of content.querySelectorAll('[data-line]')) {
      const box = block.getBoundingClientRect();
      if (box.top - viewportTop > 1) {
        if (!before) {
          return lineOf(block);
        }
        const beforeLine = lineOf(before.element);
        const span = box.top - before.top;
        const fraction = span > 0 ? (viewportTop - before.top) / span : 0;
        return Math.floor(beforeLine + Math.max(0, Math.min(1, fraction)) * (lineOf(block) - beforeLine));
      }
      before = { element: block, top: box.top };
    }
    return before ? lineOf(before.element) : 0;
  }

  let scrollTimer;
  let lastSentLine = -1;
  viewport.addEventListener('scroll', () => {
    if (Date.now() < ignoreScrollUntil) {
      return;
    }
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const line = topLine();
      if (line !== lastSentLine) {
        lastSentLine = line;
        vscode.postMessage({ type: 'scrolled', line });
      }
    }, 60);
  });

  content.addEventListener('dblclick', (event) => {
    const block = event.target.closest('[data-line]');
    if (block) {
      vscode.postMessage({ type: 'reveal', line: lineOf(block) });
    }
  });

  content.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link) {
      return;
    }
    event.preventDefault();
    const href = link.getAttribute('href');
    if (href.startsWith('#')) {
      let id = href.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch (error) {
        // Use the text as written.
      }
      const target = document.getElementById(id);
      if (target) {
        target.scrollIntoView({ block: 'start' });
      }
    } else {
      vscode.postMessage({ type: 'openLink', href });
    }
  });

  // ---------------------------------------------------------------- diagrams

  function loadMermaid() {
    mermaidLoading ??= new Promise((resolve, reject) => {
      const element = document.createElement('script');
      element.src = mermaidSrc;
      element.nonce = nonce;
      element.onload = resolve;
      element.onerror = reject;
      document.head.appendChild(element);
    });
    return mermaidLoading;
  }

  // Drawn diagrams are kept by their source, so typing elsewhere in the document
  // does not redraw every diagram on every update.
  async function renderDiagrams(theme) {
    try {
      await loadMermaid();
    } catch (error) {
      return;
    }
    window.mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme });
    for (const element of content.querySelectorAll('pre.mermaid')) {
      const source = element.textContent;
      const key = `${theme}\n${source}`;
      let svg = diagramCache.get(key);
      if (svg === undefined) {
        try {
          svg = (await window.mermaid.render(`marco-diagram-${++diagramCounter}`, source)).svg;
        } catch (error) {
          svg = `<span class="mermaid-error">${escapeText(error && error.message ? error.message : String(error))}</span>`;
        }
        diagramCache.set(key, svg);
        if (diagramCache.size > 60) {
          diagramCache.delete(diagramCache.keys().next().value);
        }
      }
      if (element.isConnected) {
        element.innerHTML = svg;
        element.setAttribute('data-processed', 'true');
      }
    }
  }

  function escapeText(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ---------------------------------------------------------------- toolbar

  function setCustomizeOpen(open) {
    state.customize = open;
    vscode.setState(state);
    customize.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('active', open);
    if (state.zoom === 'fit') {
      requestAnimationFrame(applyZoom);
    }
  }
  setCustomizeOpen(state.customize);
  toggle.addEventListener('click', () => setCustomizeOpen(!state.customize));

  for (const button of document.querySelectorAll('[data-export]')) {
    button.addEventListener('click', () => vscode.postMessage({ type: 'export', format: button.dataset.export }));
  }
  for (const button of document.querySelectorAll('[data-save]')) {
    button.addEventListener('click', () => vscode.postMessage({ type: 'save', target: button.dataset.save }));
  }
  $('#discard').addEventListener('click', () => vscode.postMessage({ type: 'discard' }));
  $('#open-settings').addEventListener('click', () => vscode.postMessage({ type: 'openSettings' }));

  for (const input of customize.querySelectorAll('[data-key]')) {
    const send = () => vscode.postMessage({ type: 'draft', key: input.dataset.key, value: readInput(input) });
    if (input.type === 'color') {
      let timer;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(send, 150);
      });
    } else {
      input.addEventListener('change', send);
      if (input.type === 'text') {
        input.addEventListener('keydown', (event) => event.key === 'Enter' && send());
      }
    }
  }
  for (const button of customize.querySelectorAll('[data-reset]')) {
    button.addEventListener('click', () => vscode.postMessage({ type: 'draft', key: button.dataset.reset, value: '' }));
  }

  function readInput(input) {
    if (input.type === 'checkbox') {
      return input.checked;
    }
    if (input.dataset.key === 'pdf.margin') {
      const value = input.value.trim() || '2.54cm';
      return { top: value, right: value, bottom: value, left: value };
    }
    return input.value.trim();
  }

  function applyToolbar(toolbar) {
    if (codeThemes.options.length === 0 && toolbar.codeThemes.length > 0) {
      fillCodeThemes(toolbar.codeThemes);
    }

    for (const input of customize.querySelectorAll('[data-key]')) {
      // Never overwrite a field the user is typing in.
      if (input === document.activeElement && input.type === 'text') {
        continue;
      }
      const key = input.dataset.key;
      const value = toolbar.values[key];
      if (input.type === 'checkbox') {
        input.checked = !!value;
      } else if (input.type === 'color') {
        input.value = toHexColor(value) || toolbar.themeColors[key] || '#000000';
        input.classList.toggle('uses-theme', !value);
      } else if (key === 'pdf.margin') {
        const sides = [value.top, value.right, value.bottom, value.left];
        input.value = sides.every((side) => side === sides[0]) ? sides[0] : '';
      } else {
        input.value = value ?? '';
      }
      const field = input.closest('.field');
      if (field) {
        field.classList.toggle('changed', toolbar.draftKeys.includes(key));
      }
    }

    const hasDraft = toolbar.draftKeys.length > 0;
    $('#draft-note').hidden = !hasDraft;
    for (const button of customize.querySelectorAll('[data-save], #discard')) {
      button.disabled = !hasDraft;
    }
    $('#save-workspace').hidden = !toolbar.hasWorkspace;

    const note = $('#front-matter-note');
    note.hidden = toolbar.frontMatterKeys.length === 0;
    note.textContent = `${frontMatterLabel} ${toolbar.frontMatterKeys.join(', ')}`;
  }

  function fillCodeThemes(themes) {
    for (const dark of [false, true]) {
      const group = document.createElement('optgroup');
      group.label = dark ? codeThemes.dataset.dark : codeThemes.dataset.light;
      for (const theme of themes.filter((item) => item.dark === dark)) {
        const option = document.createElement('option');
        option.value = theme.id;
        option.textContent = theme.name;
        group.appendChild(option);
      }
      codeThemes.appendChild(group);
    }
  }

  // Color settings accept any CSS color; the color picker only takes #rrggbb.
  function toHexColor(value) {
    if (!value) {
      return '';
    }
    const probe = document.createElement('span');
    probe.style.color = value;
    if (!probe.style.color) {
      return '';
    }
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g) || [];
    probe.remove();
    return '#' + rgb.slice(0, 3).map((channel) => Math.round(Number(channel)).toString(16).padStart(2, '0')).join('');
  }

  vscode.postMessage({ type: 'ready' });
})();
