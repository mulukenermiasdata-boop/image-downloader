/**
 * Puts two candidates next to each other.
 *
 * The images are aligned on the SCENE, not on pixels. Showing a 400px
 * thumbnail and a 4272px original each at "100%" would show two unrelated
 * crops of the same photograph and compare nothing. Both are instead drawn
 * at the same scene width, taken from the sharper of the two, so zooming in
 * shows the same corner of the same picture in both panes and the difference
 * in real detail becomes the thing you are looking at.
 *
 * Exposed as window.ErmazCompare.
 */
(function (global) {
  'use strict';

  /** Widest the difference canvas is computed at. Beyond this it crawls. */
  const DIFF_MAX = 1100;
  /** Difference is faint by nature, so it is multiplied to be visible. */
  const DIFF_GAIN = 4;

  let rows = [];
  let mode = 'side';
  let zoom = 'fit';
  let split = 50;

  let card, meta, body, note, pickerA, pickerB;

  function el(id) { return document.getElementById(id); }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function selected() {
    const a = rows.find((row) => row.url === pickerA.value);
    const b = rows.find((row) => row.url === pickerB.value);
    return { a, b };
  }

  function label(row, index) {
    return (index === 0 ? 'The address you gave' : row.reason) +
      '  (' + row.width + ' x ' + row.height + ')';
  }

  function fillPickers() {
    for (const picker of [pickerA, pickerB]) {
      const previous = picker.value;
      clear(picker);
      rows.forEach((row, index) => {
        const option = document.createElement('option');
        option.value = row.url;
        option.textContent = label(row, index);
        picker.appendChild(option);
      });
      if (rows.some((row) => row.url === previous)) picker.value = previous;
    }
  }

  /** Scene width in pixels: whichever of the two carries more. */
  function sceneWidth(a, b) {
    return Math.max(a.width, b.width);
  }

  function scaleFor(a, b, paneWidth) {
    const base = sceneWidth(a, b);
    if (zoom === '100') return 1;
    if (zoom === '200') return 2;
    return Math.min(1, paneWidth / base);
  }

  function image(row, widthPx) {
    const img = document.createElement('img');
    img.referrerPolicy = 'no-referrer';
    img.src = row.url;
    img.alt = '';
    img.style.width = Math.round(widthPx) + 'px';
    img.style.height = 'auto';
    return img;
  }

  function renderSide(a, b) {
    const paneWidth = Math.max(160, Math.floor((body.clientWidth - 2) / 2));
    const scale = scaleFor(a, b, paneWidth);
    const width = sceneWidth(a, b) * scale;

    for (const row of [a, b]) {
      const pane = document.createElement('div');
      pane.className = 'compare-pane';
      const caption = document.createElement('p');
      caption.className = 'compare-caption';
      caption.textContent = row.width + ' x ' + row.height;
      const scroller = document.createElement('div');
      scroller.className = 'compare-scroll';
      scroller.appendChild(image(row, width));
      pane.appendChild(caption);
      pane.appendChild(scroller);
      body.appendChild(pane);
    }

    // One scrollbar drives both, or the panes show different corners and the
    // comparison stops being one.
    const scrollers = body.querySelectorAll('.compare-scroll');
    let syncing = false;
    scrollers.forEach((scroller) => {
      scroller.addEventListener('scroll', () => {
        if (syncing) return;
        syncing = true;
        scrollers.forEach((other) => {
          if (other === scroller) return;
          other.scrollLeft = scroller.scrollLeft;
          other.scrollTop = scroller.scrollTop;
        });
        syncing = false;
      });
    });
  }

  function renderSlider(a, b) {
    const scale = scaleFor(a, b, Math.max(160, body.clientWidth));
    const width = sceneWidth(a, b) * scale;

    const wrap = document.createElement('div');
    wrap.className = 'compare-slider';

    const under = image(a, width);
    under.className = 'slider-layer';
    const over = image(b, width);
    over.className = 'slider-layer slider-top';
    over.style.clipPath = 'inset(0 0 0 ' + split + '%)';

    const handle = document.createElement('input');
    handle.type = 'range';
    handle.min = '0';
    handle.max = '100';
    handle.value = String(split);
    handle.className = 'slider-handle';
    handle.setAttribute('aria-label', 'Wipe between the two versions');
    handle.addEventListener('input', () => {
      split = Number(handle.value);
      over.style.clipPath = 'inset(0 0 0 ' + split + '%)';
    });

    wrap.appendChild(under);
    wrap.appendChild(over);
    body.appendChild(wrap);
    body.appendChild(handle);
  }

  async function renderDifference(a, b) {
    const status = document.createElement('p');
    status.className = 'compare-caption';
    status.textContent = 'Reading both images...';
    body.appendChild(status);

    const load = async (row) => {
      const response = await fetch(row.url, { mode: 'cors', referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (!response.ok) throw new Error('status');
      return createImageBitmap(await response.blob());
    };

    let bitmapA;
    let bitmapB;
    try {
      [bitmapA, bitmapB] = await Promise.all([load(a), load(b)]);
    } catch (_) {
      status.textContent =
        'A difference needs to read the pixels of both, and this host does not allow that. ' +
        'Side by side and the slider still work, because those only display the images.';
      return;
    }

    const width = Math.min(DIFF_MAX, Math.max(bitmapA.width, bitmapB.width));
    const height = Math.round(width * bitmapA.height / bitmapA.width);

    const draw = (bitmap) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0, width, height);
      return context.getImageData(0, 0, width, height);
    };

    const dataA = draw(bitmapA);
    const dataB = draw(bitmapB);
    if (bitmapA.close) bitmapA.close();
    if (bitmapB.close) bitmapB.close();

    const out = new ImageData(width, height);
    let total = 0;
    for (let i = 0; i < out.data.length; i += 4) {
      let worst = 0;
      for (let channel = 0; channel < 3; channel++) {
        const delta = Math.abs(dataA.data[i + channel] - dataB.data[i + channel]);
        total += delta;
        if (delta > worst) worst = delta;
        out.data[i + channel] = Math.min(255, delta * DIFF_GAIN);
      }
      out.data[i + 3] = 255;
      if (worst === 0) {
        out.data[i] = out.data[i + 1] = out.data[i + 2] = 0;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.className = 'compare-diff';
    canvas.getContext('2d').putImageData(out, 0, 0);

    const mean = total / (out.data.length / 4 * 3);
    status.textContent =
      'Average difference ' + (mean / 255 * 100).toFixed(2) + '% per channel, brightened ' +
      DIFF_GAIN + 'x so it can be seen. Black is identical; edges mean one is softer, ' +
      'blocks mean one is more compressed, whole shapes mean the picture itself changed.';
    body.appendChild(canvas);
  }

  function render() {
    if (!card || rows.length < 2) return;
    const { a, b } = selected();
    if (!a || !b) return;

    clear(body);
    body.className = 'compare-body mode-' + mode;
    meta.textContent = a.width + ' x ' + a.height + '  against  ' + b.width + ' x ' + b.height;

    if (a.url === b.url) {
      const same = document.createElement('p');
      same.className = 'compare-caption';
      same.textContent = 'Pick two different addresses to compare.';
      body.appendChild(same);
      return;
    }

    if (mode === 'side') renderSide(a, b);
    else if (mode === 'slider') renderSlider(a, b);
    else renderDifference(a, b);

    note.textContent = mode === 'difference'
      ? ''
      : 'Both are drawn at the same scene width, taken from the sharper of the two, so zooming to 200% compares the same corner of the same picture.';
  }

  /** Called after a probe, with the candidates that actually loaded. */
  function show(loaded) {
    card = card || el('compare-card');
    if (!card) return;
    meta = meta || el('compare-meta');
    body = body || el('compare-body');
    note = note || el('compare-note');
    pickerA = pickerA || el('compare-a');
    pickerB = pickerB || el('compare-b');

    rows = loaded;
    if (rows.length < 2) {
      card.hidden = true;
      return;
    }

    card.hidden = false;
    fillPickers();
    // Default to the pasted address against the best thing found, which is
    // the comparison anyone arriving here actually wants.
    pickerA.value = rows[0].url;
    pickerB.value = (rows.find((row) => row.best) || rows[rows.length - 1]).url;
    render();
  }

  function bind() {
    card = el('compare-card');
    if (!card) return;
    meta = el('compare-meta');
    body = el('compare-body');
    note = el('compare-note');
    pickerA = el('compare-a');
    pickerB = el('compare-b');

    card.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;

      const nextMode = target.getAttribute('data-mode');
      if (nextMode) {
        mode = nextMode;
        card.querySelectorAll('[data-mode]').forEach((button) => {
          button.classList.toggle('is-active', button === target);
        });
        render();
        return;
      }

      const nextZoom = target.getAttribute('data-czoom');
      if (nextZoom) {
        zoom = nextZoom;
        card.querySelectorAll('[data-czoom]').forEach((button) => {
          button.classList.toggle('is-active', button === target);
        });
        render();
      }
    });

    pickerA.addEventListener('change', render);
    pickerB.addEventListener('change', render);
  }

  global.ErmazCompare = { bind, show };
})(window);
