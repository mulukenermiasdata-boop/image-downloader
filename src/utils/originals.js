/**
 * Candidate generation for "find the original".
 *
 * image-normalizer.js *recognises* size markers in a URL. This module does the
 * inverse: given one derivative URL it proposes the URLs the full-size original
 * is likely to live at, so a caller can probe each one and keep whichever
 * actually decodes biggest.
 *
 * Nothing here promises a candidate exists. Every guess must be verified by
 * loading it; the ordering only decides which guesses are worth trying first.
 *
 * Everything here is pure (no DOM, no chrome APIs) so it can be unit tested.
 */
(function (global) {
  'use strict';
  const IMGDL = (global.IMGDL = global.IMGDL || {});
  if (IMGDL.originals) return;
  const C = IMGDL.C;
  const N = IMGDL.normalizer;

  /** Hard cap on how many URLs a caller is asked to probe. */
  const MAX_CANDIDATES = 14;

  /** Widths to try when a URL carries an explicit width we can raise. */
  const BIG_WIDTHS = [4096, 2048];

  /** Path words that mark a derivative, paired with what an original is called. */
  const WORD_UPGRADES = [
    { from: /\/thumbs?\//i, to: '/originals/', label: 'thumb' },
    { from: /\/thumbnails?\//i, to: '/originals/', label: 'thumbnail' },
    { from: /\/small\//i, to: '/large/', label: 'small' },
    { from: /\/medium\//i, to: '/large/', label: 'medium' },
    { from: /\/preview\//i, to: '/original/', label: 'preview' },
    { from: /\/resized\//i, to: '/original/', label: 'resized' },
    { from: /\/compressed\//i, to: '/original/', label: 'compressed' }
  ];

  function safeUrl(raw, base) {
    try {
      return new URL(raw, base || undefined);
    } catch (_) {
      return null;
    }
  }

  /** Split a pathname into its directory (with trailing slash) and filename. */
  function splitPath(pathname) {
    const index = pathname.lastIndexOf('/');
    if (index < 0) return { dir: '', file: pathname };
    return { dir: pathname.slice(0, index + 1), file: pathname.slice(index + 1) };
  }

  function withPathname(url, pathname) {
    const next = new URL(url.href);
    next.pathname = pathname;
    return next;
  }

  /** Drop every query param that only describes a rendering. */
  function withoutResizeParams(url) {
    const next = new URL(url.href);
    const doomed = [];
    next.searchParams.forEach((_value, key) => {
      if (C.RESIZE_PARAMS.has(key.toLowerCase())) doomed.push(key);
    });
    if (!doomed.length) return null;
    for (const key of doomed) next.searchParams.delete(key);
    return next;
  }

  /** Which width-ish query param, if any, this URL carries. */
  function widthParam(url) {
    const names = ['w', 'width', 'wid', 'sw', 'imwidth', 'maxwidth', 'mw', 'px'];
    for (const name of names) {
      for (const key of url.searchParams.keys()) {
        if (key.toLowerCase() === name) return key;
      }
    }
    return null;
  }

  /**
   * The URL with every transform segment and size token removed: the single
   * most likely home of an untouched upload.
   */
  function nakedUrl(url) {
    const decoded = N.decodeURIComponentSafe(url.pathname);
    const stripped = N.stripTransformSegments(decoded);
    const { dir, file } = splitPath(stripped);
    const { base, ext } = N.splitExtension(file);
    const bare = N.stripSizeTokens(base);
    if (!bare) return null;
    const rebuilt = dir + bare + (ext ? '.' + ext : '');
    if (rebuilt === url.pathname) return null;
    return withPathname(url, rebuilt);
  }

  /* ---------------------------------------------------------------- *
   * Host-specific rules. Each returns an array of {url, why}.
   * ---------------------------------------------------------------- */

  function pinterest(url) {
    if (!/(^|\.)pinimg\.com$/i.test(url.hostname)) return [];
    // i.pinimg.com/236x/ab/cd/ef.jpg -> /originals/ab/cd/ef.jpg
    const match = /^\/(\d{2,4}x\d{0,4}|[a-z]+_?\d{2,4}x\d{0,4})\/(.+)$/i.exec(url.pathname);
    if (!match) return [];
    return [{ url: withPathname(url, '/originals/' + match[2]), why: 'Pinterest originals path' }];
  }

  function medium(url) {
    if (!/(^|\.)medium\.com$/i.test(url.hostname)) return [];
    // miro.medium.com/v2/resize:fit:1400/format:webp/1*abc.png
    const parts = url.pathname.split('/').filter(Boolean);
    const kept = parts.filter((part) => !/^(?:resize|format|quality|fit|crop):/i.test(part));
    if (kept.length === parts.length) return [];
    return [{ url: withPathname(url, '/' + kept.join('/')), why: 'Medium transform path removed' }];
  }

  function wix(url) {
    if (!/(^|\.)wixstatic\.com$/i.test(url.hostname)) return [];
    // /media/<id>~mv2.jpg/v1/fill/w_740,h_740,.../<name>.jpg -> /media/<id>~mv2.jpg
    const match = /^(\/media\/[^/]+\.[a-z0-9]{2,5})\/v1\//i.exec(url.pathname);
    if (!match) return [];
    return [{ url: withPathname(url, match[1]), why: 'Wix v1 render path removed' }];
  }

  function googleContent(url) {
    if (!/(^|\.)(googleusercontent\.com|ggpht\.com|blogspot\.com)$/i.test(url.hostname)) return [];
    const out = [];
    // Newer form: a "=s1600-c" style suffix on the last path segment. s0 = original.
    const suffix = /=([-a-z0-9]{1,40})$/i.exec(url.pathname);
    if (suffix) {
      const base = url.pathname.slice(0, url.pathname.length - suffix[0].length);
      out.push({ url: withPathname(url, base + '=s0'), why: 'Google =s0 (original size)' });
      out.push({ url: withPathname(url, base), why: 'Google render suffix removed' });
    }
    // Older Blogger/Picasa form: a /s320/ or /w640-h480/ path segment.
    const segment = /\/(?:s\d{2,5}|w\d{2,5}(?:-h\d{2,5})?|h\d{2,5})(?:-[a-z]{1,3})?\//i.exec(url.pathname);
    if (segment) {
      out.push({
        url: withPathname(url, url.pathname.replace(segment[0], '/s0/')),
        why: 'Blogger /s0/ (original size)'
      });
    }
    return out;
  }

  function squarespace(url) {
    if (!/(^|\.)(squarespace-cdn\.com|squarespace\.com)$/i.test(url.hostname)) return [];
    const next = new URL(url.href);
    if (next.searchParams.get('format') === 'original') return [];
    next.searchParams.set('format', 'original');
    return [{ url: next, why: 'Squarespace format=original' }];
  }

  function tumblr(url) {
    if (!/(^|\.)(tumblr\.com|media\.tumblr\.com)$/i.test(url.hostname)) return [];
    const { dir, file } = splitPath(url.pathname);
    const { base, ext } = N.splitExtension(file);
    const match = /^(.*)_(\d{2,4})$/.exec(base);
    if (!match) return [];
    return [{
      url: withPathname(url, dir + match[1] + '_1280' + (ext ? '.' + ext : '')),
      why: 'Tumblr _1280 variant'
    }];
  }

  function wikimedia(url) {
    if (!/(^|\.)(wikimedia\.org|wikipedia\.org|wikibooks\.org|wiktionary\.org)$/i.test(url.hostname)) return [];
    // /wikipedia/commons/thumb/4/47/Name.png/250px-Name.png
    //   -> /wikipedia/commons/4/47/Name.png
    // The thumbnail's own name may carry prefixes (lossy-page1-250px-…), so the
    // original is "drop /thumb/ and drop the rendered filename", not a rewrite.
    const match = /^(.*)\/thumb(\/.+)\/[^/]+$/.exec(url.pathname);
    if (!match) return [];
    return [{
      url: withPathname(url, match[1] + match[2]),
      why: 'Wikimedia original (thumb path removed)'
    }];
  }

  const HOST_RULES = [pinterest, medium, wix, googleContent, squarespace, tumblr, wikimedia];

  /* ---------------------------------------------------------------- *
   * Generic rules.
   * ---------------------------------------------------------------- */

  function genericRules(url, raw) {
    const out = [];

    const unwrapped = N.unwrapProxy(raw);
    if (unwrapped) {
      const inner = safeUrl(unwrapped);
      if (inner) out.push({ url: inner, why: 'Proxied source URL' });
    }

    const naked = nakedUrl(url);
    if (naked) out.push({ url: naked, why: 'CDN transforms and size tokens removed' });

    const noParams = withoutResizeParams(url);
    if (noParams) out.push({ url: noParams, why: 'Resize parameters dropped' });

    const widthKey = widthParam(url);
    if (widthKey) {
      for (const width of BIG_WIDTHS) {
        const next = new URL(url.href);
        next.searchParams.set(widthKey, String(width));
        // A height alongside it would crop; let the server pick one.
        for (const key of ['h', 'height', 'hei', 'sh', 'maxheight', 'mh']) {
          for (const present of Array.from(next.searchParams.keys())) {
            if (present.toLowerCase() === key) next.searchParams.delete(present);
          }
        }
        out.push({ url: next, why: `Width raised to ${width}` });
      }
    }

    for (const upgrade of WORD_UPGRADES) {
      if (!upgrade.from.test(url.pathname)) continue;
      out.push({
        url: withPathname(url, url.pathname.replace(upgrade.from, upgrade.to)),
        why: `Path "${upgrade.label}" swapped for an original`
      });
    }

    // "logo-200px.png" / "hero-200px@2x.jpg". image-normalizer deliberately
    // leaves these alone (they are weak evidence for merging two URLs into one
    // identity), but as a guess to probe they cost nothing.
    const pixels = splitPath(url.pathname);
    const pixelName = N.splitExtension(pixels.file);
    const pixelMatch = /^(.+?)[-_.]\d{2,5}px(?:@\d+(?:\.\d+)?x)?$/i.exec(pixelName.base);
    if (pixelMatch && pixelMatch[1].length >= 2) {
      out.push({
        url: withPathname(url, pixels.dir + pixelMatch[1] + (pixelName.ext ? '.' + pixelName.ext : '')),
        why: 'Pixel-size suffix removed'
      });
    }

    // A derivative served as webp/avif often has a jpg or png upload behind it.
    const { dir, file } = splitPath(N.stripTransformSegments(N.decodeURIComponentSafe(url.pathname)));
    const { base, ext } = N.splitExtension(file);
    if (/^(?:webp|avif)$/i.test(ext)) {
      const bare = N.stripSizeTokens(base) || base;
      for (const swap of ['jpg', 'png']) {
        out.push({
          url: withPathname(url, dir + bare + '.' + swap),
          why: `Served as ${ext}, trying .${swap}`
        });
      }
    }

    // name_640.jpg -> name_2048.jpg, for hosts that number by width.
    const variant = N.numericVariant(raw);
    if (variant && variant.number < 1600) {
      const plain = splitPath(url.pathname);
      const parsed = N.splitExtension(plain.file);
      const stem = /^(.*[^\d])[-_.](\d{2,5})$/.exec(N.stripSizeTokens(parsed.base));
      if (stem) {
        const separator = N.stripSizeTokens(parsed.base).charAt(stem[1].length);
        out.push({
          url: withPathname(url, plain.dir + stem[1] + separator + '2048' + (parsed.ext ? '.' + parsed.ext : '')),
          why: 'Numeric size in the name raised to 2048'
        });
      }
    }

    return out;
  }

  /* ---------------------------------------------------------------- */

  /**
   * Propose URLs that might hold the full-size original of `raw`.
   *
   * Returns `{ input, candidates }` where candidates are ordered most
   * promising first and never include `raw` itself. Every entry is a guess
   * that the caller must verify by loading it.
   */
  function candidates(raw) {
    const input = typeof raw === 'string' ? raw.trim() : '';
    const url = safeUrl(input);
    if (!url || !/^https?:$/i.test(url.protocol)) {
      return { input, candidates: [] };
    }

    const found = [];
    for (const rule of HOST_RULES) found.push(...rule(url));
    found.push(...genericRules(url, input));

    const seen = new Set([url.href]);
    const out = [];
    for (const entry of found) {
      if (!entry || !entry.url) continue;
      const href = entry.url.href;
      if (seen.has(href)) continue;
      if (!/^https?:$/i.test(entry.url.protocol)) continue;
      seen.add(href);
      out.push({ url: href, why: entry.why, originality: N.originalityScore(href) });
    }

    // Host rules and the naked URL are the dependable ones, so keep their
    // order; sort only by how original the result looks, stably.
    out.sort((a, b) => b.originality - a.originality);

    return { input: url.href, candidates: out.slice(0, MAX_CANDIDATES) };
  }

  IMGDL.originals = {
    candidates,
    MAX_CANDIDATES
  };
})(typeof self !== 'undefined' ? self : globalThis);
