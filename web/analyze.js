/**
 * Reads the actual image rather than its address.
 *
 * Probing with new Image() answers "does something load, and how big is it".
 * That is not enough. A 4096px file can be a resampled 400px thumbnail, and
 * it passes every test based on dimensions alone. A host can answer a missing
 * size with a placeholder, and that passes too.
 *
 * So where the host allows a cross-origin read, this module fetches the bytes
 * and measures four things the URL cannot tell you:
 *
 *   format      from the magic number, not the file extension
 *   bytes       from the blob, not from Timing-Allow-Origin
 *   likeness    whether it is the same picture as the address you pasted
 *   effective   how much real detail the pixels carry, which is not the same
 *               as how many pixels there are
 *
 * Exposed as window.ErmazAnalysis.
 */
(function (global) {
  'use strict';

  /** Native-resolution tile used for the detail measurement. */
  const TILE = 384;
  /** Tiles sampled across the image, so one flat patch of sky cannot decide. */
  const TILE_POSITIONS = [[0.5, 0.5], [0.25, 0.35], [0.72, 0.68]];
  /** Side of the square the likeness fingerprint is reduced to. */
  const PRINT = 64;
  /** Largest edge drawn when looking for transparency. */
  const ALPHA_MAX = 512;
  /**
   * Thresholds, every one of them calibrated against real hosts and against
   * images enlarged on purpose. The numbers behind them are in the README.
   *
   * ENLARGED is a RATIO between two renditions of the same scene, not an
   * absolute reading. An absolute one was tried first and does not work:
   * genuine originals measured 0.0295 and 0.0299 while deliberate upscales
   * measured 0.0304 and 0.0325, so no single cut separates them. Comparing a
   * candidate against the address you pasted cancels the part that depends on
   * the subject, and at 0.25 none of six genuine pairs is flagged.
   */
  const ENLARGED = 0.25;
  /** Cross-correlation at or above this is the same picture. */
  const SAME = 0.90;
  /** Below this, with the same shape, it is not the picture you asked for. */
  const UNRELATED = 0.30;

  const SIGNATURES = [
    { format: 'JPEG', bytes: [0xff, 0xd8, 0xff] },
    { format: 'PNG', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
    { format: 'GIF', bytes: [0x47, 0x49, 0x46, 0x38] },
    { format: 'BMP', bytes: [0x42, 0x4d] },
    { format: 'TIFF', bytes: [0x49, 0x49, 0x2a, 0x00] },
    { format: 'TIFF', bytes: [0x4d, 0x4d, 0x00, 0x2a] }
  ];

  function matches(view, signature) {
    if (view.length < signature.length) return false;
    for (let i = 0; i < signature.length; i++) {
      if (view[i] !== signature[i]) return false;
    }
    return true;
  }

  function ascii(view, start, length) {
    let out = '';
    for (let i = start; i < start + length && i < view.length; i++) {
      out += String.fromCharCode(view[i]);
    }
    return out;
  }

  /** The format the bytes actually are. '' when nothing is recognised. */
  function formatFromBytes(view) {
    for (const signature of SIGNATURES) {
      if (matches(view, signature.bytes)) return signature.format;
    }
    if (ascii(view, 0, 4) === 'RIFF' && ascii(view, 8, 4) === 'WEBP') return 'WEBP';
    if (ascii(view, 4, 4) === 'ftyp') {
      const brand = ascii(view, 8, 4);
      if (brand === 'avif' || brand === 'avis') return 'AVIF';
      if (brand.startsWith('hei') || brand.startsWith('mif')) return 'HEIC';
    }
    const head = ascii(view, 0, 24).trim().toLowerCase();
    if (head.startsWith('<svg') || head.startsWith('<?xml')) return 'SVG';
    return '';
  }

  function makeCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  /** Luminance, as a plain array, from an ImageData. */
  function luminance(data) {
    const out = new Float32Array(data.width * data.height);
    const pixels = data.data;
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = 0.2126 * pixels[p] + 0.7152 * pixels[p + 1] + 0.0722 * pixels[p + 2];
    }
    return out;
  }

  /**
   * Zero mean, unit deviation. Two fingerprints can then be compared with a
   * plain dot product, and a brightness or contrast shift between a thumbnail
   * and its original does not count against the likeness.
   */
  function normalize(values) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) sum += values[i];
    const mean = sum / values.length;

    let variance = 0;
    for (let i = 0; i < values.length; i++) {
      const d = values[i] - mean;
      variance += d * d;
    }
    const deviation = Math.sqrt(variance / values.length);
    const out = new Float32Array(values.length);
    if (deviation < 1e-6) return out;
    for (let i = 0; i < values.length; i++) out[i] = (values[i] - mean) / deviation;
    return out;
  }

  /**
   * A 64x64 squashed, contrast-normalised greyscale of the whole frame.
   * Aspect ratio is deliberately discarded: shape is reported separately, and
   * squashing is what lets a 1:1 crop still be recognised as the same scene.
   */
  function fingerprint(bitmap) {
    const canvas = makeCanvas(PRINT, PRINT);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0, PRINT, PRINT);
    return normalize(luminance(context.getImageData(0, 0, PRINT, PRINT)));
  }

  /** 0 to 1. Cross-correlation of two fingerprints, floored at 0. */
  function likeness(a, b) {
    if (!a || !b || a.length !== b.length) return null;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
    return Math.max(0, sum / a.length);
  }

  /** Box average down by `factor`, then bilinear back up to the same size. */
  function reconstruct(tile, size, factor) {
    const small = Math.max(1, Math.floor(size / factor));
    const reduced = new Float32Array(small * small);

    for (let y = 0; y < small; y++) {
      for (let x = 0; x < small; x++) {
        let sum = 0;
        let count = 0;
        for (let dy = 0; dy < factor; dy++) {
          const sy = y * factor + dy;
          if (sy >= size) break;
          for (let dx = 0; dx < factor; dx++) {
            const sx = x * factor + dx;
            if (sx >= size) break;
            sum += tile[sy * size + sx];
            count++;
          }
        }
        reduced[y * small + x] = count ? sum / count : 0;
      }
    }

    const out = new Float32Array(size * size);
    const scale = small / size;
    for (let y = 0; y < size; y++) {
      const fy = Math.min(small - 1.0001, Math.max(0, (y + 0.5) * scale - 0.5));
      const y0 = Math.floor(fy);
      const y1 = Math.min(small - 1, y0 + 1);
      const wy = fy - y0;
      for (let x = 0; x < size; x++) {
        const fx = Math.min(small - 1.0001, Math.max(0, (x + 0.5) * scale - 0.5));
        const x0 = Math.floor(fx);
        const x1 = Math.min(small - 1, x0 + 1);
        const wx = fx - x0;
        const top = reduced[y0 * small + x0] * (1 - wx) + reduced[y0 * small + x1] * wx;
        const bottom = reduced[y1 * small + x0] * (1 - wx) + reduced[y1 * small + x1] * wx;
        out[y * size + x] = top * (1 - wy) + bottom * wy;
      }
    }
    return out;
  }

  function meanAbsoluteDifference(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
  }

  function contrastOf(values) {
    let sum = 0;
    for (let i = 0; i < values.length; i++) sum += values[i];
    const mean = sum / values.length;
    let variance = 0;
    for (let i = 0; i < values.length; i++) {
      const d = values[i] - mean;
      variance += d * d;
    }
    return Math.sqrt(variance / values.length);
  }

  /**
   * How much detail the pixels actually carry.
   *
   * Throw away everything finer than `factor` pixels and put it back by
   * interpolation. If the result is indistinguishable from what was there,
   * nothing at that scale was real, and the image was enlarged from something
   * smaller. The largest factor that survives that test sets the effective
   * resolution.
   *
   * Reported with the numbers, not as a verdict: heavy JPEG compression also
   * smooths fine detail, and an image can be soft because the lens was.
   */
  function detailOf(bitmap) {
    const size = Math.min(TILE, bitmap.width, bitmap.height);
    if (size < 32) return null;

    const canvas = makeCanvas(size, size);
    const context = canvas.getContext('2d', { willReadFrequently: true });

    let best = null;
    for (const [fx, fy] of TILE_POSITIONS) {
      const sx = Math.max(0, Math.min(bitmap.width - size, Math.round(bitmap.width * fx - size / 2)));
      const sy = Math.max(0, Math.min(bitmap.height - size, Math.round(bitmap.height * fy - size / 2)));
      context.clearRect(0, 0, size, size);
      context.drawImage(bitmap, sx, sy, size, size, 0, 0, size, size);
      const tile = luminance(context.getImageData(0, 0, size, size));
      const contrast = contrastOf(tile);
      // A flat patch carries no detail at any scale and says nothing about
      // the image, so the busiest tile is the one that gets to answer.
      if (contrast < 3) continue;
      const scales = {};
      for (const factor of [2, 4, 8]) {
        scales[factor] = meanAbsoluteDifference(tile, reconstruct(tile, size, factor)) / contrast;
      }
      if (!best || scales[2] > best.scales[2]) best = { scales, contrast };
    }

    if (!best) return { flat: true, fineness: null, scales: null };
    return { flat: false, fineness: best.scales[2], scales: best.scales };
  }

  /**
   * Compares a candidate against the address that was pasted, and says what
   * the pixels show that the dimensions cannot.
   *
   * Both readings are deliberately conservative. "Enlarged" only fires on a
   * substantial enlargement: the calibration set shows 4x and above caught,
   * 2x missed, and that is stated rather than papered over. "Different
   * picture" only fires when the shape matches too, because a crop of the
   * same scene scores low on likeness for an innocent reason.
   */
  function verdict(start, candidate, sameShape) {
    const notes = [];
    if (!start || !start.ok || !candidate.ok) return notes;

    const match = likeness(start.print, candidate.print);
    if (match !== null) {
      if (match >= SAME) {
        notes.push({ kind: 'ok', label: 'The same picture', detail: pct(match) + ' match against the address you gave' });
      } else if (match < UNRELATED && sameShape) {
        notes.push({
          kind: 'bad',
          label: 'A different picture',
          detail: 'Only ' + pct(match) + ' match, at the same shape. The host may have answered with a placeholder rather than the size asked for.'
        });
      } else if (!sameShape) {
        notes.push({ kind: 'warn', label: 'The same scene, cropped differently', detail: pct(match) + ' match' });
      } else {
        notes.push({ kind: 'warn', label: 'Mostly the same picture', detail: pct(match) + ' match, so it has been edited or re-encoded' });
      }
    }

    const a = start.detail && start.detail.fineness;
    const b = candidate.detail && candidate.detail.fineness;
    const bigger = candidate.width * candidate.height > start.width * start.height;
    // Comparing detail between two different pictures measures nothing, so
    // once likeness has ruled it a different picture, say no more about it.
    const comparable = match === null || match >= UNRELATED;
    if (bigger && a && b && comparable) {
      const ratio = b / a;
      if (ratio < ENLARGED) {
        notes.push({
          kind: 'bad',
          label: 'Enlarged, not original',
          detail: 'Carries ' + Math.round(ratio * 100) + '% of the fine detail the smaller version has, so the extra pixels were interpolated. A smaller candidate may be the better file.'
        });
      } else {
        notes.push({ kind: 'ok', label: 'Real detail', detail: 'Fine detail holds up at this size, so the pixels are not interpolated' });
      }
    }

    return notes;
  }

  function pct(value) {
    return Math.round(value * 1000) / 10 + '%';
  }

  /** Whether any pixel is actually see-through. */
  function alphaOf(bitmap, format) {
    if (format === 'JPEG' || format === 'BMP') return false;
    const scale = Math.min(1, ALPHA_MAX / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = makeCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    for (let p = 3; p < pixels.length; p += 4) {
      if (pixels[p] < 250) return true;
    }
    return false;
  }

  /**
   * Fetches and measures one address.
   *
   * Hosts that do not allow a cross-origin read simply cannot be measured.
   * That is reported as such and never guessed around: Pinterest is the one
   * major host among those checked that refuses.
   */
  async function analyze(url) {
    let blob;
    try {
      const response = await fetch(url, { mode: 'cors', referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (!response.ok) return { ok: false, reason: 'The host answered ' + response.status };
      blob = await response.blob();
    } catch (_) {
      return { ok: false, reason: 'This host does not allow other sites to read its pixels' };
    }
    return analyzeBlob(blob);
  }

  /** The measuring half, for bytes already in hand. */
  async function analyzeBlob(blob) {
    const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
    const format = formatFromBytes(head);

    let bitmap;
    try {
      bitmap = await createImageBitmap(blob);
    } catch (_) {
      return { ok: false, reason: 'The bytes arrived but are not a decodable image', bytes: blob.size, format };
    }

    try {
      return {
        ok: true,
        bytes: blob.size,
        format: format || '',
        width: bitmap.width,
        height: bitmap.height,
        hasAlpha: alphaOf(bitmap, format),
        print: fingerprint(bitmap),
        detail: detailOf(bitmap)
      };
    } finally {
      if (bitmap.close) bitmap.close();
    }
  }

  /** Bytes per megapixel. Low for its format is a hint the file is thin. */
  function density(bytes, width, height) {
    if (!bytes || !width || !height) return null;
    return bytes / ((width * height) / 1000000);
  }

  global.ErmazAnalysis = {
    analyze, analyzeBlob, likeness, verdict, density,
    ENLARGED, SAME, UNRELATED
  };
})(window);
