/**
 * Run the SHIPPING scanner against a real web page and dump what it found.
 * Development only, never shipped.
 *
 *   node tools/live-sample.mjs <url> [out.js]
 *
 * It loads the same three files the service worker injects into a tab
 * (constants, image-normalizer, scanner), calls the real scan(), and writes
 * the real snapshot as test/preview/live-data.js. The preview harness picks
 * that up and renders the real side panel against it, so a store screenshot
 * can show genuine output from a genuine page instead of a fixture.
 *
 * Nothing here talks to the extension in the user's browser: it loads the
 * source files straight off disk, which is what makes the result reproducible.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [url, outArg] = process.argv.slice(2);
if (!url) {
  console.error('usage: node tools/live-sample.mjs <url> [out.js]');
  process.exit(1);
}
const out = outArg || path.join(root, 'test', 'preview', 'live-data.js');

const INJECT = [
  'src/utils/constants.js',
  'src/utils/image-normalizer.js',
  'src/content/scanner.js'
];

const CHROME = [
  process.env.CHROME,
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].filter(Boolean).find((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
if (!CHROME) { console.error('Chrome not found; set CHROME=/path/to/chrome'); process.exit(1); }

const port = 9300 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdl-live-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1440,1200', 'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore'] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (_) { /* not up */ }
    await sleep(125);
  }
  throw new Error('no DevTools target');
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let next = 1;
    const pending = new Map();
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(e.data);
      const w = pending.get(m.id);
      if (!w) return;
      pending.delete(m.id);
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

let code = 0;
try {
  const client = await connect(await target());
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Page.navigate', { url });

  // Let the page settle: lazy images need a scroll before they even request.
  await sleep(3500);
  await client.send('Runtime.evaluate', {
    expression: 'window.scrollTo(0, document.body.scrollHeight); true'
  });
  await sleep(1500);
  await client.send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0); true' });
  await sleep(1500);

  for (const rel of INJECT) {
    const source = fs.readFileSync(path.join(root, rel), 'utf8');
    const res = await client.send('Runtime.evaluate', { expression: source, returnByValue: false });
    if (res.exceptionDetails) throw new Error(`${rel}: ${res.exceptionDetails.text}`);
  }

  const { result, exceptionDetails } = await client.send('Runtime.evaluate', {
    expression: `(async () => {
      await IMGDL.scanner.scan({ measure: true });
      const snap = IMGDL.scanner.snapshot(true);
      return JSON.stringify({
        candidates: snap.candidates,
        pageUrl: snap.pageUrl || location.href,
        pageTitle: snap.pageTitle || document.title,
        productSources: snap.productSources || null
      });
    })()`,
    awaitPromise: true,
    returnByValue: true
  });
  if (exceptionDetails) throw new Error(exceptionDetails.text);

  const data = JSON.parse(result.value);
  const banner = `/**\n * Captured from a real page by tools/live-sample.mjs. Development only.\n` +
    ` * Source: ${data.pageUrl}\n * Taken:  ${new Date().toISOString()}\n` +
    ` * This is real output from the shipping scanner, not a fixture.\n */\n`;
  fs.writeFileSync(out, `${banner}window.__LIVE_SAMPLE = ${JSON.stringify(data, null, 2)};\n`);

  const withProduct = data.productSources &&
    ((data.productSources.ldJson || []).length || (data.productSources.microdata || []).length);
  console.log(`${data.candidates.length} candidates from ${data.pageTitle}`);
  console.log(`structured product data: ${withProduct ? 'yes' : 'no'}`);
  console.log(`wrote ${out}`);
  client.close();
} catch (err) {
  console.error('live sample failed:', err.message);
  code = 1;
} finally {
  chrome.kill('SIGKILL');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}

process.exit(code);
