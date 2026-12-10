// 零依赖静态发布服务器：托管 dist/，带 gzip、缓存头与 /healthz。
// 用于本地复现“从静态发布文件启动”（Docker/nginx 是同等的一键发布方式）。
// 用法：node scripts/serve-dist.mjs [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolveRoot();
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4173);

function resolveRoot() {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', 'dist');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const GZIP_TYPES = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt']);
const gzCache = new Map();

async function loadAsset(pathname) {
  let rel = decodeURIComponent(pathname.split('?')[0]);
  if (rel === '/' ) rel = '/index.html';
  const filePath = normalize(join(ROOT, rel));
  if (!filePath.startsWith(ROOT)) return null;
  let st;
  try {
    st = await stat(filePath);
  } catch {
    // SPA 回退
    const index = join(ROOT, 'index.html');
    if (existsSync(index)) return { filePath: index, isIndex: true };
    return null;
  }
  if (st.isDirectory()) return { filePath: join(filePath, 'index.html'), isIndex: true };
  return { filePath, isIndex: false };
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://localhost:${PORT}`);
    if (url.pathname === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('ok');
      return;
    }
    const asset = await loadAsset(url.pathname);
    if (!asset) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
      return;
    }
    const ext = extname(asset.filePath).toLowerCase();
    const raw = await readFile(asset.filePath);
    const acceptGzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    const headers = { 'Content-Type': MIME[ext] ?? 'application/octet-stream' };

    if (url.pathname.startsWith('/assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    } else if (url.pathname === '/sw.js' || url.pathname.endsWith('/index.html')) {
      headers['Cache-Control'] = 'no-cache';
    } else if (url.pathname.startsWith('/data/')) {
      headers['Cache-Control'] = 'no-cache';
    }

    if (acceptGzip && GZIP_TYPES.has(ext)) {
      let gz = gzCache.get(asset.filePath);
      if (!gz) {
        gz = gzipSync(raw, { level: 6 });
        gzCache.set(asset.filePath, gz);
      }
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
      res.writeHead(200, headers);
      res.end(gz);
    } else {
      res.writeHead(200, headers);
      res.end(raw);
    }
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(String(err));
  }
});

server.keepAliveTimeout = 60000;
server.headersTimeout = 65000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`[serve-dist] ${ROOT} -> http://localhost:${PORT}`);
});
