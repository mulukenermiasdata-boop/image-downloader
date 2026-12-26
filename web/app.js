/**
 * Page behaviour for the web app.
 *
 * Every row is built with createElement and textContent. No markup is ever
 * assembled from a string, because the addresses rendered here come from a
 * query parameter a stranger can set.
 */
(function () {
  'use strict';

  const engine = window.ErmazImageEngine;
  if (!engine) return;

  let activeStageUrl = '';
  let lastBatchRows = [];

  /* ------------------------------------------------------------------ *
   * Tabs
   * ------------------------------------------------------------------ */

  const tabButtons = document.querySelectorAll('.tab-btn');
  const panels = {
    single: document.getElementById('panel-single'),
    batch: document.getElementById('panel-batch'),
    converter: document.getElementById('panel-converter'),
    saved: document.getElementById('panel-saved')
  };

  function switchTab(name) {
    if (!panels[name]) return;
    tabButtons.forEach((button) => {
      button.classList.toggle('is-active', button.getAttribute('data-tab') === name);
      button.setAttribute('aria-selected', String(button.getAttribute('data-tab') === name));
    });
    Object.keys(panels).forEach((key) => {
      panels[key].hidden = key !== name;
    });
  }

  tabButtons.forEach((button) => {
    button.addEventListener('click', () => switchTab(button.getAttribute('data-tab')));
  });

  /* ------------------------------------------------------------------ *
   * Single address
   * ------------------------------------------------------------------ */

  const probeForm = document.getElementById('probe-form');
  const urlInput = document.getElementById('image-url-input');
  const submitBtn = document.getElementById('probe-submit-btn');
  const statusBar = document.getElementById('single-status');
  const stageCard = document.getElementById('stage-card');
  const stageMeta = document.getElementById('stage-meta');
  const stageFindings = document.getElementById('stage-findings');
  const stageViewport = document.getElementById('stage-viewport');
  const stageImage = document.getElementById('stage-image');
  const stageOpenLink = document.getElementById('stage-open-link');
  const stageCopyBtn = document.getElementById('stage-copy-btn');
  const resultsCard = document.getElementById('results-card');
  const resultsSummary = document.getElementById('results-summary');
  const resultsTbody = document.getElementById('results-tbody');

  function setSingleStatus(message, kind) {
    statusBar.hidden = false;
    statusBar.textContent = message;
    statusBar.className = 'status-bar' + (kind ? ' is-' + kind : '');
  }

  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function appendCell(tr, text, className) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    tr.appendChild(td);
    return td;
  }

  let stagedRow = null;
  let stagedStart = null;
  let findingSummary = '';

  function showInStage(row, start) {
    if (!row || !row.ok || !engine.isSafeHttpUrl(row.url)) return;
    activeStageUrl = row.url;
    stagedRow = row;
    stagedStart = start || null;
    stageCard.hidden = false;
    stageImage.referrerPolicy = 'no-referrer';
    stageImage.src = row.url;
    stageOpenLink.href = row.url;

    const parts = [
      row.width + ' x ' + row.height,
      engine.formatMegapixels(row.width, row.height),
      engine.formatAspectRatio(row.width, row.height)
    ];
    const format = engine.inferFormat(row.url);
    if (format) parts.push(format);
    const size = engine.formatBytes(row.bytes);
    if (size) parts.push(size);
    stageMeta.textContent = parts.join('  \u00b7  ');

    renderFindings(row, start);
    readPixels(row, start);
  }

  /* ------------------------------------------------------------------ *
   * Reading the actual image
   *
   * Dimensions come free from an <img>. Everything else worth knowing is in
   * the bytes, and the bytes need a host that allows a cross-origin read.
   * Where that is refused, the page says so instead of guessing.
   * ------------------------------------------------------------------ */

  const analysis = new Map();

  function note(kind, label, detail) {
    return { kind, label, detail };
  }

  /** Shape first, since it needs no network, then whatever the bytes said. */
  function renderFindings(row, start) {
    const notes = [];

    if (start && start.ok && row.ok && row.url !== start.url) {
      notes.push(engine.sameShape(start, row)
        ? note('ok', 'The same shape', 'So this is the picture you gave, not a different crop of it')
        : note('warn', 'A different shape',
            engine.formatAspectRatio(start.width, start.height) + ' against ' +
            engine.formatAspectRatio(row.width, row.height) + ', so it is cropped differently'));
    }

    const read = analysis.get(row.url);
    if (read === 'pending') {
      notes.push(note('busy', 'Reading the actual image...', ''));
    } else if (read && !read.ok) {
      notes.push(note('muted', 'Pixels not readable', read.reason));
    } else if (read && read.ok) {
      const facts = [];
      if (read.format) facts.push(read.format + ' in fact, read from the file');
      facts.push(engine.formatBytes(read.bytes) + ' exactly');
      const perMp = window.ErmazAnalysis.density(read.bytes, read.width, read.height);
      if (perMp) facts.push(Math.round(perMp / 1024) + ' KB per megapixel');
      if (read.hasAlpha) facts.push('has real transparency');
      notes.push(note('ok', 'Read from the bytes', facts.join('  \u00b7  ')));

      const startRead = start ? analysis.get(start.url) : null;
      if (startRead && startRead.ok && row.url !== start.url) {
        for (const item of window.ErmazAnalysis.verdict(startRead, read, engine.sameShape(start, row))) {
          notes.push(item);
        }
      }
    }

    findingSummary = notes
      .filter((item) => item.kind === 'ok' || item.kind === 'warn' || item.kind === 'bad')
      .map((item) => item.label)
      .join('; ');

    clearNode(stageFindings);
    stageFindings.hidden = notes.length === 0;
    for (const item of notes) {
      const li = document.createElement('li');
      li.className = 'finding is-' + item.kind;
      const strong = document.createElement('strong');
      strong.textContent = item.label;
      li.appendChild(strong);
      if (item.detail) {
        const span = document.createElement('span');
        span.textContent = item.detail;
        li.appendChild(span);
      }
      stageFindings.appendChild(li);
    }
  }

  /** Measures the candidate, and the pasted address it is judged against. */
  async function readPixels(row, start) {
    if (!row.ok) return;
    const wanted = [row.url];
    if (start && start.ok && start.url !== row.url) wanted.push(start.url);

    const fresh = wanted.filter((url) => !analysis.has(url));
    if (fresh.length === 0) {
      renderFindings(row, start);
      return;
    }

    for (const url of fresh) analysis.set(url, 'pending');
    renderFindings(row, start);

    await Promise.all(fresh.map(async (url) => {
      try {
        analysis.set(url, await window.ErmazAnalysis.analyze(url));
      } catch (_) {
        analysis.set(url, { ok: false, reason: 'Could not be read' });
      }
    }));

    // The stage may have moved on to another candidate while this ran.
    if (activeStageUrl === row.url) renderFindings(row, start);
    for (const url of fresh) applyMeasured(url);
  }

  /** Replaces a row's guessed format and bytes with what the file says. */
  function applyMeasured(url) {
    const cells = measuredCells.get(url);
    const read = analysis.get(url);
    if (!cells || !read || read === 'pending' || !read.ok) return;
    if (read.format) {
      cells.format.textContent = read.format;
      cells.format.title = 'Read from the file itself';
      cells.format.classList.add('measured');
    }
    cells.bytes.textContent = engine.formatBytes(read.bytes) || '-';
    cells.bytes.title = 'Measured, not estimated';
    cells.bytes.classList.add('measured');
  }

  const measuredCells = new Map();

  function copyUrl(url, triggerButton) {
    if (!navigator.clipboard || !url) return;
    navigator.clipboard.writeText(url).then(() => {
      if (!triggerButton) return;
      const original = triggerButton.textContent;
      triggerButton.textContent = 'Copied';
      setTimeout(() => { triggerButton.textContent = original; }, 1200);
    }).catch(() => {
      /* Clipboard unavailable or blocked. Nothing useful to tell the user. */
    });
  }

  stageCopyBtn.addEventListener('click', () => copyUrl(activeStageUrl, stageCopyBtn));

  const stageKeepBtn = document.getElementById('stage-keep-btn');
  stageKeepBtn.addEventListener('click', () => {
    const row = stagedRow;
    if (!row || !window.ErmazSaved) return;
    const read = analysis.get(row.url);
    const measured = read && read !== 'pending' && read.ok ? read : null;
    const outcome = window.ErmazSaved.add({
      inputUrl: stagedStart ? stagedStart.url : row.url,
      bestUrl: row.url,
      width: row.width,
      height: row.height,
      format: (measured && measured.format) || engine.inferFormat(row.url) || '',
      bytes: (measured && measured.bytes) || row.bytes || 0,
      from: row.reason,
      verdict: findingSummary
    });
    stageKeepBtn.textContent =
      outcome === 'already' ? 'Already kept'
        : outcome === 'unstored' ? 'Kept for now, storage is full'
          : 'Kept';
    setTimeout(() => { stageKeepBtn.textContent = 'Keep this result'; }, 1600);
  });

  stageCard.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const backdrop = target.getAttribute('data-backdrop');
    if (backdrop) {
      stageViewport.classList.remove('bg-checker', 'bg-paper', 'bg-obsidian');
      stageViewport.classList.add('bg-' + backdrop);
      stageCard.querySelectorAll('[data-backdrop]').forEach((button) => {
        button.classList.toggle('is-active', button === target);
      });
      return;
    }

    const zoom = target.getAttribute('data-zoom');
    if (zoom) {
      stageViewport.classList.remove('zoom-fit', 'zoom-100', 'zoom-200');
      stageViewport.classList.add('zoom-' + zoom);
      stageCard.querySelectorAll('[data-zoom]').forEach((button) => {
        button.classList.toggle('is-active', button === target);
      });
    }
  });

  document.querySelectorAll('[data-preset]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const presetUrl = engine.VERIFIED_PRESETS[chip.getAttribute('data-preset')];
      if (!presetUrl) return;
      urlInput.value = presetUrl;
      runSingleProbe(presetUrl);
    });
  });

  function renderSingleResults(rows, best, start) {
    clearNode(resultsTbody);
    measuredCells.clear();
    resultsCard.hidden = false;

    const loaded = rows.filter((row) => row.ok).length;
    resultsSummary.textContent =
      rows.length + ' addresses loaded in your browser, ' + loaded + ' of them real';

    rows.forEach((row) => {
      const isBest = Boolean(best) && best.url === row.url && best.url !== start.url;
      const isStart = row.url === start.url;
      const tr = document.createElement('tr');
      if (isBest) tr.className = 'is-best';

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      if (isBest) {
        badge.className = 'badge badge-best';
        badge.textContent = 'Best';
      } else if (row.ok) {
        badge.className = 'badge badge-ok';
        badge.textContent = isStart ? 'Yours' : 'Loaded';
      } else if (row.statusLabel === 'Timed out') {
        badge.className = 'badge badge-warn';
        badge.textContent = 'Timed out';
      } else {
        badge.className = 'badge badge-err';
        badge.textContent = 'Not found';
      }
      badge.title = row.detail;
      tdStatus.appendChild(badge);
      tr.appendChild(tdStatus);

      appendCell(tr, row.ok ? row.width + ' x ' + row.height : '-', 'mono');
      appendCell(tr, row.ok ? engine.formatMegapixels(row.width, row.height) : '-', 'mono');
      appendCell(tr, row.ok ? engine.formatAspectRatio(row.width, row.height) : '-', 'mono');
      const bytesCell = appendCell(tr, row.ok ? (engine.formatBytes(row.bytes) || '-') : '-', 'mono');
      const formatCell = appendCell(tr, engine.inferFormat(row.url) || '-');
      if (row.ok) measuredCells.set(row.url, { bytes: bytesCell, format: formatCell });
      appendCell(tr, row.reason);

      const tdUrl = document.createElement('td');
      tdUrl.className = 'url-cell';
      const link = document.createElement('a');
      link.href = row.url;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      link.textContent = row.url;
      tdUrl.appendChild(link);
      tr.appendChild(tdUrl);

      const tdActions = document.createElement('td');
      const actions = document.createElement('div');
      actions.className = 'row-actions';
      if (row.ok) {
        const inspectBtn = document.createElement('button');
        inspectBtn.type = 'button';
        inspectBtn.className = 'btn btn-secondary btn-xs';
        inspectBtn.textContent = 'Inspect';
        inspectBtn.addEventListener('click', () => showInStage(row, start));
        actions.appendChild(inspectBtn);
      }
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-secondary btn-xs';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', () => copyUrl(row.url, copyBtn));
      actions.appendChild(copyBtn);
      tdActions.appendChild(actions);
      tr.appendChild(tdActions);

      resultsTbody.appendChild(tr);
    });

    for (const url of measuredCells.keys()) applyMeasured(url);

    if (window.ErmazCompare) {
      window.ErmazCompare.show(rows
        .filter((row) => row.ok)
        .map((row) => Object.assign({ best: Boolean(best) && best.url === row.url }, row)));
    }
  }

  async function runSingleProbe(rawUrl) {
    if (!engine.isSafeHttpUrl(rawUrl)) {
      setSingleStatus('That is not a web address. Paste one starting with http:// or https://.', 'err');
      return;
    }

    const candidates = engine.generateCandidates(rawUrl);
    submitBtn.disabled = true;
    stageCard.hidden = true;
    setSingleStatus('Checking ' + candidates.length + ' addresses...', '');

    const rows = await engine.probeAll(candidates, (done, total) => {
      setSingleStatus('Checking ' + total + ' addresses, ' + done + ' done...', '');
    });

    submitBtn.disabled = false;
    const start = rows[0];
    const best = engine.pickBestResult(rows);
    renderSingleResults(rows, best, start);

    if (!best) {
      setSingleStatus('Nothing loaded, not even the address you gave. Check that it opens in a tab.', 'err');
      return;
    }

    showInStage(best, start);

    const startPixels = start.ok ? start.width * start.height : 0;
    const bestPixels = best.width * best.height;

    if (best.url === start.url || bestPixels <= startPixels) {
      setSingleStatus(
        'This is already the biggest version. Nothing larger answered at any address worked out from it.',
        'ok'
      );
      return;
    }

    if (startPixels > 0) {
      const factor = bestPixels / startPixels;
      setSingleStatus(
        'Found a version with ' + (factor >= 10 ? Math.round(factor) : factor.toFixed(1)) +
        'x more pixels: ' + start.width + ' x ' + start.height + ' to ' + best.width + ' x ' + best.height + '.',
        'ok'
      );
    } else {
      setSingleStatus('Found ' + best.width + ' x ' + best.height + '.', 'ok');
    }
  }

  probeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runSingleProbe(urlInput.value);
  });

  /* ------------------------------------------------------------------ *
   * Batch
   * ------------------------------------------------------------------ */

  const batchInput = document.getElementById('batch-input');
  const batchRunBtn = document.getElementById('batch-run-btn');
  const batchExportBtn = document.getElementById('batch-export-btn');
  const batchProgress = document.getElementById('batch-progress');
  const batchResultsCard = document.getElementById('batch-results-card');
  const batchSummary = document.getElementById('batch-summary');
  const batchTbody = document.getElementById('batch-tbody');

  function appendBatchRow(row) {
    lastBatchRows.push(row);
    const tr = document.createElement('tr');
    appendCell(tr, row.inputUrl, 'url-cell');

    const tdStatus = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = 'badge ' + (row.status === 'Upgraded' ? 'badge-best'
      : row.status === 'Already biggest' ? 'badge-ok' : 'badge-err');
    badge.textContent = row.status;
    tdStatus.appendChild(badge);
    tr.appendChild(tdStatus);

    if (row.bestUrl) {
      const tdBest = document.createElement('td');
      tdBest.className = 'url-cell';
      const link = document.createElement('a');
      link.href = row.bestUrl;
      link.target = '_blank';
      link.rel = 'noreferrer noopener';
      link.textContent = row.bestUrl;
      tdBest.appendChild(link);
      tr.appendChild(tdBest);
    } else {
      appendCell(tr, '-');
    }

    appendCell(tr, row.width ? row.width + ' x ' + row.height : '-', 'mono');
    appendCell(tr, row.width ? engine.formatMegapixels(row.width, row.height) : '-', 'mono');
    appendCell(tr, row.width ? engine.formatAspectRatio(row.width, row.height) : '-', 'mono');
    appendCell(tr, (row.bestUrl && engine.inferFormat(row.bestUrl)) || '-');
    appendCell(tr, row.reason);
    batchTbody.appendChild(tr);
  }

  batchRunBtn.addEventListener('click', async () => {
    const urls = batchInput.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (urls.length === 0) {
      batchProgress.textContent = 'Paste at least one address.';
      return;
    }

    batchRunBtn.disabled = true;
    batchExportBtn.disabled = true;
    lastBatchRows = [];
    clearNode(batchTbody);
    batchResultsCard.hidden = false;

    let upgraded = 0;

    for (let index = 0; index < urls.length; index++) {
      const inputUrl = urls[index];
      batchProgress.textContent = 'Checking ' + (index + 1) + ' of ' + urls.length + '...';

      if (!engine.isSafeHttpUrl(inputUrl)) {
        appendBatchRow({
          inputUrl, status: 'Not an address', bestUrl: '', width: 0, height: 0,
          reason: 'Rejected before any request was made', checkedCount: 0
        });
        continue;
      }

      const candidates = engine.generateCandidates(inputUrl);
      const results = await engine.probeAll(candidates);
      const start = results[0];
      const best = engine.pickBestResult(results);

      if (!best) {
        appendBatchRow({
          inputUrl, status: 'Nothing loaded', bestUrl: '', width: 0, height: 0,
          reason: 'All ' + results.length + ' addresses failed or timed out',
          checkedCount: results.length
        });
        continue;
      }

      const grew = best.url !== start.url && best.width * best.height > start.width * start.height;
      if (grew) upgraded++;
      appendBatchRow({
        inputUrl,
        status: grew ? 'Upgraded' : 'Already biggest',
        bestUrl: best.url,
        width: best.width,
        height: best.height,
        reason: grew ? best.reason : 'Nothing larger answered',
        checkedCount: results.length
      });
    }

    batchRunBtn.disabled = false;
    batchExportBtn.disabled = lastBatchRows.length === 0;
    batchProgress.textContent = 'Done.';
    batchSummary.textContent = upgraded + ' of ' + urls.length + ' had a larger version that loaded';
  });

  batchExportBtn.addEventListener('click', () => {
    if (lastBatchRows.length === 0) return;
    const headers = [
      'input_url', 'status', 'verified_best_url', 'width', 'height',
      'megapixels', 'aspect_ratio', 'format', 'why_tried', 'addresses_checked'
    ];
    const lines = [headers.join(',')];

    lastBatchRows.forEach((row) => {
      lines.push([
        row.inputUrl,
        row.status,
        row.bestUrl,
        row.width || '',
        row.height || '',
        row.width ? engine.formatMegapixels(row.width, row.height) : '',
        row.width ? engine.formatAspectRatio(row.width, row.height) : '',
        row.bestUrl ? engine.inferFormat(row.bestUrl) : '',
        row.reason,
        row.checkedCount
      ].map(engine.csvSafeCell).join(','));
    });

    const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = 'original-image-finder.csv';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(href);
  });

  /* ------------------------------------------------------------------ *
   * Start-up
   * ------------------------------------------------------------------ */

  if (window.ErmazConverter) window.ErmazConverter.initConverter();
  if (window.ErmazCompare) window.ErmazCompare.bind();
  if (window.ErmazSaved) window.ErmazSaved.bind();

  /**
   * A deep link can carry the address in the fragment or the query string.
   *
   * The fragment is the one to use and the one the extension sends. A query
   * string travels to the server in the request line, so #url= is the only
   * form that keeps the promise this page makes about addresses never
   * leaving the browser. ?url= is still accepted, because links already
   * exist and people type them, but it is swapped for the fragment on
   * arrival so it is not carried any further.
   */
  try {
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const query = new URLSearchParams(window.location.search);
    const initialUrl = fragment.get('url') || query.get('url');

    if (query.get('url') && window.history && window.history.replaceState) {
      window.history.replaceState(null, '',
        window.location.pathname + '#url=' + encodeURIComponent(query.get('url')));
    }

    if (initialUrl && engine.isSafeHttpUrl(initialUrl)) {
      urlInput.value = initialUrl;
      runSingleProbe(initialUrl);
    }
  } catch (_) {
    /* Malformed fragment or query string. Nothing to do. */
  }
})();
