/**
 * Original Image Finder.
 *
 * Generates likely addresses for the full-size version of a pasted image with
 * IMGDL.originals, then verifies every one of them by actually loading it in
 * this browser and reading naturalWidth. Nothing is sent to a server: the only
 * network traffic is this browser fetching images from the host that holds
 * them, exactly as a normal page view would.
 */
(function () {
  'use strict';

  const N = window.IMGDL.normalizer;
  const O = window.IMGDL.originals;

  const PROBE_TIMEOUT_MS = 12000;
  const CONCURRENCY = 6;

  const form = document.getElementById('finder');
  const input = document.getElementById('url');
  const button = document.getElementById('go');
  const statusBox = document.getElementById('status');
  const verdictBox = document.getElementById('verdict');
  const detailBox = document.getElementById('detail');

  let runToken = 0;

  /* ------------------------------------------------------------------ *
   * Probing
   * ------------------------------------------------------------------ */

  /**
   * Load one URL as an image and report what the browser decoded.
   * Resolves (never rejects) so one dead guess cannot sink the batch.
   */
  function probe(url) {
    return new Promise((resolve) => {
      const started = performance.now();
      const image = new Image();
      let settled = false;

      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          url,
          ok: ok && image.naturalWidth > 0,
          width: image.naturalWidth || 0,
          height: image.naturalHeight || 0,
          ms: Math.round(performance.now() - started),
          bytes: transferredBytes(url)
        });
        image.onload = image.onerror = null;
      };

      const timer = setTimeout(() => {
        image.src = '';            // cancel the request
        finish(false);
      }, PROBE_TIMEOUT_MS);

      image.onload = () => finish(true);
      image.onerror = () => finish(false);
      image.referrerPolicy = 'no-referrer';
      image.src = url;
    });
  }

  /**
   * Byte size, but only when the host allows a cross-origin page to see it
   * (Timing-Allow-Origin). Most hosts do not, so this is usually 0 and the UI
   * simply omits the number rather than guessing one.
   */
  function transferredBytes(url) {
    if (!performance.getEntriesByName) return 0;
    const entries = performance.getEntriesByName(url, 'resource');
    const last = entries[entries.length - 1];
    if (!last) return 0;
    return last.encodedBodySize || last.transferSize || 0;
  }

  /** Run `task` over `items` with a small pool, preserving input order. */
  async function pooled(items, task) {
    const results = new Array(items.length);
    let next = 0;
    const workers = new Array(Math.min(CONCURRENCY, items.length)).fill(0).map(async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await task(items[index], index);
      }
    });
    await Promise.all(workers);
    return results;
  }

  /* ------------------------------------------------------------------ *
   * Formatting
   * ------------------------------------------------------------------ */

  const fmt = new Intl.NumberFormat();

  function dims(result) {
    return `${fmt.format(result.width)} x ${fmt.format(result.height)}`;
  }

  function bytesLabel(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  }

  function filenameFor(url) {
    try {
      const path = new URL(url).pathname;
      const name = decodeURIComponent(path.split('/').filter(Boolean).pop() || 'image');
      const safe = name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
      return /\.[a-z0-9]{2,5}$/i.test(safe) ? safe : `${safe}.jpg`;
    } catch (_) {
      return 'image.jpg';
    }
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  function setStatus(message, isError) {
    if (!message) {
      statusBox.hidden = true;
      statusBox.textContent = '';
      return;
    }
    statusBox.hidden = false;
    statusBox.className = isError ? 'status error' : 'status';
    statusBox.textContent = message;
  }

  /* ------------------------------------------------------------------ *
   * Rendering
   * ------------------------------------------------------------------ */

  function shot(role, result, isBest, note) {
    return `
      <figure class="shot${isBest ? ' best' : ''}">
        <div class="frame"><img src="${escapeHtml(result.url)}" alt="" referrerpolicy="no-referrer"></div>
        <figcaption class="meta">
          <div class="role">${escapeHtml(role)}</div>
          <p class="dims">${dims(result)}</p>
          <p class="note">${escapeHtml(note || bytesLabel(result.bytes) || '')}</p>
        </figcaption>
      </figure>`;
  }

  function renderVerdict(start, best) {
    const sameAddress = best.url === start.url;
    const startPixels = start.width * start.height;
    const bestPixels = best.width * best.height;
    const factor = startPixels > 0 ? bestPixels / startPixels : 0;

    if (sameAddress || bestPixels <= startPixels) {
      verdictBox.innerHTML = `
        <div class="gain" style="border-left-color: var(--amber)">
          <strong>This is already the biggest version.</strong><br>
          Nothing larger answered at any address worked out from this one, so
          ${dims(start)} looks like the original.
        </div>
        <div class="compare">${shot('The address you gave', start, true)}</div>
        <div class="actions">
          <button type="button" class="primary" data-download="${escapeHtml(start.url)}">Save image</button>
          <a href="${escapeHtml(start.url)}" target="_blank" rel="noreferrer noopener">Open full size</a>
        </div>`;
      return;
    }

    verdictBox.innerHTML = `
      <div class="gain">
        Found a version with <strong>${factor >= 10 ? Math.round(factor) : factor.toFixed(1)}x more pixels</strong>
        ${start.width ? `&mdash; ${dims(start)} to ${dims(best)}` : ''}
      </div>
      <div class="compare">
        ${shot('The address you gave', start, false)}
        ${shot('Best version found', best, true)}
      </div>
      <div class="actions">
        <button type="button" class="primary" data-download="${escapeHtml(best.url)}">Save the full-size image</button>
        <a href="${escapeHtml(best.url)}" target="_blank" rel="noreferrer noopener">Open full size</a>
        <button type="button" data-copy="${escapeHtml(best.url)}">Copy address</button>
      </div>
      <p class="found-url">${escapeHtml(best.url)}</p>`;
  }

  function renderDetail(rows, bestUrl, startUrl) {
    const body = rows.map((row) => {
      const won = row.result.url === bestUrl && bestUrl !== startUrl;
      const cls = row.result.ok ? (won ? 'won' : '') : 'failed';
      let outcome;
      if (!row.result.ok) {
        outcome = row.result.ms >= PROBE_TIMEOUT_MS ? 'timed out' : 'not found';
      } else {
        outcome = dims(row.result);
        const size = bytesLabel(row.result.bytes);
        if (size) outcome += ` &middot; ${size}`;
      }
      const badge = won
        ? ' <span class="badge win">best</span>'
        : (row.result.url === startUrl ? ' <span class="badge same">yours</span>' : '');
      return `
        <tr class="${cls}">
          <td class="addr"><a href="${escapeHtml(row.result.url)}" target="_blank" rel="noreferrer noopener">${escapeHtml(row.result.url)}</a>${badge}</td>
          <td>${escapeHtml(row.why)}</td>
          <td class="size">${outcome}</td>
        </tr>`;
    }).join('');

    const tried = rows.length;
    const hits = rows.filter((row) => row.result.ok).length;
    detailBox.innerHTML = `
      <h2>Every address checked</h2>
      <p class="hint">${tried} addresses loaded in your browser, ${hits} of them real.</p>
      <table>
        <thead><tr><th>Address</th><th>Why it was tried</th><th>Result</th></tr></thead>
        <tbody>${body}</tbody>
      </table>`;
  }

  /* ------------------------------------------------------------------ *
   * Saving
   * ------------------------------------------------------------------ */

  /**
   * Try a real download. `<a download>` is ignored cross-origin, so fetch the
   * bytes and save a blob when the host permits it, and fall back to opening
   * the image in a tab when it does not.
   */
  async function save(url, trigger) {
    const original = trigger ? trigger.textContent : '';
    if (trigger) { trigger.disabled = true; trigger.textContent = 'Saving...'; }
    try {
      const response = await fetch(url, { mode: 'cors', referrerPolicy: 'no-referrer' });
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = filenameFor(url);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 20000);
      setStatus('');
    } catch (_) {
      window.open(url, '_blank', 'noreferrer');
      setStatus('This host will not hand its image to another site, so it opened in a new tab instead. Right-click it there and choose "Save image as". The Chrome extension can save it directly.');
    } finally {
      if (trigger) { trigger.disabled = false; trigger.textContent = original; }
    }
  }

  /* ------------------------------------------------------------------ *
   * Main
   * ------------------------------------------------------------------ */

  async function find(raw) {
    const token = ++runToken;
    verdictBox.hidden = true;
    detailBox.hidden = true;
    verdictBox.innerHTML = '';
    detailBox.innerHTML = '';

    let address = raw.trim();
    if (!address) return;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(address)) address = 'https://' + address;

    let parsed;
    try {
      parsed = new URL(address);
    } catch (_) {
      setStatus('That does not look like a web address.', true);
      return;
    }
    if (!/^https?:$/i.test(parsed.protocol)) {
      setStatus('Only http and https addresses can be checked.', true);
      return;
    }

    const plan = O.candidates(parsed.href);
    const jobs = [{ url: plan.input, why: 'The address you gave' }].concat(plan.candidates);

    button.disabled = true;
    setStatus(jobs.length > 1
      ? `Checking ${jobs.length} addresses in your browser...`
      : 'Checking that address...');

    const probes = await pooled(jobs, (job) => probe(job.url));
    if (token !== runToken) return;

    button.disabled = false;
    const rows = jobs.map((job, index) => ({ why: job.why, result: probes[index] }));
    const start = probes[0];

    if (!start.ok) {
      setStatus(
        start.ms >= PROBE_TIMEOUT_MS
          ? 'That address did not answer in time.'
          : 'Your browser could not load that address as an image. It may be a page rather than an image, need a sign-in, or refuse to serve its images to other sites. The Chrome extension reads pages from inside your own browsing session, so it is not stopped by any of those.',
        true);
      renderDetail(rows, '', plan.input);
      detailBox.hidden = rows.length < 2;
      return;
    }

    const winner = rows
      .filter((row) => row.result.ok)
      .reduce((best, row) => {
        const area = row.result.width * row.result.height;
        const bestArea = best.result.width * best.result.height;
        if (area > bestArea) return row;
        // Equal pixels: prefer the address that looks less like a derivative.
        if (area === bestArea && N.originalityScore(row.result.url) > N.originalityScore(best.result.url)) return row;
        return best;
      }, rows[0]);

    setStatus('');
    renderVerdict(start, winner.result);
    verdictBox.hidden = false;
    if (rows.length > 1) {
      renderDetail(rows, winner.result.url, plan.input);
      detailBox.hidden = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * Wiring
   * ------------------------------------------------------------------ */

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    find(input.value);
  });

  document.addEventListener('click', (event) => {
    const sample = event.target.closest('button.sample');
    if (sample) {
      input.value = sample.dataset.url;
      find(sample.dataset.url);
      return;
    }
    const downloader = event.target.closest('[data-download]');
    if (downloader) {
      save(downloader.dataset.download, downloader);
      return;
    }
    const copier = event.target.closest('[data-copy]');
    if (copier) {
      navigator.clipboard.writeText(copier.dataset.copy).then(() => {
        const was = copier.textContent;
        copier.textContent = 'Copied';
        setTimeout(() => { copier.textContent = was; }, 1400);
      }, () => setStatus('Could not reach the clipboard.', true));
    }
  });

  // Deep link: /?url=... so a result can be shared or bookmarked.
  const fromQuery = new URLSearchParams(location.search).get('url');
  if (fromQuery) {
    input.value = fromQuery;
    find(fromQuery);
  }
})();
