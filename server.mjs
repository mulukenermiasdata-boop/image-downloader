/**
 * Static server for the web app (web/).
 *
 * Zero dependencies. It serves an explicit allowlist, never a directory tree
 * rooted at the repository, so source, tools, tests and store assets stay
 * private even though they sit next to the pages being served.
 *
 *   node server.mjs            # http://localhost:3000
 *   PORT=8080 node server.mjs
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(ROOT, 'web');

/**
 * Shared logic served straight out of src/utils so the web app and the
 * extension cannot drift apart. Allowlisted by name: nothing else in src/
 * is reachable.
 */
const LIB = new Set(['constants.js', 'image-normalizer.js', 'originals.js']);

/** Pages that live in docs/ but are linked from the web app. */
const ALIASES = new Map([
  ['/privacy-policy.html', path.join(ROOT, 'docs', 'privacy-policy.html')]
]);

const TYPES = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8'
}));

const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  // Images may come from anywhere (that is the product); code may not.
  'Content-Security-Policy': [
    "default-src 'self'",
    'img-src * data: blob:',
    'connect-src *',
    "script-src 'self'",
    "style-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
};

/** Map a request path to a file on disk, or null if it is not allowlisted. */
function resolveTarget(pathname) {
  if (pathname === '/' || pathname === '') return path.join(WEB, 'index.html');
  if (ALIASES.has(pathname)) return ALIASES.get(pathname);

  const lib = /^\/lib\/([A-Za-z0-9._-]+)$/.exec(pathname);
  if (lib) {
    return LIB.has(lib[1]) ? path.join(ROOT, 'src', 'utils', lib[1]) : null;
  }

  // Everything else must resolve to a file inside web/ and nowhere else.
  const candidate = path.resolve(WEB, '.' + pathname);
  const relative = path.relative(WEB, candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return candidate;
}

const server = http.createServer(async (request, response) => {
  const send = (status, body, headers = {}) => {
    response.writeHead(status, Object.assign({}, SECURITY, headers));
    response.end(body);
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return send(405, 'Method not allowed', { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
  } catch (_) {
    return send(400, 'Bad request', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  if (pathname === '/healthz') {
    return send(200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8' });
  }

  const target = resolveTarget(pathname);
  if (!target) return send(404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });

  try {
    const stat = await fs.stat(target);
    if (!stat.isFile()) throw new Error('not a file');
    const extension = path.extname(target).toLowerCase();
    const headers = {
      'Content-Type': TYPES.get(extension) || 'application/octet-stream',
      'Content-Length': String(stat.size),
      // No content hashing in the filenames, so code and markup must revalidate
      // or a deploy would leave browsers running the previous version.
      'Cache-Control': /^\.(png|jpg|svg|ico)$/.test(extension)
        ? 'public, max-age=86400'
        : 'no-cache'
    };
    if (request.method === 'HEAD') return send(200, '', headers);
    return send(200, await fs.readFile(target), headers);
  } catch (_) {
    return send(404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
  }
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, '0.0.0.0', () => {
  console.log(`Image Downloader web app on http://localhost:${port}`);
});
