/**
 * Chrome API stand-in for the side-panel preview harness.
 * Development only — never shipped with the extension.
 *
 * It feeds the panel a realistic candidate list (the exact shape content
 * scripts emit) served by tools/serve.mjs, so grouping, measuring, filtering,
 * rendering and the download pipeline all run for real.
 */
(function () {
  'use strict';
  const origin = location.origin;
  const img = (name) => `${origin}/mock/img/${name}`;

  // Raw candidates exactly as src/content/scanner.js would report them.
  const CANDIDATES = [
    // Spec section 27: four size variants as four separate <img> elements,
    // only the 600px one has actually loaded.
    { url: img('product-200.jpg'), source: 'img', domOrder: 0, bytes: 14880, alt: 'Nike Air Max black, side view' },
    { url: img('product-600.jpg'), source: 'currentSrc', domOrder: 1, width: 600, height: 600, bytes: 48210, alt: 'Nike Air Max black, side view' },
    { url: img('product-1200.jpg'), source: 'img', domOrder: 2, bytes: 186340, alt: 'Nike Air Max black, side view' },
    { url: img('product-2400.jpg'), source: 'img', domOrder: 3, bytes: 741220, alt: 'Nike Air Max black, side view' },

    // WordPress-style responsive set on one element.
    { url: img('golden-gate-bridge-fog-480x320.jpg'), source: 'srcset', nodeKey: 'n1', hintWidth: 480, domOrder: 4, alt: 'Golden Gate bridge in fog' },
    { url: img('golden-gate-bridge-fog-1024x683.jpg'), source: 'currentSrc', nodeKey: 'n1', width: 1024, height: 683, bytes: 214003, domOrder: 4, alt: 'Golden Gate bridge in fog' },
    { url: img('golden-gate-bridge-fog-2048x1365.jpg'), source: 'srcset', nodeKey: 'n1', hintWidth: 2048, domOrder: 4, bytes: 612940, alt: 'Golden Gate bridge in fog' },
    { url: img('golden-gate-bridge-fog.jpg'), source: 'link', nodeKey: 'n1', domOrder: 4, alt: 'Golden Gate bridge in fog' },

    // Blur-up placeholder + the real lazy-loaded photo, same element.
    { url: 'data:image/gif;base64,R0lGODlhAQABAIAAAMLCwgAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==', source: 'img', nodeKey: 'n2', width: 1, height: 1, domOrder: 5 },
    { url: img('mountain-lake-1600x1067.jpg'), source: 'lazy', nodeKey: 'n2', domOrder: 5, bytes: 418700, alt: 'Mountain lake at sunrise' },

    // Vector + raster of the same logo.
    { url: img('acme-logo-512x512.png'), source: 'img', nodeKey: 'n3', width: 512, height: 512, bytes: 18442, domOrder: 6, alt: 'Acme logo' },
    { url: img('acme-logo.svg'), source: 'link', nodeKey: 'n3', domOrder: 6, bytes: 5120, alt: 'Acme logo' },

    // Assorted singles.
    { url: img('team-photo-1280x853.jpg'), source: 'img', width: 1280, height: 853, bytes: 320441, domOrder: 7, alt: 'The team at the summit' },
    { url: img('loading-spinner-300x300.gif'), source: 'img', width: 300, height: 300, bytes: 9114, domOrder: 8, alt: 'Loading' },
    { url: img('icon-cart-64x64.png'), source: 'css', width: 64, height: 64, domOrder: 9 },
    { url: img('tracking-pixel-1x1.png'), source: 'img', width: 1, height: 1, domOrder: 10 },
    { url: img('hero-illustration.svg'), source: 'img', width: 900, height: 500, domOrder: 11, bytes: 24310, alt: 'Product illustration' },
    { url: img('opaque-7c99e9a1.jpg') + '?w=800&q=75', source: 'img', hintWidth: 800, domOrder: 12, bytes: 132400, alt: 'Studio shot' },
    { url: img('screenshot-dashboard-1920x1080.png'), source: 'img', width: 1920, height: 1080, bytes: 884210, domOrder: 13, alt: 'Dashboard screenshot' },
    { url: img('portrait-800x1200.jpg'), source: 'img', width: 800, height: 1200, bytes: 190553, domOrder: 14, alt: 'Portrait of a founder' },
    { url: img('DSC_1234.jpg'), source: 'img', width: 900, height: 600, domOrder: 15, bytes: 208650, alt: 'Gallery shot one' },
    { url: img('DSC_1235.jpg'), source: 'img', width: 900, height: 600, domOrder: 16, bytes: 197420, alt: 'Gallery shot two' },
    { url: img('DSC_1236.jpg'), source: 'img', width: 900, height: 600, domOrder: 17, bytes: 214880, alt: 'Gallery shot three' }
  ];

  const PAGE = { url: 'https://example.com/products/air-max', title: 'Air Max — Acme Store' };

  /**
   * Structured data exactly as a storefront publishes it, for the product
   * banner. The gallery deliberately names the 600px renditions while the page
   * also carries product-2400.jpg, so the panel has to upgrade each entry.
   * The og:image share card must stay OUT of the exported gallery.
   */
  const PRODUCT_SOURCES = {
    ldJson: [JSON.stringify({
      '@context': 'https://schema.org/',
      '@type': 'Product',
      name: 'Nike Air Max 90',
      description: 'Classic running silhouette in black.',
      sku: 'AM90-BLK-10',
      brand: { '@type': 'Brand', name: 'Nike' },
      image: [
        origin + '/mock/img/product-600.jpg',
        origin + '/mock/img/golden-gate-bridge-fog-1024x683.jpg'
      ],
      offers: {
        '@type': 'Offer', price: '129.99', priceCurrency: 'USD',
        availability: 'https://schema.org/InStock'
      }
    })],
    microdata: [],
    meta: {
      'og:type': ['product'],
      'og:title': ['Nike Air Max 90'],
      'og:image': [origin + '/mock/img/team-photo-1280x853.jpg']
    }
  };
  // ?granted=1 starts with all-sites already accepted, before the panel boots.
  const PRE_GRANTED = new URLSearchParams(location.search).get('granted') === '1';
  const listeners = [];
  const permissionListeners = { added: [], removed: [] };
  let granted = false;
  const store = {};

  function later(value) {
    return new Promise((resolve) => setTimeout(() => resolve(value), 30));
  }

  const MSG = {
    GET_TAB_STATE: 'imgdl:get-tab-state',
    ENSURE_INJECTED: 'imgdl:ensure-injected',
    SCAN: 'imgdl:scan',
    MEASURE: 'imgdl:measure',
    FETCH_BYTES: 'imgdl:fetch-bytes',
    PICK_START: 'imgdl:pick-start',
    PICK_STOP: 'imgdl:pick-stop'
  };

  /**
   * A real capture from tools/live-sample.mjs, when test/preview/live-data.js
   * was loaded before this file. It is the shipping scanner's own output from
   * a real page, so the panel renders genuine results rather than a fixture.
   */
  const LIVE = (typeof window !== 'undefined' &&
    new URLSearchParams(location.search).get('live') === '1' &&
    window.__LIVE_SAMPLE) || null;

  function snapshot() {
    const source = LIVE && Array.isArray(LIVE.candidates) && LIVE.candidates.length
      ? LIVE
      : { candidates: CANDIDATES, pageUrl: PAGE.url, pageTitle: PAGE.title, productSources: PRODUCT_SOURCES };
    return {
      candidates: source.candidates.map((candidate) => Object.assign({
        width: 0, height: 0, hintWidth: 0, hintHeight: 0, displayWidth: 0, displayHeight: 0,
        bytes: 0, alt: '', title: '', nodeKey: '', svgSource: '', format: ''
      }, candidate)),
      full: true,
      pageUrl: source.pageUrl,
      pageTitle: source.pageTitle,
      productSources: source.productSources || null,
      truncated: false
    };
  }

  function measure(urls) {
    return Promise.all((urls || []).map((url) => new Promise((resolve) => {
      const image = new Image();
      const finish = (width, height) => resolve({ url, width, height });
      image.onload = () => finish(image.naturalWidth, image.naturalHeight);
      image.onerror = () => finish(0, 0);
      image.src = url;
    }))).then((measured) => ({ measured: measured.filter((entry) => entry.width) }));
  }

  window.chrome = {
    runtime: {
      lastError: undefined,
      id: 'preview',
      connect: () => ({ onDisconnect: { addListener() {} }, disconnect() {} }),
      openOptionsPage: () => window.open('../../src/options/options.html', '_blank'),
      onMessage: {
        addListener: (fn) => listeners.push(fn),
        removeListener: (fn) => listeners.splice(listeners.indexOf(fn), 1)
      },
      sendMessage: (message) => {
        if (message.type === MSG.GET_TAB_STATE) {
          // ?state=restricted|empty|needs-invoke exercises the non-happy paths.
          const state = new URLSearchParams(location.search).get('state');
          if (state === 'restricted') {
            return later({ ok: false, tabId: 1, restricted: true, pageUrl: 'chrome://settings', pageTitle: 'Settings' });
          }
          // Lets a test simulate a re-check failing after images already loaded.
          if (window.__forceNeedsInvoke) {
            return later({ ok: false, tabId: 1, needsInvoke: true, error: 'Cannot access contents of the page.', pageUrl: PAGE.url, pageTitle: PAGE.title });
          }
          if (state === 'needs-invoke') {
            return later({ ok: false, tabId: 1, needsInvoke: true, error: 'Cannot access contents of the page.', pageUrl: PAGE.url, pageTitle: PAGE.title });
          }
          if (state === 'empty') {
            return later({ ok: true, tabId: 1, snapshot: { candidates: [], full: true, pageUrl: PAGE.url, pageTitle: PAGE.title }, pageUrl: PAGE.url, pageTitle: PAGE.title });
          }
          return later({ ok: true, tabId: 1, snapshot: snapshot(), pageUrl: PAGE.url, pageTitle: PAGE.title });
        }
        if (message.type === MSG.ENSURE_INJECTED) {
          const state = new URLSearchParams(location.search).get('state');
          if (state === 'restricted') return later({ ok: false, restricted: true });
          if (state === 'needs-invoke' || window.__forceNeedsInvoke) {
            return later({ ok: false, needsInvoke: true, error: 'Cannot access contents of the page.' });
          }
          return later({ ok: true, injected: false });
        }
        return later({ ok: true });
      }
    },
    tabs: {
      sendMessage: (tabId, message) => {
        if (message.type === MSG.SCAN) return later(snapshot());
        if (message.type === MSG.MEASURE) return measure(message.urls);
        if (message.type === MSG.FETCH_BYTES) {
          // ?nobytes=1 simulates a user who declined site access AND a site
          // that refuses the page-side read, which is what forces the panel's
          // degraded export path.
          if (new URLSearchParams(location.search).get('nobytes') === '1') {
            return later({ ok: false, error: 'Blocked by the site.' });
          }
          return fetch(message.url)
            .then((response) => response.blob())
            .then((blob) => new Promise((resolve) => {
              const reader = new FileReader();
              reader.onload = () => resolve({
                ok: true,
                result: { base64: String(reader.result).split(',')[1], type: blob.type, size: blob.size }
              });
              reader.readAsDataURL(blob);
            }));
        }
        if (message.type === MSG.PICK_START || message.type === MSG.PICK_STOP) return later({ ok: true });
        return later({});
      },
      query: () => later([{ id: 1, url: PAGE.url, title: PAGE.title }]),
      get: () => later({ id: 1, url: PAGE.url, title: PAGE.title }),
      onActivated: { addListener() {} },
      onUpdated: { addListener() {} },
      onRemoved: { addListener() {} }
    },
    storage: {
      sync: {
        get: (key) => later(key in store ? { [key]: store[key] } : {}),
        set: (patch) => { Object.assign(store, patch); return later(); }
      },
      // sessionStorage has the same lifetime semantics as chrome.storage.session:
      // survives a panel reopen, gone when the browser session ends.
      session: {
        get: (key) => {
          const raw = sessionStorage.getItem('imgdl:' + key);
          return later(raw == null ? {} : { [key]: JSON.parse(raw) });
        },
        set: (patch) => {
          for (const k of Object.keys(patch)) sessionStorage.setItem('imgdl:' + k, JSON.stringify(patch[k]));
          return later();
        },
        remove: (key) => { sessionStorage.removeItem('imgdl:' + key); return later(); }
      },
      onChanged: { addListener() {}, removeListener() {} }
    },
    permissions: {
      // Per-origin model, so tests can assert exactly what was asked for.
      _granted: new Set(PRE_GRANTED ? ['http://*/*', 'https://*/*'] : []),
      _requests: [],
      _allow: true,
      contains: (details) => {
        const origins = (details && details.origins) || [];
        if (granted) return later(true);
        return later(origins.length > 0 && origins.every((o) => chrome.permissions._granted.has(o)));
      },
      request: (details) => {
        const origins = (details && details.origins) || [];
        chrome.permissions._requests.push(origins.slice());
        if (!chrome.permissions._allow) return later(false);
        if (origins.includes('<all_urls>')) granted = true;
        for (const origin of origins) chrome.permissions._granted.add(origin);
        permissionListeners.added.forEach((fn) => fn());
        return later(true);
      },
      remove: (details) => {
        const origins = (details && details.origins) || [];
        if (origins.includes('<all_urls>')) granted = false;
        for (const origin of origins) chrome.permissions._granted.delete(origin);
        permissionListeners.removed.forEach((fn) => fn());
        return later(true);
      },
      onAdded: { addListener: (fn) => permissionListeners.added.push(fn) },
      onRemoved: { addListener: (fn) => permissionListeners.removed.push(fn) }
    },
    downloads: {
      _log: [],
      _nextId: 1,
      onChanged: { _fns: [], addListener(fn) { this._fns.push(fn); }, removeListener(fn) { this._fns.splice(this._fns.indexOf(fn), 1); } },
      download(options, callback) {
        const id = chrome.downloads._nextId++;
        chrome.downloads._log.push({ id, url: options.url, filename: options.filename });
        console.log('[mock download]', id, options.filename, '<-', String(options.url).slice(0, 120));
        setTimeout(() => callback(id), 5);
        setTimeout(() => {
          for (const fn of chrome.downloads.onChanged._fns.slice()) fn({ id, state: { current: 'complete' } });
        }, 40);
      }
    }
  };

  window.__mockDownloads = () => chrome.downloads._log;

  /**
   * Keep every object URL the panel creates, so the harness can read a ZIP
   * back after chrome.downloads has "accepted" it and the panel has revoked
   * the URL. Development only.
   */
  const realCreateObjectURL = URL.createObjectURL.bind(URL);
  const blobsByUrl = new Map();
  URL.createObjectURL = (blob) => {
    const url = realCreateObjectURL(blob);
    blobsByUrl.set(url, blob);
    return url;
  };
  window.__blobFor = (url) => blobsByUrl.get(url);

  /* ---- ?autotest=product: drive the product export end to end ---------- */

  if (new URLSearchParams(location.search).get('autotest') === 'product') {
    window.addEventListener('load', () => setTimeout(runProductExportTest, 1200));
  }

  /** Minimal reader for the store-method archives IMGDL.zip writes. */
  function readStoredZip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const decoder = new TextDecoder();
    const entries = [];
    let at = 0;
    while (at + 30 <= bytes.length) {
      if (view.getUint32(at, true) !== 0x04034b50) break;
      const method = view.getUint16(at + 8, true);
      const size = view.getUint32(at + 18, true);
      const nameLen = view.getUint16(at + 26, true);
      const extraLen = view.getUint16(at + 28, true);
      const nameAt = at + 30;
      const dataAt = nameAt + nameLen + extraLen;
      entries.push({
        name: decoder.decode(bytes.subarray(nameAt, nameAt + nameLen)),
        method,
        size,
        data: bytes.subarray(dataAt, dataAt + size)
      });
      at = dataAt + size;
    }
    return entries;
  }

  async function runProductExportTest() {
    const checks = [];
    const check = (label, condition, detail) =>
      checks.push({ label, pass: Boolean(condition), detail: detail || '' });

    const banner = document.getElementById('product');
    const button = document.getElementById('btn-product');
    check('product banner is visible', banner && !banner.hidden);
    check('banner names the product',
      /Nike Air Max 90/.test(document.getElementById('product-title').textContent),
      document.getElementById('product-title').textContent);
    check('banner reports the upgrade',
      /upgraded/.test(document.getElementById('product-meta').textContent),
      document.getElementById('product-meta').textContent);

    // Wait on the download CALL, not on a clock: a polling loop with a
    // setTimeout deadline reports "no download" before real network I/O
    // finishes (and elapses instantly under --virtual-time-budget).
    const noBytes = new URLSearchParams(location.search).get('nobytes') === '1';
    const before = chrome.downloads._log.length;
    const originalDownload = chrome.downloads.download.bind(chrome.downloads);
    const calls = [];
    const finished = new Promise((resolve) => {
      chrome.downloads.download = (options, callback) => {
        calls.push(options);
        originalDownload(options, callback);
        // The ZIP path writes one file; the degraded path writes each photo
        // and then product.json last.
        const done = noBytes ? /product\.json$/.test(String(options.filename)) : true;
        if (done) { chrome.downloads.download = originalDownload; resolve(); }
      };
    });

    button.click();
    await finished;
    const record = calls[0];

    if (noBytes) {
      await reportDegraded(checks, check, calls);
      return;
    }

    check('the export produced one download',
      chrome.downloads._log.length === before + 1,
      `${chrome.downloads._log.length - before} download(s)`);
    check('saved with a .zip filename',
      record && /\.zip$/i.test(record.filename), record ? record.filename : 'none');
    check('filename is the product slug',
      record && /nike-air-max-90\.zip$/i.test(record.filename), record ? record.filename : '');

    const blob = record && window.__blobFor(record.url);
    check('the archive blob is readable', Boolean(blob), blob ? blob.size + ' bytes' : 'missing');

    if (blob) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const entries = readStoredZip(bytes);
      const names = entries.map((entry) => entry.name);
      check('archive holds 2 photos + product.json',
        entries.length === 3, names.join(', '));
      // The harness serves real PNG bytes from a ".jpg" URL on purpose, so the
      // saved extension must be .png here: the bytes decide, never the URL.
      check('photos are inside a product folder, numbered in gallery order',
        names[0] === 'nike-air-max-90/01-nike-air-max-90.png' &&
        names[1] === 'nike-air-max-90/02-nike-air-max-90.png',
        names.slice(0, 2).join(', '));
      check('a .jpg URL serving PNG bytes is saved as .png',
        names.every((name) => !/\.jpg$/i.test(name)), names.join(', '));
      check('product.json is in the archive',
        names.includes('nike-air-max-90/product.json'));
      check('every entry is stored, not deflated',
        entries.every((entry) => entry.method === 0));
      check('photo entries carry real bytes',
        entries[0].size > 1000 && entries[1].size > 1000,
        `${entries[0].size}, ${entries[1].size}`);

      const manifestEntry = entries.find((entry) => /product\.json$/.test(entry.name));
      let manifest = null;
      try { manifest = JSON.parse(new TextDecoder().decode(manifestEntry.data)); } catch (_) { /* reported */ }
      check('product.json parses', Boolean(manifest));
      if (manifest) {
        check('manifest title', manifest.title === 'Nike Air Max 90', manifest.title);
        check('manifest sku', manifest.sku === 'AM90-BLK-10', manifest.sku);
        check('manifest price',
          manifest.price && manifest.price.amount === '129.99' && manifest.price.currency === 'USD',
          JSON.stringify(manifest.price));
        check('manifest availability', manifest.availability === 'in stock', manifest.availability);
        check('manifest records 2 images', manifest.images.length === 2, String(manifest.images.length));
        check('image 1 was saved at the 2400px version',
          /product-2400\.jpg$/.test(manifest.images[0].url), manifest.images[0].url);
        check('image 1 remembers the 600px URL the merchant declared',
          /product-600\.jpg$/.test(manifest.images[0].declaredUrl), manifest.images[0].declaredUrl);
        check('image 1 reports 4 versions were found',
          manifest.images[0].versionsFound === 4, String(manifest.images[0].versionsFound));
        check('manifest records the detected format, not the URL\'s',
          manifest.images[0].format === 'png', manifest.images[0].format);
        check('image 1 dimensions are the upgraded ones',
          manifest.images[0].width === 2400 && manifest.images[0].height === 2400,
          manifest.images[0].width + 'x' + manifest.images[0].height);
        check('manifest cites the source page',
          manifest.sourcePage === PAGE.url, manifest.sourcePage);
        check('manifest records the standard it read',
          manifest.dataSource === 'json-ld', manifest.dataSource);
        check('the og:image share card is not in the package',
          !JSON.stringify(manifest.images).includes('team-photo'));
      }
    }

    await finish(checks);
  }

  /**
   * The degraded path: no image bytes were readable, so each photo is handed to
   * chrome.downloads (which fetches the URL itself and needs no host
   * permission) and the manifest is written from data already held.
   */
  async function reportDegraded(checks, check, calls) {
    const names = calls.map((options) => String(options.filename));
    check('every photo was downloaded, plus product.json',
      calls.length === 3, `${calls.length} download(s): ${names.join(', ')}`);
    check('photos keep the gallery numbering in the product folder',
      /nike-air-max-90[\\/]01-nike-air-max-90\./.test(names[0] || '') &&
      /nike-air-max-90[\\/]02-nike-air-max-90\./.test(names[1] || ''),
      names.slice(0, 2).join(', '));
    check('the manifest is still written',
      /product\.json$/.test(names[2] || ''), names[2] || '');
    // Without bytes the extension cannot be verified, so it stays as the URL
    // claims. That is the honest outcome, not a regression.
    check('extensions fall back to the URL when bytes are unreadable',
      /\.jpg$/i.test(names[0] || ''), names[0] || '');
    check('photos are still downloaded at the UPGRADED url',
      /product-2400\.jpg$/.test(String(calls[0].url)), String(calls[0].url));
    check('the manifest is written from an extension-owned blob',
      /^blob:/.test(String(calls[2].url)));
    await finish(checks);
  }

  async function finish(checks) {
    const failed = checks.filter((entry) => !entry.pass);
    const pre = document.createElement('pre');
    pre.id = 'autotest-out';
    pre.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#fff;color:#111;overflow:auto;font:12px monospace;padding:12px;margin:0';
    pre.textContent = checks
      .map((entry) => `${entry.pass ? 'PASS' : 'FAIL'} ${entry.label}${entry.detail ? ' \u2014 ' + entry.detail : ''}`)
      .concat(['', `${checks.length - failed.length} passed, ${failed.length} failed`])
      .join('\n');
    document.body.appendChild(pre);
    window.__autotestResult = { total: checks.length, failed: failed.length };
    // Hand the result back to the harness server: --dump-dom fires when the
    // page settles, which can race a check that waits on real network I/O.
    try { await fetch('/report', { method: 'POST', body: pre.textContent }); } catch (_) { /* local only */ }
  }

  /** Deliver a runtime message to the panel exactly as the service worker would. */
  window.__deliver = (message) => {
    for (const listener of listeners.slice()) listener(message, {}, () => {});
  };
  window.__deliverCandidates = (candidates, opts) => window.__deliver({
    type: 'imgdl:candidates',
    tabId: 1,
    frameId: 0,
    payload: Object.assign({
      candidates: candidates.map((c) => Object.assign({
        width: 0, height: 0, hintWidth: 0, hintHeight: 0, displayWidth: 0, displayHeight: 0,
        bytes: 0, alt: '', title: '', nodeKey: '', svgSource: '', format: '', source: 'img', domOrder: 0
      }, c)),
      full: false,
      pageUrl: PAGE.url,
      pageTitle: PAGE.title
    }, opts || {})
  });
})();
