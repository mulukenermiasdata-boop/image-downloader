/**
 * Build the store / YouTube promo video. Development only.
 *
 *   node tools/make-promo.mjs [--work DIR] [--out FILE] [--fps N]
 *                             [--frames 0,4.5,12] [--thumb] [--no-audio]
 *
 * Every frame is drawn by a page whose whole appearance is a pure function of
 * time: `__seek(t)` sets each element's geometry and opacity, and nothing in
 * the stylesheet animates or transitions on its own. The renderer therefore
 * never races the clock the way a CSS animation plus a screenshot does, and
 * re-running this produces the same frames byte for byte.
 *
 * The five screenshots are real captures of the shipping extension, used at
 * their native 1280x800 with no scaling, so the UI text in the video is the
 * same pixels the user photographed. Anything magnified is magnified on
 * purpose, inside a visible inset.
 *
 * Needs: Chrome, ffmpeg/ffprobe, and edge-tts on PATH (narration only).
 */
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'store-assets', 'video');
const ICON = path.join(ROOT, 'icons', 'src', 'icon.svg');

const CANVAS = { w: 1920, h: 1080 };
const VOICE = 'en-US-AndrewNeural';
const RATE = '-4%';
const LEAD = 0.35;   // quiet beat before the line starts, so the picture lands first
const TAIL = 0.75;   // and after it ends, so the viewer can read
const FIRST_LEAD = 0.9;

/**
 * Frames come out of Chrome as JPEG, not PNG. Encoding a 1920x1080 PNG of a
 * grainy gradient costs 850ms against 88ms for JPEG, which is the difference
 * between a 35 minute render and a 4 minute one. Both are re-encoded to h.264
 * afterwards; `npm run promo:check` measures what the round trip actually
 * costs by comparing finished video frames against PNG references.
 */
const JPEG_QUALITY = 96;

/**
 * One beat per sentence. `box` and `zoom` rectangles are in the coordinate
 * space of the 1280x800 screenshot, not of the canvas.
 *
 * The narration repeats no claim the store listing does not already make. The
 * listing was corrected to match what the feature measurably does, and a promo
 * that widens it again would put the overclaim back.
 */
const BEATS = [
  {
    id: 'title',
    card: { title: 'Image Downloader', tag: 'Best Quality' },
    say: 'Image Downloader finds the images on a page, and helps you save the best version of each one.'
  },
  {
    id: 'scan',
    shot: 'scan',
    head: 'Scan the page',
    sub: 'Every image it finds, with its real dimensions, format and size.',
    say: 'Click the toolbar icon. The panel opens beside the page and lists every image it finds, with dimensions, format and size.',
    boxes: [[924, 130, 346, 52]]
  },
  {
    id: 'group',
    shot: 'scan',
    head: 'Same photo,\nmany sizes',
    sub: 'Grouped into one result. The largest is marked Best.',
    say: 'When a page serves the same photo at several sizes, those versions are grouped into one result, and the largest is marked as best.',
    zoom: { rect: [927, 300, 324, 170], scale: 2.2, at: [170, 300] }
  },
  {
    id: 'options',
    shot: 'options',
    head: 'Filters and formats',
    sub: 'Narrow the list by size, type and orientation. Then choose how the files are saved.',
    say: 'Filter by size, format and orientation. Then choose the file format, the naming, and whether to save the batch as a zip.',
    boxes: [[922, 290, 344, 190], [918, 534, 352, 248]]
  },
  {
    id: 'product',
    shot: 'product',
    head: 'Product pages',
    sub: 'It reads the product details the store already publishes, and saves those photos as one set.',
    say: 'On a product page, it reads the product details the store already publishes, and saves those photos as one set.',
    boxes: [[926, 298, 330, 60]]
  },
  {
    id: 'context',
    shot: 'context',
    head: 'Right click\nany image',
    sub: 'Download best quality, without opening the panel.',
    say: 'Or right click any image on the page, and download it at the best quality that page offers.',
    zoom: { rect: [795, 530, 162, 122], scale: 2.3, at: [168, 300] }
  },
  {
    id: 'privacy',
    shot: 'scan',
    head: 'Private by design',
    sub: 'No account. No tracking. Nothing uploaded.',
    say: 'Everything happens inside your browser. No account, no tracking, and nothing is uploaded.',
    zoom: { rect: [926, 764, 340, 28], scale: 2.4, at: [232, 470] }
  },
  {
    id: 'cta',
    card: { title: 'Image Downloader: Best Quality', tag: 'Free in the Chrome Web Store' },
    say: 'Image Downloader, Best Quality. Free in the Chrome Web Store.'
  }
];

const SHOT_FILES = {
  scan: path.join(SHOTS, 'shot-scan.png'),
  options: path.join(SHOTS, 'shot-options.png'),
  product: path.join(SHOTS, 'shot-product.png'),
  context: path.join(SHOTS, 'shot-context.png')
};

/* ------------------------------------------------------------------ args */

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : argv[i + 1];
};
const has = (name) => argv.includes(name);

const WORK = path.resolve(flag('--work', path.join(ROOT, 'dist', 'promo')));
const OUT = path.resolve(flag('--out', path.join(WORK, 'image-downloader-promo.mp4')));
const FPS = Number(flag('--fps', '30'));
const ONLY = flag('--frames', '');
const WITH_AUDIO = !has('--no-audio');

const CHROME = [
  process.env.CHROME,
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chrome not found; set CHROME=/path/to/chrome'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fileUrl = (p) => 'file:///' + p.replace(/\\/g, '/').replace(/^\//, '');

/* ------------------------------------------------------------- narration */

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: false });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} failed (${r.status}): ${r.stderr || r.stdout}`);
  return r.stdout;
}

function durationOf(file) {
  const out = run('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file
  ]);
  return Number(out.trim());
}

/**
 * One mp3 per line, regenerated only when the line or the voice changes.
 *
 * The service behind edge-tts refuses perhaps half of all requests at busy
 * times with "No audio was received", regardless of the text, and leaves a
 * zero byte file behind when it does. Only a non-empty file that ffprobe can
 * read counts as a take.
 */
function narrate(beats) {
  const dir = path.join(WORK, 'audio');
  fs.mkdirSync(dir, { recursive: true });
  for (const beat of beats) {
    const mp3 = path.join(dir, `${beat.id}.mp3`);
    const stamp = path.join(dir, `${beat.id}.hash`);
    const want = crypto.createHash('sha256').update(`${VOICE}|${RATE}|${beat.say}`).digest('hex');
    const have = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8') : '';
    const usable = fs.existsSync(mp3) && fs.statSync(mp3).size > 2000;
    if (!usable || have !== want) {
      let got = 0;
      for (let attempt = 1; attempt <= 8 && !got; attempt++) {
        try {
          // --rate must stay one argv token: argparse reads a leading minus as a flag.
          run('edge-tts', ['--voice', VOICE, `--rate=${RATE}`, '--text', beat.say, '--write-media', mp3]);
          got = fs.existsSync(mp3) ? fs.statSync(mp3).size : 0;
        } catch (err) {
          got = 0;
        }
        if (got <= 2000) {
          got = 0;
          spawnSync('ping', ['-n', '3', '127.0.0.1'], { stdio: 'ignore' });  // ~2s pause
          process.stdout.write(`  ${beat.id}: retry ${attempt}\n`);
        }
      }
      if (!got) throw new Error(`edge-tts never returned audio for "${beat.id}"`);
      fs.writeFileSync(stamp, want);
    }
    beat.audio = mp3;
    beat.speech = durationOf(mp3);
    if (!(beat.speech > 0.5)) throw new Error(`narration for "${beat.id}" is ${beat.speech}s`);
  }
}

/* -------------------------------------------------------------- timeline */

function timeline(beats) {
  let at = 0;
  for (const [i, beat] of beats.entries()) {
    beat.lead = i === 0 ? FIRST_LEAD : LEAD;
    beat.start = at;
    beat.dur = beat.lead + (beat.speech || 3) + TAIL;
    beat.voiceAt = at + beat.lead;
    at += beat.dur;
  }
  return at;
}

/* ------------------------------------------------------------------ page */

function page(beats, total) {
  const data = {
    beats: beats.map((b) => ({
      id: b.id, shot: b.shot || null, head: b.head || '', sub: b.sub || '',
      card: b.card || null, boxes: b.boxes || null, zoom: b.zoom || null,
      start: b.start, dur: b.dur, lead: b.lead, speech: b.speech || 3
    })),
    total,
    shots: Object.fromEntries(Object.entries(SHOT_FILES).map(([k, v]) => [k, fileUrl(v)])),
    icon: fileUrl(ICON),
    canvas: CANVAS
  };

  // Static grain. Dark flat gradients band badly once h.264 has had its way
  // with them; a fixed noise layer at 3% breaks the bands up.
  const grain = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
       <filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3"/></filter>
       <rect width="200" height="200" filter="url(#n)"/>
     </svg>`
  )}`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin:0; padding:0; box-sizing:border-box; transition:none !important; animation:none !important; }
  html,body { width:${CANVAS.w}px; height:${CANVAS.h}px; overflow:hidden; background:#070b12; }
  body { font-family:"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif; -webkit-font-smoothing:antialiased; }
  #glow { position:absolute; inset:0; }
  #grain { position:absolute; inset:0; background-image:url("${grain}"); opacity:.035; mix-blend-mode:overlay; }
  #stage { position:absolute; inset:0; }

  .brand { position:absolute; left:96px; top:86px; display:flex; align-items:center; gap:15px; }
  .brand img { width:46px; height:46px; display:block; }
  .brand span { font-size:21px; font-weight:600; color:#cbd5e1; letter-spacing:.2px; }

  #col { position:absolute; left:96px; top:0; width:470px; height:100%;
         display:flex; flex-direction:column; justify-content:center; }
  #head { font-size:52px; font-weight:700; line-height:1.12; letter-spacing:-.6px; color:#f1f5f9;
          white-space:pre-line; }
  #sub  { font-size:25px; font-weight:400; line-height:1.45; color:#93a3b8; margin-top:22px; }

  #win { position:absolute; left:600px; top:140px; width:1280px; height:800px;
         border-radius:14px; overflow:hidden; background:#0e1420;
         box-shadow:0 40px 90px rgba(0,0,0,.62), 0 0 0 1px #1b2434; }
  #win img.shot { position:absolute; left:0; top:0; width:1280px; height:800px; display:block; }

  #box { position:absolute; border:3px solid #fbbf24; border-radius:9px;
         box-shadow:0 0 0 4000px rgba(4,8,14,.60), 0 0 24px rgba(251,191,36,.5); }
  #inset { position:absolute; overflow:hidden; border-radius:10px; background:#fff;
           box-shadow:0 24px 60px rgba(0,0,0,.65), 0 0 0 3px #fbbf24; }
  #inset img { position:absolute; left:0; top:0; width:1280px; height:800px;
               transform-origin:0 0; display:block; }

  #card { position:absolute; inset:0; display:flex; flex-direction:column;
          align-items:center; justify-content:center; gap:0; }
  #card img { width:184px; height:184px; display:block; }
  #cardTitle { font-size:62px; font-weight:700; letter-spacing:-1px; color:#f8fafc; margin-top:44px; text-align:center; }
  #cardTag { font-size:29px; font-weight:400; color:#8fa3bb; margin-top:18px; text-align:center; }

  #bar { position:absolute; left:0; bottom:0; height:4px;
         background:linear-gradient(90deg,#2563eb,#22a95c); opacity:.55; }
  </style></head><body>
  <div id="glow"></div><div id="grain"></div>
  <div id="stage">
    <div class="brand" id="brand"><img id="brandIcon"><span>Image Downloader</span></div>
    <div id="col"><div id="head"></div><div id="sub"></div></div>
    <div id="win"><div id="box"></div><div id="inset"><img id="insetImg"></div></div>
    <div id="card"><img id="cardIcon"><div id="cardTitle"></div><div id="cardTag"></div></div>
  </div>
  <div id="bar"></div>
  <script>
  const D = ${JSON.stringify(data)};
  const $ = (id) => document.getElementById(id);
  const WIN = { x:600, y:140, w:1280, h:800 };

  // Every screenshot is in the DOM from the start. Swapping an <img> src
  // mid-render would decode on a later frame and drop a blank one.
  const shotEls = {};
  for (const [name, url] of Object.entries(D.shots)) {
    const img = new Image();
    img.className = 'shot'; img.src = url; img.style.opacity = '0';
    $('win').insertBefore(img, $('box'));
    shotEls[name] = img;
  }
  $('brandIcon').src = D.icon; $('cardIcon').src = D.icon; $('insetImg').src = D.shots.scan;

  const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
  const ease = (p) => { p = clamp01(p); return 1 - Math.pow(1 - p, 3); };
  const easeIO = (p) => { p = clamp01(p); return p < .5 ? 4*p*p*p : 1 - Math.pow(-2*p + 2, 3) / 2; };
  const mix = (a, b, p) => a + (b - a) * p;

  function beatAt(t) {
    let i = 0;
    for (let k = 0; k < D.beats.length; k++) if (t >= D.beats[k].start) i = k;
    return i;
  }

  window.__seek = (t) => {
    const i = beatAt(t);
    const b = D.beats[i];
    const prev = i > 0 ? D.beats[i - 1] : null;
    const next = i + 1 < D.beats.length ? D.beats[i + 1] : null;
    const tl = t - b.start;
    const out = Math.max(0, tl - (b.dur - 0.22)) / 0.22;      // 0 until the last 220ms
    const inP = ease(tl / 0.36);
    const alpha = clamp01(inP) * (1 - clamp01(out));

    // Background: one slow sweep over the whole film, so no frame is identical
    // to the one before it even where the content holds still.
    const p = t / D.total;
    const gx = mix(18, 74, easeIO(p)), gy = mix(16, 78, p);
    $('glow').style.background =
      'radial-gradient(900px 620px at ' + gx.toFixed(2) + '% ' + gy.toFixed(2) + '%, rgba(37,99,235,.20), rgba(0,0,0,0) 70%),' +
      'radial-gradient(760px 540px at ' + (100 - gx).toFixed(2) + '% ' + (100 - gy).toFixed(2) + '%, rgba(34,169,92,.13), rgba(0,0,0,0) 72%),' +
      'linear-gradient(160deg,#080d15,#0b1220 55%,#070b12)';
    $('bar').style.width = (D.canvas.w * clamp01(p)).toFixed(1) + 'px';

    const card = b.card;
    $('card').style.opacity = card ? alpha : 0;
    $('card').style.display = card ? 'flex' : 'none';
    if (card) {
      $('cardTitle').textContent = card.title;
      $('cardTag').textContent = card.tag;
      // The icon settles the last few pixels rather than sitting dead still.
      const rise = (1 - ease(tl / 0.9)) * 26;
      $('card').style.transform = 'translateY(' + (-rise).toFixed(2) + 'px)';
    }

    const textOn = card ? 0 : alpha;
    $('col').style.opacity = textOn;
    $('brand').style.opacity = card ? 0 : clamp01(alpha * 0.9);
    $('head').textContent = b.head; $('sub').textContent = b.sub;
    const slide = (1 - ease(tl / 0.62)) * 34;
    $('col').style.transform = 'translateX(' + (-slide).toFixed(2) + 'px)';

    // Window: visible for any beat with a shot. A shot that carries over from
    // the previous beat is not faded at all, it simply stays put while the
    // words beside it change.
    const heldIn = Boolean(b.shot && prev && prev.shot === b.shot);
    const heldOut = Boolean(b.shot && next && next.shot === b.shot);
    $('win').style.opacity = !b.shot ? 0
      : (heldIn ? 1 : clamp01(inP)) * (heldOut ? 1 : (1 - clamp01(out)));
    $('win').style.display = b.shot ? 'block' : 'none';
    for (const [name, el] of Object.entries(shotEls)) el.style.opacity = (name === b.shot) ? 1 : 0;

    // Highlight. With two rectangles the ring travels from the first to the
    // second about halfway through the line, which both shows the second
    // control and keeps the middle of a long beat moving.
    const boxEl = $('box');
    if (b.boxes && b.boxes.length) {
      const appear = ease((tl - 0.3) / 0.5);
      let r = b.boxes[0];
      if (b.boxes.length > 1) {
        const swapAt = b.lead + b.speech * 0.42;
        const q = easeIO((tl - swapAt) / 0.6);
        r = b.boxes[0].map((v, k) => mix(v, b.boxes[1][k], q));
      }
      const pulse = 0.34 + 0.26 * (0.5 + 0.5 * Math.sin(tl * 2.6));
      boxEl.style.display = 'block';
      boxEl.style.opacity = (appear * (1 - clamp01(out))).toFixed(3);
      boxEl.style.left = (r[0] - 4).toFixed(1) + 'px';
      boxEl.style.top = (r[1] - 4).toFixed(1) + 'px';
      boxEl.style.width = (r[2] + 8).toFixed(1) + 'px';
      boxEl.style.height = (r[3] + 8).toFixed(1) + 'px';
      boxEl.style.boxShadow = '0 0 0 4000px rgba(4,8,14,' + (0.60 * appear).toFixed(3) + '), 0 0 26px rgba(251,191,36,' + pulse.toFixed(3) + ')';
    } else {
      boxEl.style.display = 'none';
    }

    // Magnifier: grows out of the region it magnifies, so it is obvious which
    // part of the real screenshot is being enlarged.
    const ins = $('inset');
    if (b.zoom) {
      const z = b.zoom, [rx, ry, rw, rh] = z.rect;
      const g = ease((tl - 0.45) / 0.75);
      const s = mix(1, z.scale, g);
      const x = mix(rx, z.at[0], g), y = mix(ry, z.at[1], g);
      ins.style.display = 'block';
      ins.style.opacity = (clamp01(g * 1.6) * (1 - clamp01(out))).toFixed(3);
      ins.style.left = x.toFixed(1) + 'px'; ins.style.top = y.toFixed(1) + 'px';
      ins.style.width = (rw * s).toFixed(1) + 'px'; ins.style.height = (rh * s).toFixed(1) + 'px';
      // Only ever assigned when it really changes: a reassigned src can decode
      // on a later frame and leave one frame blank.
      const want = D.shots[b.shot];
      if ($('insetImg').getAttribute('src') !== want) $('insetImg').src = want;
      $('insetImg').style.transform = 'scale(' + s.toFixed(4) + ') translate(' + (-rx) + 'px,' + (-ry) + 'px)';
      // The ring marks the source while the inset is away from it.
      boxEl.style.display = 'block';
      boxEl.style.opacity = (ease((tl - 0.3) / 0.5) * (1 - clamp01(out))).toFixed(3);
      boxEl.style.left = (rx - 4) + 'px'; boxEl.style.top = (ry - 4) + 'px';
      boxEl.style.width = (rw + 8) + 'px'; boxEl.style.height = (rh + 8) + 'px';
      boxEl.style.boxShadow = '0 0 0 4000px rgba(4,8,14,' + (0.60 * clamp01(g * 2)).toFixed(3) + '), 0 0 22px rgba(251,191,36,.5)';
    } else {
      ins.style.display = 'none';
    }
    return true;
  };

  window.__ready = async () => {
    await document.fonts.ready;
    const imgs = [...document.images];
    await Promise.all(imgs.map((im) => im.complete && im.naturalWidth
      ? null
      : new Promise((r) => { im.onload = r; im.onerror = r; })));
    return imgs.filter((im) => !im.naturalWidth).length;
  };
  </script></body></html>`;
}

/* ------------------------------------------------------------- thumbnail */

const THUMB = { w: 1280, h: 720 };

/**
 * The YouTube thumbnail. The tile on the right is a real crop of the real
 * screenshot, enlarged, not an illustration of one: the "5 versions" link and
 * the 811x960 under it are what the panel actually said on that page.
 */
function thumbPage() {
  const crop = { x: 927, y: 300, w: 324, h: 170, scale: 1.8 };
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  * { margin:0; padding:0; box-sizing:border-box; }
  html,body { width:${THUMB.w}px; height:${THUMB.h}px; overflow:hidden;
    background:
      radial-gradient(760px 520px at 12% 8%, rgba(37,99,235,.26), rgba(0,0,0,0) 70%),
      radial-gradient(620px 460px at 92% 96%, rgba(34,169,92,.16), rgba(0,0,0,0) 72%),
      linear-gradient(160deg,#080d15,#0c1322 55%,#070b12);
    font-family:"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif; }
  .brand { position:absolute; left:64px; top:62px; display:flex; align-items:center; gap:14px; }
  .brand img { width:44px; height:44px; }
  .brand span { font-size:21px; font-weight:700; letter-spacing:3.5px; color:#cbd5e1; }
  h1 { position:absolute; left:64px; top:168px; width:556px;
       font-size:68px; font-weight:700; line-height:1.07; letter-spacing:-1.5px;
       color:#f8fafc; white-space:pre-line; }
  h2 { position:absolute; left:64px; top:356px; width:556px;
       font-size:50px; font-weight:700; line-height:1.1; letter-spacing:-.8px;
       color:#fbbf24; white-space:pre-line; }
  p  { position:absolute; left:64px; top:556px; font-size:25px; color:#8fa3bb; }
  .tile { position:absolute; left:${THUMB.w - 56 - crop.w * crop.scale}px; top:206px;
          width:${crop.w * crop.scale}px; height:${crop.h * crop.scale}px;
          overflow:hidden; border-radius:14px; background:#fff;
          box-shadow:0 30px 70px rgba(0,0,0,.7), 0 0 0 4px #fbbf24; }
  .tile img { position:absolute; left:0; top:0; width:1280px; height:800px;
              transform-origin:0 0; transform:scale(${crop.scale}) translate(${-crop.x}px,${-crop.y}px); }
  </style></head><body>
  <div class="brand"><img src="${fileUrl(ICON)}"><span>IMAGE DOWNLOADER</span></div>
  <h1>FIVE SIZES\nOF ONE PHOTO.</h1>
  <h2>IT SAVES\nTHE BIGGEST.</h2>
  <p>Free Chrome extension</p>
  <div class="tile"><img src="${fileUrl(SHOT_FILES.scan)}"></div>
  <script>
  window.__seek = () => true;
  window.__ready = async () => {
    await document.fonts.ready;
    const imgs = [...document.images];
    await Promise.all(imgs.map((im) => im.complete && im.naturalWidth ? null
      : new Promise((r) => { im.onload = r; im.onerror = r; })));
    return imgs.filter((im) => !im.naturalWidth).length;
  };
  </script></body></html>`;
}

/* ---------------------------------------------------------------- render */

async function devtools(port) {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (target) return target.webSocketDebuggerUrl;
    } catch (_) { /* not up yet */ }
    await sleep(120);
  }
  throw new Error('Chrome never exposed a DevTools target');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let next = 1;
    const pending = new Map();
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data);
      const w = pending.get(msg.id);
      if (!w) return;
      pending.delete(msg.id);
      msg.error ? w.reject(new Error(msg.error.message)) : w.resolve(msg.result);
    });
    ws.addEventListener('error', reject);
    ws.addEventListener('open', () => resolve({
      send(method, params) {
        const id = next++;
        ws.send(JSON.stringify({ id, method, params: params || {} }));
        return new Promise((res, rej) => pending.set(id, { resolve: res, reject: rej }));
      },
      close: () => ws.close()
    }));
  });
}

async function render(html, times, outDir, label, fmt = 'jpeg', size = CANVAS, pageName = 'promo.html') {
  fs.mkdirSync(outDir, { recursive: true });
  const pageFile = path.join(WORK, pageName);
  fs.writeFileSync(pageFile, html);

  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdl-promo-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--force-device-scale-factor=1', '--font-render-hinting=none',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--window-size=${size.w},${size.h}`, 'about:blank'
  ], { stdio: ['ignore', 'ignore', 'ignore'] });

  let cdp;
  try {
    cdp = await connect(await devtools(port));
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: size.w, height: size.h, deviceScaleFactor: 1, mobile: false
    });
    await cdp.send('Page.navigate', { url: fileUrl(pageFile) });
    await sleep(900);
    const ready = await cdp.send('Runtime.evaluate', {
      expression: 'window.__ready()', awaitPromise: true, returnByValue: true
    });
    const broken = ready.result && ready.result.value;
    if (broken) throw new Error(`${broken} image(s) failed to load into the promo page`);

    const started = Date.now();
    for (const [i, t] of times.entries()) {
      await cdp.send('Runtime.evaluate', {
        expression: `window.__seek(${t})`, returnByValue: true
      });
      const shot = await cdp.send('Page.captureScreenshot', {
        format: fmt, captureBeyondViewport: false,
        ...(fmt === 'jpeg' ? { quality: JPEG_QUALITY } : {}),
        clip: { x: 0, y: 0, width: size.w, height: size.h, scale: 1 }
      });
      const ext = fmt === 'jpeg' ? 'jpg' : 'png';
      const name = label === 'preview'
        ? `t-${t.toFixed(2).replace('.', '_')}.${ext}`
        : `f-${String(i + 1).padStart(5, '0')}.${ext}`;
      fs.writeFileSync(path.join(outDir, name), Buffer.from(shot.data, 'base64'));
      if (i % 120 === 0 || i === times.length - 1) {
        const pct = ((i + 1) / times.length * 100).toFixed(0);
        const rate = (i + 1) / ((Date.now() - started) / 1000);
        process.stdout.write(`  ${label}: ${i + 1}/${times.length} (${pct}%, ${rate.toFixed(1)}/s)\n`);
      }
    }
  } finally {
    if (cdp) cdp.close();
    chrome.kill();
  }
}

/* ----------------------------------------------------------------- audio */

function mixNarration(beats, total, out) {
  const args = ['-hide_banner', '-y', '-loglevel', 'error'];
  for (const b of beats) args.push('-i', b.audio);
  const chains = beats.map((b, i) => {
    const ms = Math.round(b.voiceAt * 1000);
    return `[${i}:a]aresample=48000,adelay=${ms}|${ms}[a${i}]`;
  });
  const mixIn = beats.map((_, i) => `[a${i}]`).join('');
  const filter = [
    ...chains,
    `${mixIn}amix=inputs=${beats.length}:normalize=0:dropout_transition=0[m]`,
    `[m]apad,atrim=0:${total.toFixed(3)},loudnorm=I=-14:TP=-1.5:LRA=11[out]`
  ].join(';');
  args.push('-filter_complex', filter, '-map', '[out]',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', out);
  run('ffmpeg', args);
}

/* ------------------------------------------------------------------ main */

const beats = BEATS.map((b) => ({ ...b }));
fs.mkdirSync(WORK, { recursive: true });

if (WITH_AUDIO) {
  console.log(`Narrating ${beats.length} lines with ${VOICE} ...`);
  narrate(beats);
} else {
  for (const b of beats) b.speech = Math.max(2.2, b.say.split(/\s+/).length / 2.7);
}

const total = timeline(beats);
console.log(`Timeline: ${total.toFixed(2)}s over ${beats.length} beats`);
for (const b of beats) {
  console.log(`  ${b.start.toFixed(2).padStart(6)}s  ${b.id.padEnd(8)} ${b.dur.toFixed(2)}s  "${b.say.slice(0, 54)}..."`);
}

// The checker reads this back: it has no business recomputing the timing and
// then agreeing with itself.
fs.writeFileSync(path.join(WORK, 'timeline.json'), JSON.stringify({
  total, fps: FPS, voice: VOICE, canvas: CANVAS,
  beats: beats.map((b) => ({
    id: b.id, start: b.start, dur: b.dur, lead: b.lead, voiceAt: b.voiceAt,
    speech: b.speech, shot: b.shot || null, say: b.say
  }))
}, null, 2));

const html = page(beats, total);

if (has('--thumb')) {
  const out = path.join(ROOT, 'store-assets');
  await render(thumbPage(), [0], WORK, 'thumb', 'png', THUMB, 'thumb.html');
  fs.renameSync(path.join(WORK, 'f-00001.png'), path.join(out, 'youtube-thumbnail-1280x720.png'));
  console.log(`Wrote ${path.join(out, 'youtube-thumbnail-1280x720.png')}`);
  process.exit(0);
}

if (ONLY) {
  const times = ONLY.split(',').map(Number);
  await render(html, times, path.join(WORK, 'frames-preview'), 'preview', 'png');
  console.log(`Preview frames in ${path.join(WORK, 'frames-preview')}`);
  process.exit(0);
}

const frameDir = path.join(WORK, 'frames');
const count = Math.round(total * FPS);
const onDisk = fs.existsSync(frameDir) ? fs.readdirSync(frameDir).length : 0;
if (has('--reuse-frames') && onDisk === count) {
  console.log(`Reusing ${count} frames already rendered in ${frameDir}`);
} else {
  fs.rmSync(frameDir, { recursive: true, force: true });
  const times = Array.from({ length: count }, (_, i) => i / FPS);
  console.log(`Rendering ${count} frames at ${FPS}fps ...`);
  await render(html, times, frameDir, 'frames');
}

let audio = null;
if (WITH_AUDIO) {
  audio = path.join(WORK, 'narration.m4a');
  console.log('Mixing narration ...');
  mixNarration(beats, total, audio);
}

console.log('Encoding ...');
fs.mkdirSync(path.dirname(OUT), { recursive: true });
const enc = ['-hide_banner', '-y', '-loglevel', 'error',
  '-framerate', String(FPS), '-i', path.join(frameDir, 'f-%05d.jpg')];
if (audio) enc.push('-i', audio);
enc.push(
  // JPEG frames arrive as full-range yuvj420p carrying JPEG's own matrix, and
  // left alone that is what x264 writes out. Players that ignore the range
  // flag then crush the darks of a film that is mostly dark, so this converts
  // to studio range bt709 and tags it.
  //
  // The conversion goes through RGB on purpose. Asking scale to change the
  // range in YUV leaves the matrix alone while the tags claim bt709, and the
  // decoder then undoes a transform that was never applied: measured over the
  // window, that path returns 35.9dB against the rendered frame where this one
  // returns 37.7dB. It is a colour error, not a quality setting.
  '-vf', 'format=rgb24,scale=out_range=tv:out_color_matrix=bt709,format=yuv420p',
  '-color_range', 'tv', '-colorspace', 'bt709',
  '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '16',
  '-profile:v', 'high', '-level', '4.1',
  '-x264-params', 'keyint=60:min-keyint=30',
  '-movflags', '+faststart'
);
if (audio) enc.push('-c:a', 'copy', '-shortest');
enc.push(OUT);
run('ffmpeg', enc);

const size = fs.statSync(OUT).size;
console.log(`\nWrote ${OUT}`);
console.log(`  ${(size / 1e6).toFixed(1)} MB, ${total.toFixed(2)}s, ${CANVAS.w}x${CANVAS.h}, ${FPS}fps`);
