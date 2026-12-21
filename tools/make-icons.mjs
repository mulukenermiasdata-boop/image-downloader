/**
 * Generates icons/icon{16,32,48,128}.png from icons/src/*.svg, plus a
 * 512px master and a contact sheet for judging the small sizes.
 *
 *   node tools/make-icons.mjs
 *
 * Two sources, on purpose:
 *
 *   icon.svg        the full mark. A stack of three cards inside a glowing
 *                   ring, the front one holding a real picture, with a green
 *                   download badge. Used at 48 and 128.
 *   icon-small.svg  the same identity with most of it removed: the ring
 *                   becomes the plate's own edge, the stack collapses to one
 *                   sliver, the arrow is a solid outline. Used at 16 and 32.
 *
 * The split is not decoration. Rendering the full mark down to 16px gives a
 * dark square with a blue smudge in it, and the badge's stroked stem and
 * chevron merge into a plus sign. 16px is the toolbar icon, the one a user
 * sees all day, so it gets artwork drawn for 16px.
 *
 * This replaced a pure-Node rasteriser. That version could not draw the
 * gradients, the blur or the translucent cards this mark is made of, so
 * rendering now goes through Chrome, which every contributor already has and
 * which is the renderer the icons are actually displayed in. tools/png.mjs
 * stays for tools/serve.mjs.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'icons', 'src');
const OUT = path.join(root, 'icons');

/** Which artwork each size is cut from. */
const PLAN = [
  { size: 16, art: 'icon-small.svg' },
  { size: 32, art: 'icon-small.svg' },
  { size: 48, art: 'icon.svg' },
  { size: 128, art: 'icon.svg' },
  { size: 512, art: 'icon.svg', out: path.join(root, 'store-assets', 'icon512.png') }
];

const CHROME = [
  process.env.CHROME,
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) {
  console.error('Chrome not found. Set CHROME=/path/to/chrome and run again.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let next = 1; const pending = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data); const w = pending.get(m.id);
      if (!w) return; pending.delete(m.id);
      m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result);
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

const art = {};
for (const name of new Set(PLAN.map((p) => p.art))) {
  art[name] = fs.readFileSync(path.join(SRC, name), 'utf8');
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdl-icons-'));
const pageFile = path.join(profile, 'render.html');
fs.writeFileSync(pageFile, `<!DOCTYPE html><html><body style="margin:0"><script>
const ART = ${JSON.stringify(art)};
const load = (name, size) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('svg failed: ' + name));
  img.width = size; img.height = size;
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(ART[name]);
});
window.__render = async (name, size) => {
  const img = await load(name, size);
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.clearRect(0, 0, size, size);
  g.drawImage(img, 0, 0, size, size);
  return c.toDataURL('image/png');
};
// True size beside a hard-pixel blow-up: 16px has to be judged as 16px and
// not as a shrunken picture of a big render.
window.__sheet = async (plan) => {
  const BOX = 208, pad = 26, lab = 26, top = 136;
  const shots = [];
  for (const p of plan) {
    const d = await window.__render(p.art, p.size);
    const im = new Image();
    await new Promise((r) => { im.onload = r; im.src = d; });
    shots.push({ size: p.size, im });
  }
  const c = document.createElement('canvas');
  c.width = pad + shots.length * (BOX + pad);
  c.height = pad + top + pad + BOX + pad + lab;
  const g = c.getContext('2d');
  g.fillStyle = '#eef0f3'; g.fillRect(0, 0, c.width, c.height);
  let x = pad;
  for (const { size, im } of shots) {
    g.imageSmoothingEnabled = true;
    g.drawImage(im, Math.round(x + BOX / 2 - size / 2), Math.round(pad + top - size));
    g.imageSmoothingEnabled = false;
    g.drawImage(im, x, pad * 2 + top, BOX, BOX);
    g.strokeStyle = '#cbd2db'; g.strokeRect(x + .5, pad * 2 + top + .5, BOX, BOX);
    g.fillStyle = '#111827'; g.font = '600 15px sans-serif'; g.textAlign = 'center';
    g.fillText(size + ' x ' + size, x + BOX / 2, c.height - pad + 4);
    x += BOX + pad;
  }
  return c.toDataURL('image/png');
};
</script></body></html>`);

const port = 9000 + Math.floor(Math.random() * 800);
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-extensions', '--force-device-scale-factor=1',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  'file:///' + pageFile.replace(/\\/g, '/')
], { stdio: ['ignore', 'ignore', 'ignore'] });

const write = (file, dataUrl) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return fs.statSync(file).size;
};

let code = 0;
try {
  let wsUrl = null;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const p = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (p) wsUrl = p.webSocketDebuggerUrl;
    } catch (_) { /* not up yet */ }
    if (!wsUrl) await sleep(120);
  }
  if (!wsUrl) throw new Error('Chrome never offered a debug target');
  const client = await connect(wsUrl);
  await sleep(450);

  for (const p of PLAN) {
    const r = await client.send('Runtime.evaluate', {
      expression: `window.__render(${JSON.stringify(p.art)}, ${p.size})`,
      awaitPromise: true, returnByValue: true
    });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    const file = p.out || path.join(OUT, `icon${p.size}.png`);
    const bytes = write(file, r.result.value);
    console.log(`  ${path.relative(root, file).padEnd(30)} ${String(bytes).padStart(7)} bytes   from ${p.art}`);
  }

  const sheetPlan = PLAN.filter((p) => p.size <= 128).map((p) => ({ size: p.size, art: p.art }));
  const s = await client.send('Runtime.evaluate', {
    expression: `window.__sheet(${JSON.stringify(sheetPlan)})`,
    awaitPromise: true, returnByValue: true
  });
  if (s.exceptionDetails) throw new Error(s.exceptionDetails.text);
  const sheet = path.join(root, 'store-assets', 'icon-contact-sheet.png');
  write(sheet, s.result.value);
  console.log(`  ${path.relative(root, sheet)}`);

  client.close();
} catch (err) {
  console.error('icon generation failed:', err.message);
  code = 1;
} finally {
  chrome.kill('SIGKILL');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* temp */ }
}
process.exit(code);
