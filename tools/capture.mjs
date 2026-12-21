/**
 * Real-time page capture over the DevTools protocol. Development only.
 *
 *   node tools/capture.mjs <url> <out.png> [width] [height] [settleMs]
 *
 * Why not `chrome --headless --screenshot`? That drives the page on a VIRTUAL
 * clock. Virtual time pauses for a pending network fetch but not for image
 * DECODE, so a grid of multi-megapixel images captures with some tiles still
 * blank, and which ones varies run to run. Here the page runs on the real
 * clock and we wait for every image to report a non-zero naturalWidth before
 * asking for the frame, so the capture is deterministic.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [url, out, width = '1280', height = '800', settleMs = '1200'] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node tools/capture.mjs <url> <out.png> [width] [height] [settleMs]');
  process.exit(1);
}

const CHROME = [
  process.env.CHROME,
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chrome not found; set CHROME=/path/to/chrome'); process.exit(1); }

const port = 9200 + Math.floor(Math.random() * 600);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdl-cap-'));

const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  `--window-size=${width},${height}`, 'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore'] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function devtoolsTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (_) { /* not listening yet */ }
    await sleep(125);
  }
  throw new Error('Chrome never exposed a DevTools page target');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let next = 1;
    const pending = new Map();
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      msg.error ? waiter.reject(new Error(msg.error.message)) : waiter.resolve(msg.result);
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

/** Resolves once every <img> on the page, and in same-origin frames, has decoded. */
const ALL_IMAGES_READY = `(() => {
  const docs = [document];
  for (const f of document.querySelectorAll('iframe')) {
    try { if (f.contentDocument) docs.push(f.contentDocument); } catch (_) {}
  }
  let total = 0, ready = 0;
  for (const d of docs) {
    for (const img of d.querySelectorAll('img')) {
      if (!img.src || img.src.startsWith('data:')) continue;
      total++;
      if (img.complete && img.naturalWidth > 0) ready++;
    }
  }
  return total + ':' + ready;
})()`;

let code = 0;
try {
  const client = await connect(await devtoolsTarget());
  await client.send('Page.enable');
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: Number(width), height: Number(height), deviceScaleFactor: 1, mobile: false
  });
  await client.send('Page.navigate', { url });

  let last = '';
  let stable = 0;
  for (let i = 0; i < 160; i++) {
    await sleep(125);
    const { result } = await client.send('Runtime.evaluate', {
      expression: ALL_IMAGES_READY, returnByValue: true
    });
    const value = String(result.value || '0:0');
    const [total, ready] = value.split(':').map(Number);
    // Hold until the counts stop moving AND nothing is still undecoded, so a
    // late-arriving tile cannot be missed by an early exit.
    stable = (value === last && total > 0 && total === ready) ? stable + 1 : 0;
    last = value;
    if (stable >= 4) break;
  }
  if (last.split(':')[0] !== last.split(':')[1]) {
    console.error(`WARNING: ${last.split(':')[1]} of ${last.split(':')[0]} images decoded`);
    code = 2;
  }

  await sleep(Number(settleMs));
  const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log(`${out}  ${width}x${height}  images ${last}`);
  client.close();
} catch (err) {
  console.error('capture failed:', err.message);
  code = 1;
} finally {
  chrome.kill('SIGKILL');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}

process.exit(code);
