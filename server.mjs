import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path, { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { handleApi } from './lib/app.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '127.0.0.1';
const BUILD_DIR = path.join(ROOT, 'dist');
const lanAddress = Object.values(os.networkInterfaces()).flat().find(x => x && x.family === 'IPv4' && !x.internal)?.address || '127.0.0.1';
const missing = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'].filter(k => !process.env[k]);
if (missing.length) { console.error(`Missing Supabase settings: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`); process.exit(1); }
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const server = http.createServer(async (req, res) => {
  const route = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
  if (route.startsWith('/api/')) return handleApi(req, res);
  try {
    if (req.method === 'GET') {
      const built = existsSync(path.join(BUILD_DIR, 'index.html'));
      const isAppRoute = route === '/' || route === '/index.html' || /^\/e\/[a-zA-Z0-9_-]+$/.test(route);
      let filePath = isAppRoute ? path.join(built ? BUILD_DIR : ROOT, 'index.html') : null;
      if (!filePath && built) {
        const candidate = path.resolve(BUILD_DIR, decodeURIComponent(route.slice(1)));
        if (candidate.startsWith(`${BUILD_DIR}${path.sep}`) && existsSync(candidate)) filePath = candidate;
      }
      if (filePath) {
        const body = await readFile(filePath);
        const type = contentTypes[extname(filePath)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': type.startsWith('text/html') || /\/(sw\.js|manifest\.webmanifest)$/.test(filePath) ? 'no-cache' : 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' }); res.end(body); return;
      }
    }
    res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Not found.' }));
  } catch (error) { console.error(error); if (!res.headersSent) { res.writeHead(500); } res.end(); }
});

server.listen(PORT, HOST, () => console.log(`Mehfil is running at http://127.0.0.1:${PORT}${HOST === '0.0.0.0' && lanAddress !== '127.0.0.1' ? ` (local network: http://${lanAddress}:${PORT})` : ''}`));
