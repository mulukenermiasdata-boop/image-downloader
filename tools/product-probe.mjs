/**
 * Does a page publish schema.org Product markup? Development only.
 *
 *   node tools/product-probe.mjs <url> [url...]
 *
 * Answers the one question that decides whether product extraction lights up
 * on a given store, and reports a hit rate over the batch.
 *
 * It must run a real browser. Many Shopify themes inject their JSON-LD with
 * JavaScript, so fetching the HTML and grepping for "@type":"Product" reports
 * a confident zero on stores that plainly do have it. The probe has to be able
 * to see what the extension sees, which is the rendered DOM.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const urls = process.argv.slice(2);
if (!urls.length) {
  console.error('usage: node tools/product-probe.mjs <url> [url...]');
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MODULES = ['constants', 'image-normalizer']
  .map((f) => fs.readFileSync(path.join(process.cwd(), 'src', 'utils', f + '.js'), 'utf8'))
  .join('\n;\n') + '\n;undefined';

const CHECK = `(() => {
  const out = { ld: 0, micro: 0, og: '', title: document.title.slice(0, 70), names: [], images: 0 };
  const PRODUCTY = /^(product|productgroup|individualproduct|productmodel)$/i;
  const seenImages = new Set();
  const seenUrls = new Set();
  // A gallery is what decides whether the feature has anything to show, so
  // count DISTINCT PHOTOS, and let the extension's own identity key decide
  // what distinct means. Counting URL strings is not the same question and
  // gives the wrong answer: Allbirds declares one shoe at &width=100, 300,
  // 600 and 900, which is four URLs and one photo. Stores also repeat a
  // single URL across every variant node, which is the same trap inverted.
  const identity = (url) => {
    try { return self.IMGDL.normalizer.identityKey(url); } catch (_) { return url; }
  };
  const addImages = (value, depth) => {
    if (!value || depth > 4) return;
    if (typeof value === 'string') {
      const u = value.trim();
      if (u) { seenUrls.add(u); seenImages.add(identity(u)); }
      return;
    }
    if (Array.isArray(value)) { value.forEach((v) => addImages(v, depth + 1)); return; }
    if (typeof value === 'object') addImages(value.url || value.contentUrl || '', depth + 1);
  };
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 6) return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, depth + 1)); return; }
    const t = node['@type'];
    const types = (Array.isArray(t) ? t : [t]).filter(Boolean)
      .map((s) => String(s).split(/[/:#]/).pop());
    if (types.some((s) => PRODUCTY.test(s))) {
      out.ld++;
      addImages(node.image, 0);
      if (node.name) out.names.push(String(node.name).slice(0, 40));
    }
    for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'hasVariant', 'itemListElement']) {
      if (node[k]) walk(node[k], depth + 1);
    }
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try { walk(JSON.parse(s.textContent), 0); } catch (_) {}
  });
  document.querySelectorAll('[itemscope][itemtype]').forEach((el) => {
    if (/schema\\.org\\/(Product|ProductGroup)/i.test(el.getAttribute('itemtype') || '')) out.micro++;
  });
  const og = document.querySelector('meta[property="og:type"]');
  out.og = og ? (og.getAttribute('content') || '') : '';
  out.images = seenImages.size;
  out.urls = seenUrls.size;
  return JSON.stringify(out);
})()`;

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

const port = 9700 + Math.floor(Math.random() * 250);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdl-probe-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--mute-audio', '--no-first-run',
  '--no-default-browser-check', '--disable-extensions',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--window-size=1400,1000', 'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore'] });

let hit = 0, miss = 0, fail = 0;
try {
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const p = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (p) wsUrl = p.webSocketDebuggerUrl;
    } catch (_) { /* not up */ }
    if (!wsUrl) await sleep(125);
  }
  const client = await connect(wsUrl);
  await client.send('Page.enable');
  await client.send('Runtime.enable');

  for (const url of urls) {
    const host = (() => { try { return new URL(url).host; } catch (_) { return url; } })();
    try {
      await client.send('Page.navigate', { url });
      await sleep(5000);
      // Measure with the extension's own grouping, not a lookalike.
      await client.send('Runtime.evaluate', { expression: MODULES, returnByValue: true });
      const { result } = await client.send('Runtime.evaluate', { expression: CHECK, returnByValue: true });
      const r = JSON.parse(result.value);
      const found = r.ld > 0 || r.micro > 0;
      if (found) hit++; else miss++;
      const how = r.ld ? `json-ld x${r.ld}` : r.micro ? `microdata x${r.micro}` : `none (og:type=${r.og || '-'})`;
      const gallery = found ? `${String(r.images).padStart(2)} photo${r.images === 1 ? ' ' : 's'} from ${String(r.urls).padStart(2)} url${r.urls === 1 ? ' ' : 's'}` : '      -        ';
      console.log(`  ${found ? 'YES' : ' - '}  ${host.padEnd(24)} ${gallery}  ${how.padEnd(14)}${r.names.length ? '  ' + r.names[0] : ''}`);
    } catch (err) {
      fail++;
      console.log(`  ERR  ${host.padEnd(24)} ${err.message.slice(0, 50)}`);
    }
  }
  client.close();
} catch (err) {
  console.error('probe failed:', err.message);
} finally {
  chrome.kill('SIGKILL');
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}

const tested = hit + miss;
console.log(`\n  Product markup on ${hit} of ${tested} reachable pages` +
  (tested ? ` (${Math.round((hit / tested) * 100)}%)` : '') +
  (fail ? `, ${fail} failed` : ''));
