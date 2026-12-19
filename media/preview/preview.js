// Script of the preview webview. It only displays what the extension sends and
// reports what the user does; all rendering happens in the extension.
(function () {
  const vscode = acquireVsCodeApi();
  const script = document.currentScript;
  const nonce = script.nonce;
  const frontMatterLabel = script.dataset.frontMatterLabel;
  const filesLabel = script.dataset.filesLabel || '{0} files';
  const missingLabel = script.dataset.missingLabel || 'not found';
  const mermaidSrc = document.body.dataset.mermaidSrc;

  const pageLabel = script.dataset.pageLabel || 'Page {0}';
  const pageCountLabel = script.dataset.pageCountLabel || '{0} pages';
  const review = document.body.dataset.mode === 'review';

  const state = Object.assign({ zoom: 'fit', customize: review, pages: true }, vscode.getState());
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
      case 'source':
        setSource(message.text);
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
    schedulePageLines();
    showMessage(message.warnings, false);
    applyToolbar(message.toolbar);
    if (review && message.review) {
      $('#always').checked = message.review.always;
    }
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

  const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

  function currentScale() {
    if (state.zoom !== 'fit') {
      return Number(state.zoom) || 1;
    }
    const ruler = document.createElement('div');
    ruler.style.cssText = `position:absolute;visibility:hidden;width:${page.width}`;
    document.body.appendChild(ruler);
    const pageWidth = ruler.offsetWidth || 794;
    ruler.remove();
    return Math.max(0.25, Math.min(1.5, (viewport.clientWidth - 48) / pageWidth));
  }

  function applyZoom() {
    pageElement.style.zoom = String(currentScale());
  }

  // Shows a zoom that is not in the list (such as 110% from the buttons) in the list too.
  function showZoom() {
    const known = [...zoom.options].some((option) => option.value === state.zoom && !option.dataset.extra);
    const extra = zoom.querySelector('option[data-extra]');
    if (known) {
      extra?.remove();
    } else {
      const option = extra || document.createElement('option');
      option.dataset.extra = 'true';
      option.value = state.zoom;
      option.textContent = `${Math.round(Number(state.zoom) * 100)}%`;
      if (!extra) {
        zoom.appendChild(option);
      }
    }
    zoom.value = state.zoom;
  }

  /** Zooms to `scale`, keeping the point at (x, y) of the preview area in place. */
  function setZoom(scale, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
    const before = currentScale();
    scale = Math.round(Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS.at(-1), scale)) * 100) / 100;
    const left = viewport.scrollLeft;
    const top = viewport.scrollTop;
    state.zoom = String(scale);
    vscode.setState(state);
    showZoom();
    applyZoom();
    const ratio = scale / before;
    viewport.scrollLeft = (left + x) * ratio - x;
    viewport.scrollTop = (top + y) * ratio - y;
    if (state.pages) {
      drawPageLines();
    }
  }

  function stepZoom(direction, x, y) {
    const scale = currentScale();
    const next = direction > 0
      ? ZOOM_STEPS.find((step) => step > scale + 0.001)
      : [...ZOOM_STEPS].reverse().find((step) => step < scale - 0.001);
    if (next) {
      setZoom(next, x, y);
    }
  }

  showZoom();
  zoom.addEventListener('change', () => {
    if (zoom.value === 'fit') {
      state.zoom = 'fit';
      vscode.setState(state);
      showZoom();
      applyZoom();
    } else {
      setZoom(Number(zoom.value));
    }
  });
  $('#zoom-in')?.addEventListener('click', () => stepZoom(1));
  $('#zoom-out')?.addEventListener('click', () => stepZoom(-1));
  // Ctrl+scroll (and pinch on a touchpad, which arrives as Ctrl+scroll) zooms at the pointer.
  viewport.addEventListener('wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }
    event.preventDefault();
    const box = viewport.getBoundingClientRect();
    const factor = Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.002));
    setZoom(currentScale() * factor, event.clientX - box.left, event.clientY - box.top);
  }, { passive: false });
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')) {
      return;
    }
    if (event.key === '=' || event.key === '+') {
      stepZoom(1);
    } else if (event.key === '-' || event.key === '_') {
      stepZoom(-1);
    } else if (event.key === '0') {
      setZoom(1);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }, true);
  window.addEventListener('resize', () => state.zoom === 'fit' && applyZoom());

  // ---------------------------------------------------------------- page lines

  // Where the pages of the PDF will probably end, worked out from the page height and
  // the blocks' heights. The browser decides the real breaks when printing, so this is
  // a close guess: blocks that must not be split move to the next page as a whole.
  const pageLines = document.createElement('div');
  pageLines.id = 'page-lines';
  pageElement.appendChild(pageLines);
  const pagesToggle = $('#toggle-pages');
  const pageCount = $('#page-count');

  function contentHeight() {
    const margin = page.margin || {};
    const ruler = document.createElement('div');
    ruler.style.cssText = `position:absolute;visibility:hidden;height:calc(${page.height} - ${margin.top || '2.54cm'} - ${margin.bottom || '2.54cm'})`;
    pageElement.appendChild(ruler);
    const height = ruler.offsetHeight;
    ruler.remove();
    return height;
  }

  function avoidsBreak(element) {
    const inner = element.children.length === 1 ? element.firstElementChild : null;
    return [element, inner].some((item) => item && getComputedStyle(item).breakInside === 'avoid');
  }

  function findBreaks() {
    const height = contentHeight();
    if (height < 20) {
      return [];
    }
    const origin = content.offsetTop;
    const breaks = [];
    let pageStart = 0;
    let previous = null;
    for (const block of content.children) {
      const top = block.offsetTop - origin;
      if (block.classList.contains('page-break')) {
        breaks.push(top);
        pageStart = top;
        previous = null;
        continue;
      }
      const bottom = top + block.offsetHeight;
      while (bottom - pageStart > height + 0.5) {
        let at = top > pageStart && block.offsetHeight <= height && avoidsBreak(block) ? top : pageStart + height;
        // A heading is not left alone at the end of a page.
        if (at === top && previous && /^H[1-6]$/.test(previous.tagName) && previous.offsetTop - origin > pageStart) {
          at = previous.offsetTop - origin;
        }
        breaks.push(at);
        pageStart = at;
      }
      previous = block;
    }
    return breaks;
  }

  function drawPageLines() {
    pageLines.textContent = '';
    if (!pageElement.isConnected || !content.firstElementChild) {
      pageCount.textContent = '';
      return;
    }
    const breaks = findBreaks();
    pageCount.textContent = pageCountLabel.replace('{0}', String(breaks.length + 1));
    pageLines.hidden = !state.pages;
    if (!state.pages) {
      return;
    }
    const origin = content.offsetTop;
    breaks.forEach((at, index) => {
      const line = document.createElement('div');
      line.className = 'page-line';
      line.style.top = `${origin + at}px`;
      const label = document.createElement('span');
      label.textContent = pageLabel.replace('{0}', String(index + 2));
      line.appendChild(label);
      pageLines.appendChild(line);
    });
  }

  let pagesQueued = false;
  function schedulePageLines() {
    if (!pagesQueued) {
      pagesQueued = true;
      requestAnimationFrame(() => {
        pagesQueued = false;
        drawPageLines();
      });
    }
  }
  // Images and diagrams change the height after they load.
  new ResizeObserver(schedulePageLines).observe(content);

  pagesToggle.checked = state.pages;
  pagesToggle.addEventListener('change', () => {
    state.pages = pagesToggle.checked;
    vscode.setState(state);
    drawPageLines();
  });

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
    if (review || Date.now() < ignoreScrollUntil) {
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
    if (!block) {
      return;
    }
    if (review) {
      selectSourceLine(lineOf(block));
    } else {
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

  // The unit used when only a number is typed, such as "12" for the text size.
  const DEFAULT_UNITS = {
    'style.fontSize': 'pt',
    'style.paragraphSpacing': 'pt',
    'style.codeFontSize': 'pt',
    'pdf.margin': 'cm',
    'pdf.width': 'mm',
    'pdf.height': 'mm',
  };

  function withUnit(key, value) {
    const text = value.trim().replace(',', '.');
    const unit = DEFAULT_UNITS[key];
    return unit && /^\d*\.?\d+$/.test(text) && Number(text) !== 0 ? text + unit : text;
  }

  function readInput(input) {
    if (input.type === 'checkbox') {
      return input.checked;
    }
    if (input.dataset.key === 'pdf.margin') {
      const margin = {};
      for (const side of customize.querySelectorAll('[data-side]')) {
        margin[side.dataset.side] = withUnit('pdf.margin', side.value) || '2.54cm';
      }
      return margin;
    }
    return withUnit(input.dataset.key, input.value);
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
        input.value = (value && value[input.dataset.side]) || '';
      } else if (key === 'style.fontFiles') {
        continue;
      } else {
        input.value = value ?? '';
      }
      const field = input.closest('.field');
      if (field) {
        field.classList.toggle('changed', toolbar.draftKeys.includes(key));
      }
    }

    const paperCustom = customize.querySelector('.paper-custom');
    if (paperCustom) {
      paperCustom.hidden = toolbar.values['pdf.format'] !== 'Custom';
    }
    showFonts(toolbar.fonts || [], toolbar.draftKeys.includes('style.fontFiles'));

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

  // Fonts added from files: one entry per family in a small list with a Remove button,
  // and offered first in the font suggestions.
  const fontList = $('#font-files');
  const fontSelect = $('#font-file-list');
  let fontGroups = [];
  const fontSuggestions = $('#list-style\\.fontFamily') || document.getElementById('list-style.fontFamily');
  const builtInFonts = fontSuggestions ? [...fontSuggestions.options].map((option) => option.value) : [];

  function showFonts(fonts, changed) {
    if (!fontList) {
      return;
    }
    const chosen = fontSelect.value;
    const groups = new Map();
    for (const font of fonts) {
      const label = font.family || `${font.entry.split(/[\\/]/).pop()} (${missingLabel})`;
      if (!groups.has(label)) {
        groups.set(label, []);
      }
      groups.get(label).push(font.entry);
    }
    fontGroups = [...groups].map(([label, entries]) => ({ label, entries }));
    fontSelect.textContent = '';
    fontGroups.forEach((group, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = group.entries.length > 1 ? `${group.label} (${filesLabel.replace('{0}', group.entries.length)})` : group.label;
      option.title = group.entries.join('\n');
      fontSelect.appendChild(option);
    });
    const keep = fontGroups.findIndex((group) => group.label === fontSelect.dataset.label);
    fontSelect.value = keep >= 0 ? String(keep) : chosen && fontGroups[chosen] ? chosen : '0';
    fontList.hidden = fontGroups.length === 0;
    fontList.closest('.field').classList.toggle('changed', changed);
    if (fontSuggestions) {
      const families = [...new Set(fonts.map((font) => font.family).filter(Boolean))];
      fontSuggestions.textContent = '';
      for (const value of [...families, ...builtInFonts.filter((name) => !families.includes(name))]) {
        const option = document.createElement('option');
        option.value = value;
        fontSuggestions.appendChild(option);
      }
    }
  }

  $('#add-font')?.addEventListener('click', () => vscode.postMessage({ type: 'addFont' }));
  fontSelect?.addEventListener('change', () => {
    fontSelect.dataset.label = fontGroups[fontSelect.value]?.label ?? '';
  });
  $('#remove-font')?.addEventListener('click', () => {
    const group = fontGroups[fontSelect.value];
    if (group) {
      fontSelect.dataset.label = '';
      vscode.postMessage({ type: 'removeFont', entries: group.entries });
    }
  });

  $('#margin-preset')?.addEventListener('change', (event) => {
    const values = event.target.value.split(' ');
    if (values.length !== 4) {
      return;
    }
    const sides = customize.querySelectorAll('[data-side]');
    const order = ['top', 'right', 'bottom', 'left'];
    for (const side of sides) {
      side.value = values[order.indexOf(side.dataset.side)];
    }
    event.target.value = '';
    vscode.postMessage({ type: 'draft', key: 'pdf.margin', value: readInput(sides[0]) });
  });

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

  // ---------------------------------------------------------------- review before a PDF export

  // The text here is a copy for one export: changes are not written to the file.
  const source = $('#source');
  let sourceTimer;

  function setSource(text) {
    if (source) {
      source.value = text;
    }
  }

  function sendSource() {
    clearTimeout(sourceTimer);
    vscode.postMessage({ type: 'text', text: source.value });
  }

  function selectSourceLine(line) {
    const lines = source.value.split('\n');
    const target = Math.max(0, Math.min(line, lines.length - 1));
    let start = 0;
    for (let index = 0; index < target; index++) {
      start += lines[index].length + 1;
    }
    // Focusing with the caret at the line scrolls the text area to it.
    source.blur();
    source.setSelectionRange(start, start);
    source.focus();
    source.setSelectionRange(start, start + lines[target].length);
  }

  function insertPageBreak() {
    const end = source.value.indexOf('\n', source.selectionEnd);
    const at = end === -1 ? source.value.length : end;
    source.focus();
    source.setSelectionRange(at, at);
    const text = '\n\n<!-- pagebreak -->';
    // execCommand keeps the text area's own undo (Ctrl+Z) working.
    if (!document.execCommand('insertText', false, text)) {
      source.setRangeText(text, at, at, 'end');
    }
    sendSource();
  }

  if (review) {
    source.addEventListener('input', () => {
      clearTimeout(sourceTimer);
      sourceTimer = setTimeout(sendSource, 300);
    });
    $('#insert-break').addEventListener('click', insertPageBreak);
    $('#reset-text').addEventListener('click', () => vscode.postMessage({ type: 'resetText' }));
    $('#review-export').addEventListener('click', () => {
      // Send any text still waiting, so the export has the latest changes.
      vscode.postMessage({ type: 'text', text: source.value });
      vscode.postMessage({ type: 'exportReview' });
    });
    $('#review-cancel').addEventListener('click', () => vscode.postMessage({ type: 'close' }));
    $('#always').addEventListener('change', (event) => vscode.postMessage({ type: 'always', value: event.target.checked }));
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        $('#review-export').click();
      }
    });
  }

  vscode.postMessage({ type: 'ready' });
})();
