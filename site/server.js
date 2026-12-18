// Node adapter for WIRE Desk. Runs the same worker bundle on Node.
// Env vars: PORT, DATABASE_URL or DB_PATH (sqlite file), plus all secrets.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load the worker bundle (built). It exports { default: { fetch } }.
let worker;
try {
  worker = await import('./worker.js');
} catch (e) {
  console.error('Failed to load worker.js. Run npm run build first.', e);
  process.exit(1);
}
const handler = (worker.default && worker.default.fetch) ? worker.default.fetch : worker.fetch;

const PORT = Number(process.env.PORT || 8080);
const ASSETS = path.join(__dirname, 'public');

function serveStatic(req, res) {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = path.join(ASSETS, p);
  if (!file.startsWith(ASSETS)) { res.statusCode = 403; return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; return res.end('not found'); }
    const ext = path.extname(file).toLowerCase();
    const types = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webmanifest':'application/manifest+json' };
    res.setHeader('Content-Type', types[ext] || 'application/octet-stream');
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  // Try the worker first for /api/* and dynamic routes.
  if (req.url.startsWith('/api/') || req.url === '/healthz') {
    try {
      const url = new URL(req.url, `http://localhost:${PORT}`);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(',') : v);
      const init = { method: req.method, headers };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        init.body = Buffer.concat(chunks);
      }
      const request = new Request(url, init);
      // Minimal env shim. Replace D1 with a file-backed shim or Postgres as needed.
      const env = {
        DB: null,
        ASSETS: null,
        APP_ORIGIN: process.env.APP_ORIGIN || `http://localhost:${PORT}`,
        OWNER_EMAIL: process.env.OWNER_EMAIL || 'etherlancer1@gmail.com',
        OWNER_PASSWORD_HASH: process.env.OWNER_PASSWORD_HASH || '',
        OWNER_PASSWORD_SALT: process.env.OWNER_PASSWORD_SALT || '',
        FREEBUFF_CLIENT_ID: process.env.FREEBUFF_CLIENT_ID || '',
        FREEBUFF_ISSUER: process.env.FREEBUFF_ISSUER || '',
      };
      const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
      const response = await handler(request, env, ctx);
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      const buf = Buffer.from(await response.arrayBuffer());
      res.end(buf);
    } catch (e) {
      res.statusCode = 500;
      res.end(JSON.stringify({ ok: false, error: { code: 'SERVER_ERROR', message: String(e && e.message) } }));
    }
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => console.log('WIRE Desk listening on :' + PORT));
EOF
echo written