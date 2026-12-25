/**
 * Engine for the web app.
 *
 * Candidate generation is NOT implemented here. It comes from
 * src/utils/originals.js (served as /lib/originals.js), which is the same
 * module the extension uses, so the two cannot disagree about what the
 * original of an image is. This file only adapts that module to the shape the
 * page wants, probes the addresses it produces, and formats the readouts.
 *
 * Exposed as window.ErmazImageEngine.
 */
(function (global) {
  'use strict';

  const PROBE_TIMEOUT_MS = 12000;
  const CONCURRENCY = 6;

  /**
   * Samples whose upgrade has been measured against the live host, not just
   * checked for a 200. Keep this list honest: a sample that silently stops
   * upgrading makes the page look broken to a first-time visitor.
   */
  const VERIFIED_PRESETS = {
    wikimedia: 'https://upload.wikimedia.org/wikipedia/commons/thumb/4/47/PNG_transparency_demonstration_1.png/250px-PNG_transparency_demonstration_1.png',
    unsplash: 'https://images.unsplash.com/photo-1518791841217-8f162f1e1131?w=400&q=60',
    cloudinary: 'https://res.cloudinary.com/demo/image/upload/w_300,c_fill/sample.jpg'
  };

  function isSafeHttpUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return false;
    try {
      const parsed = new URL(value.trim());
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch (_) {
      return false;
    }
  }

  /**
   * The format the address declares, or '' when it declares none. Plenty of
   * CDNs serve an extensionless address and decide the format from Accept
   * headers, and the response type is not readable from an <img>, so an
   * empty cell is the truthful answer rather than "Unknown" on every row.
   */
  function inferFormat(url) {
    try {
      const parsed = new URL(url);
      const declared = parsed.searchParams.get('fm') || parsed.searchParams.get('format');
      if (declared) return declared.toUpperCase();
      const match = parsed.pathname.match(/\.(avif|webp|jpe?g|png|gif|svg|bmp|tiff?)$/i);
      if (!match) return '';
      const extension = match[1].toUpperCase();
      return extension === 'JPG' ? 'JPEG' : extension;
    } catch (_) {
      return '';
    }
  }

  /**
   * Snaps to the nearest simple ratio within half a percent, so a 400x267
   * crop and the 4272x2848 original it came from both read 3:2 instead of
   * "1.50:1" and "3:2". An exact reduction is not useful here: a crop rounded
   * to whole pixels almost never reduces cleanly.
   */
  function formatAspectRatio(width, height) {
    if (!width || !height) return '-';
    const ratio = width / height;
    let best = null;
    for (let h = 1; h <= 16; h++) {
      const w = Math.round(ratio * h);
      if (w < 1 || w > 32) continue;
      const error = Math.abs(w / h - ratio) / ratio;
      if (error <= 0.005 && (!best || error < best.error)) best = { w, h, error };
    }
    return best ? best.w + ':' + best.h : ratio.toFixed(2) + ':1';
  }

  function formatMegapixels(width, height) {
    if (!width || !height) return '-';
    return ((width * height) / 1000000).toFixed(2) + ' MP';
  }

  /**
   * Two images are "the same shape" when their aspect ratios agree to within
   * a pixel of rounding at the smaller size. A larger image with a different
   * shape is a different crop, not a bigger copy of what you pasted, so the
   * page says so rather than presenting it as the original.
   */
  function sameShape(a, b) {
    if (!a.width || !a.height || !b.width || !b.height) return true;
    const ratioA = a.width / a.height;
    const ratioB = b.width / b.height;
    return Math.abs(ratioA - ratioB) <= 0.02 * Math.max(ratioA, ratioB);
  }

  /** Candidate addresses, straight from the module the extension uses. */
  function generateCandidates(inputUrl) {
    if (!isSafeHttpUrl(inputUrl)) return [];
    const trimmed = inputUrl.trim();
    const rows = [{ url: trimmed, reason: 'The address you gave' }];

    const originals = global.IMGDL && global.IMGDL.originals;
    if (!originals) return rows;

    const generated = originals.candidates(trimmed).candidates;
    for (const candidate of generated) {
      if (isSafeHttpUrl(candidate.url)) {
        rows.push({ url: candidate.url, reason: candidate.why });
      }
    }
    return rows;
  }

  /**
   * Bytes actually transferred, when the host allows the timing API to say.
   * Most hosts do not set Timing-Allow-Origin, so this is 0 far more often
   * than not and the page shows nothing rather than an estimate.
   */
  function transferredBytes(url) {
    if (!global.performance || !global.performance.getEntriesByName) return 0;
    const entries = global.performance.getEntriesByName(url, 'resource');
    const last = entries[entries.length - 1];
    if (!last) return 0;
    return last.encodedBodySize || last.transferSize || 0;
  }

  function formatBytes(bytes) {
    if (!bytes) return '';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  }

  /**
   * Loads an address and reports what it actually is.
   *
   * naturalWidth needs no CORS, so a failure here is a 404, a 403, a refused
   * hotlink or a timeout. It is never "blocked by CORS", and saying so would
   * send people looking for a problem they do not have.
   */
  function probeImage(url, timeoutMs) {
    const limit = typeof timeoutMs === 'number' ? timeoutMs : PROBE_TIMEOUT_MS;
    return new Promise((resolve) => {
      const started = Date.now();
      let settled = false;
      const image = new Image();
      image.referrerPolicy = 'no-referrer';

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(Object.assign({ elapsedMs: Date.now() - started }, result));
      };

      const timer = setTimeout(() => {
        finish({
          ok: false,
          statusLabel: 'Timed out',
          detail: 'Did not finish loading within ' + Math.round(limit / 1000) + ' seconds',
          width: 0,
          height: 0,
          bytes: 0
        });
      }, limit);

      image.onload = () => finish({
        ok: true,
        statusLabel: 'Loaded',
        detail: 'Loaded from the host',
        width: image.naturalWidth,
        height: image.naturalHeight,
        bytes: transferredBytes(url)
      });

      image.onerror = () => finish({
        ok: false,
        statusLabel: 'Load failed',
        detail: 'The host did not return an image (404, 403, or a refused hotlink)',
        width: 0,
        height: 0,
        bytes: 0
      });

      image.src = url;
    });
  }

  /**
   * Probes every candidate a few at a time, preserving input order. One image
   * per candidate against a single host, so firing all of them at once invites
   * rate limiting and makes the slowest address decide the whole wait.
   */
  async function probeAll(candidates, onProgress) {
    const results = new Array(candidates.length);
    let next = 0;
    let done = 0;

    const workers = new Array(Math.min(CONCURRENCY, candidates.length)).fill(0).map(async () => {
      while (next < candidates.length) {
        const index = next++;
        const candidate = candidates[index];
        const probe = await probeImage(candidate.url);
        results[index] = Object.assign({ url: candidate.url, reason: candidate.reason }, probe);
        done++;
        if (onProgress) onProgress(done, candidates.length);
      }
    });

    await Promise.all(workers);
    return results;
  }

  /**
   * Most pixels wins. On a tie, the address that looks least like a
   * derivative wins, which is the same rule the extension applies.
   */
  function pickBestResult(results) {
    const loaded = results.filter((row) => row.ok);
    if (loaded.length === 0) return null;

    const score = (url) => {
      const normalizer = global.IMGDL && global.IMGDL.normalizer;
      return normalizer ? normalizer.originalityScore(url) : 0;
    };

    return loaded.reduce((best, row) => {
      const area = row.width * row.height;
      const bestArea = best.width * best.height;
      if (area > bestArea) return row;
      if (area === bestArea && score(row.url) > score(best.url)) return row;
      return best;
    });
  }

  /**
   * A cell starting with = + - @ or a control character is executed as a
   * formula when the CSV is opened in a spreadsheet, so it is prefixed with
   * an apostrophe before any quoting.
   */
  function csvSafeCell(value) {
    let text = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
    if (/[",\n\r]/.test(text)) text = '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  global.ErmazImageEngine = {
    PROBE_TIMEOUT_MS,
    CONCURRENCY,
    VERIFIED_PRESETS,
    isSafeHttpUrl,
    inferFormat,
    formatAspectRatio,
    formatMegapixels,
    formatBytes,
    sameShape,
    generateCandidates,
    probeImage,
    probeAll,
    pickBestResult,
    csvSafeCell
  };
})(window);
