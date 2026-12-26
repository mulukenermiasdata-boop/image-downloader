/**
 * A working set that survives reloads.
 *
 * The side panel is tied to one tab and forgets everything when it closes.
 * A page can keep what you found across sessions, which is the one thing it
 * can be that an extension panel cannot, so results can be collected from
 * many sites over an afternoon and taken away together.
 *
 * Only metadata and addresses are stored, never pixels: the thumbnails are
 * loaded from their hosts the same way the rest of the page loads images.
 * Nothing is sent anywhere, which is the point.
 *
 * Exposed as window.ErmazSaved.
 */
(function (global) {
  'use strict';

  const KEY = 'ermaz.images.saved.v1';
  /** Enough for a long session, far short of the storage quota. */
  const LIMIT = 300;

  let entries = [];
  let confirmingClear = false;
  let panel, list, summary, exportBtn, copyBtn, clearBtn, countPill;

  function el(id) { return document.getElementById(id); }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function load() {
    try {
      const raw = global.localStorage.getItem(KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      entries = Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      // Private mode, a full quota, or something else wrote nonsense here.
      entries = [];
    }
  }

  function persist() {
    try {
      global.localStorage.setItem(KEY, JSON.stringify(entries));
      return true;
    } catch (_) {
      return false;
    }
  }

  function has(inputUrl, bestUrl) {
    return entries.some((entry) => entry.inputUrl === inputUrl && entry.bestUrl === bestUrl);
  }

  function add(entry) {
    if (has(entry.inputUrl, entry.bestUrl)) return 'already';
    entries.unshift(Object.assign({
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8),
      savedAt: new Date().toISOString(),
      note: ''
    }, entry));
    if (entries.length > LIMIT) entries.length = LIMIT;
    const stored = persist();
    render();
    return stored ? 'saved' : 'unstored';
  }

  function remove(id) {
    entries = entries.filter((entry) => entry.id !== id);
    persist();
    render();
  }

  function shortDate(iso) {
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
      ' ' + date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return url; }
  }

  function row(entry) {
    const engine = global.ErmazImageEngine;
    const item = document.createElement('li');
    item.className = 'saved-item';

    const thumb = document.createElement('img');
    thumb.className = 'saved-thumb';
    thumb.referrerPolicy = 'no-referrer';
    thumb.loading = 'lazy';
    thumb.src = entry.bestUrl || entry.inputUrl;
    thumb.alt = '';
    item.appendChild(thumb);

    const main = document.createElement('div');
    main.className = 'saved-main';

    const title = document.createElement('p');
    title.className = 'saved-title';
    title.textContent = hostOf(entry.bestUrl || entry.inputUrl);
    main.appendChild(title);

    const facts = document.createElement('p');
    facts.className = 'saved-facts mono';
    const bits = [];
    if (entry.width) bits.push(entry.width + ' x ' + entry.height);
    if (entry.from) bits.push('from ' + entry.from);
    if (entry.format) bits.push(entry.format);
    if (entry.bytes && engine) bits.push(engine.formatBytes(entry.bytes));
    bits.push(shortDate(entry.savedAt));
    facts.textContent = bits.join('  \u00b7  ');
    main.appendChild(facts);

    const link = document.createElement('a');
    link.className = 'saved-url';
    link.href = entry.bestUrl || entry.inputUrl;
    link.target = '_blank';
    link.rel = 'noreferrer noopener';
    link.textContent = entry.bestUrl || entry.inputUrl;
    main.appendChild(link);

    if (entry.verdict) {
      const verdict = document.createElement('p');
      verdict.className = 'saved-verdict';
      verdict.textContent = entry.verdict;
      main.appendChild(verdict);
    }

    const noteField = document.createElement('input');
    noteField.type = 'text';
    noteField.className = 'saved-note';
    noteField.placeholder = 'Add a note';
    noteField.value = entry.note || '';
    noteField.setAttribute('aria-label', 'Note');
    noteField.addEventListener('change', () => {
      entry.note = noteField.value;
      persist();
    });
    main.appendChild(noteField);

    item.appendChild(main);

    const actions = document.createElement('div');
    actions.className = 'saved-actions';

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'btn btn-secondary btn-xs';
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(entry.bestUrl || entry.inputUrl).then(() => {
        copy.textContent = 'Copied';
        setTimeout(() => { copy.textContent = 'Copy'; }, 1200);
      }).catch(() => {});
    });
    actions.appendChild(copy);

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'btn btn-secondary btn-xs';
    open.textContent = 'Check again';
    open.addEventListener('click', () => {
      // The fragment, not the query string, so the address is not sent to
      // the server on the way back in.
      global.location.hash = 'url=' + encodeURIComponent(entry.inputUrl);
      global.location.reload();
    });
    actions.appendChild(open);

    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'btn btn-secondary btn-xs';
    drop.textContent = 'Remove';
    drop.addEventListener('click', () => remove(entry.id));
    actions.appendChild(drop);

    item.appendChild(actions);
    return item;
  }

  function render() {
    if (!list) return;
    clear(list);

    if (countPill) {
      countPill.textContent = entries.length ? String(entries.length) : '';
      countPill.hidden = entries.length === 0;
    }

    const empty = entries.length === 0;
    if (exportBtn) exportBtn.disabled = empty;
    if (copyBtn) copyBtn.disabled = empty;
    if (clearBtn) clearBtn.disabled = empty;

    if (empty) {
      summary.textContent = 'Nothing kept yet. Check an address, then press Keep this result.';
      const hint = document.createElement('li');
      hint.className = 'saved-empty';
      hint.textContent =
        'What you keep stays in this browser between visits. It is never uploaded, ' +
        'so clearing your browser data clears it too.';
      list.appendChild(hint);
      return;
    }

    summary.textContent = entries.length + (entries.length === 1 ? ' result kept' : ' results kept') +
      ', stored in this browser only';
    for (const entry of entries) list.appendChild(row(entry));
  }

  function exportCsv() {
    const engine = global.ErmazImageEngine;
    if (!engine || entries.length === 0) return;
    const headers = ['saved_at', 'input_url', 'best_url', 'width', 'height', 'format', 'bytes', 'why_tried', 'finding', 'note'];
    const lines = [headers.join(',')];
    for (const entry of entries) {
      lines.push([
        entry.savedAt, entry.inputUrl, entry.bestUrl, entry.width || '', entry.height || '',
        entry.format || '', entry.bytes || '', entry.from || '', entry.verdict || '', entry.note || ''
      ].map(engine.csvSafeCell).join(','));
    }
    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = 'kept-images.csv';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(href);
  }

  function bind() {
    panel = el('panel-saved');
    if (!panel) return;
    list = el('saved-list');
    summary = el('saved-summary');
    exportBtn = el('saved-export-btn');
    copyBtn = el('saved-copy-btn');
    clearBtn = el('saved-clear-btn');
    countPill = el('saved-count');

    exportBtn.addEventListener('click', exportCsv);

    copyBtn.addEventListener('click', () => {
      if (!navigator.clipboard || entries.length === 0) return;
      const text = entries.map((entry) => entry.bestUrl || entry.inputUrl).join('\n');
      navigator.clipboard.writeText(text).then(() => {
        copyBtn.textContent = 'Copied ' + entries.length;
        setTimeout(() => { copyBtn.textContent = 'Copy every address'; }, 1500);
      }).catch(() => {});
    });

    // Two presses rather than a browser dialog, which blocks the page.
    clearBtn.addEventListener('click', () => {
      if (!confirmingClear) {
        confirmingClear = true;
        clearBtn.textContent = 'Press again to clear everything';
        clearBtn.classList.add('is-danger');
        setTimeout(() => {
          confirmingClear = false;
          clearBtn.textContent = 'Clear all';
          clearBtn.classList.remove('is-danger');
        }, 4000);
        return;
      }
      confirmingClear = false;
      clearBtn.textContent = 'Clear all';
      clearBtn.classList.remove('is-danger');
      entries = [];
      persist();
      render();
    });

    load();
    render();
  }

  global.ErmazSaved = { bind, add, has, count: () => entries.length };
})(window);
