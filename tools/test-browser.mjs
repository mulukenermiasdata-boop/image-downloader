/**
 * Runs the browser-side suites headlessly and fails the build on any failure.
 *
 *   node tools/test-browser.mjs
 *
 * `npm test` covers the pure logic in a vm sandbox. These four suites cover
 * what a sandbox cannot: the scanner reading a real DOM, the product extractor
 * reading real structured data, and the side panel actually producing a real
 * ZIP through the real download pipeline.
 *
 * Two mechanisms, for a reason:
 *   - Page suites print their results into the DOM, read back with --dump-dom
 *     under a virtual time budget.
 *   - Panel suites wait on real network I/O, which --dump-dom races (the dump
 *     fires when the page settles, and a virtual clock elapses instantly while
 *     a real fetch is outstanding). Those POST their result to the harness
 *     server instead, which observes it whenever it arrives.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 5661);
const BASE = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'imgdl-browser-'));
const reportFile = path.join(tmp, 'report.txt');

const CHROME_CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].filter(Boolean);

const chrome = CHROME_CANDIDATES.find((candidate) => {
  try { return fs.existsSync(candidate); } catch (_) { return false; }
});
if (!chrome) {
  console.error('Chrome not found. Set CHROME=/path/to/chrome and retry.');
  console.error('Looked in:\n  ' + CHROME_CANDIDATES.join('\n  '));
  process.exit(1);
}

/** Page suites: result is printed into #out and read back from the DOM. */
const PAGE_SUITES = [
  { name: 'scanner (real DOM)', url: '/test/preview/scan-test.html' },
  { name: 'product extraction (real DOM)', url: '/test/preview/product-test.html' }
];

/** Panel suites: result is POSTed to /report because they await real fetches. */
const PANEL_SUITES = [
  { name: 'product export -> ZIP', url: '/test/preview/index.html?granted=1&autotest=product' },
  { name: 'product export -> no readable bytes', url: '/test/preview/index.html?autotest=product&nobytes=1' }
];

function runChrome(url, extraArgs) {
  return new Promise((resolve) => {
    const args = [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--mute-audio',
      `--user-data-dir=${path.join(tmp, 'profile-' + Math.random().toString(36).slice(2))}`
    ].concat(extraArgs, [url]);
    const child = spawn(chrome, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    const kill = setTimeout(() => child.kill('SIGKILL'), 45000);
    child.on('close', () => { clearTimeout(kill); resolve(out); });
    child.on('error', () => { clearTimeout(kill); resolve(out); });
  });
}

/** Pull "<n> passed, <n> failed" out of a result blob. */
function parseSummary(text) {
  const match = /(\d+)\s+passed,\s+(\d+)\s+failed/.exec(text);
  if (!match) return null;
  return { passed: Number(match[1]), failed: Number(match[2]) };
}

function stripTags(html) {
  const section = /<pre[^>]*id="(?:out|autotest-out)"[^>]*>([\s\S]*?)<\/pre>/.exec(html);
  if (!section) return '';
  return section[1].replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

const server = spawn(process.execPath, [path.join(root, 'tools', 'serve.mjs')], {
  cwd: root,
  env: Object.assign({}, process.env, { PORT: String(PORT), REPORT_FILE: reportFile }),
  stdio: ['ignore', 'ignore', 'inherit']
});

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${BASE}/test/preview/index.html`);
      if (response.ok) return true;
    } catch (_) { /* not up yet */ }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return false;
}

let exitCode = 0;

try {
  // The panel harness is generated from the shipping markup; regenerate so a
  // stale copy can never make a broken panel look fine.
  spawn(process.execPath, [path.join(root, 'tools', 'make-preview.mjs')], { stdio: 'ignore' });
  await new Promise((resolve) => setTimeout(resolve, 300));

  if (!await waitForServer()) {
    console.error(`preview server never came up on ${BASE}`);
    process.exit(1);
  }

  const results = [];

  for (const suite of PAGE_SUITES) {
    const html = await runChrome(BASE + suite.url, ['--virtual-time-budget=10000', '--dump-dom']);
    const body = stripTags(html);
    results.push({ name: suite.name, summary: parseSummary(body), body });
  }

  for (const suite of PANEL_SUITES) {
    try { fs.rmSync(reportFile, { force: true }); } catch (_) { /* fine */ }
    await runChrome(BASE + suite.url, []);
    let body = '';
    try { body = fs.readFileSync(reportFile, 'utf8'); } catch (_) { /* reported below */ }
    results.push({ name: suite.name, summary: parseSummary(body), body });
  }

  let totalPassed = 0;
  let totalFailed = 0;
  for (const result of results) {
    if (!result.summary) {
      console.log(`\n\x1b[31mNO RESULT\x1b[0m  ${result.name}`);
      console.log('  the suite produced no summary — it did not finish');
      exitCode = 1;
      continue;
    }
    totalPassed += result.summary.passed;
    totalFailed += result.summary.failed;
    const bad = result.summary.failed > 0;
    if (bad) exitCode = 1;
    console.log(`\n${bad ? '\x1b[31mFAIL\x1b[0m' : '\x1b[32mPASS\x1b[0m'}  ${result.name} — ` +
      `${result.summary.passed} passed, ${result.summary.failed} failed`);
    if (bad) {
      for (const line of result.body.split('\n')) {
        if (line.startsWith('FAIL')) console.log('  ' + line);
      }
    }
  }

  console.log(`\n${totalPassed} passed, ${totalFailed} failed across ${results.length} browser suites`);
} finally {
  server.kill('SIGKILL');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* best effort */ }
}

process.exit(exitCode);
