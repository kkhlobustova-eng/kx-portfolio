// Local admin server: serves the site and lets the in-page admin save content and upload files.
// Run: node server.js   →   http://localhost:3000
// Not needed on hosting — the site itself is fully static.

const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';
const CONTENT_DIR = path.join(ROOT, 'content');
const BACKUP_DIR = path.join(CONTENT_DIR, '.backups');
const UPLOAD_DIR = path.join(ROOT, 'assets', 'uploads');
const CONTENT_FILES = ['site', 'projects'];
const BACKUPS_TO_KEEP = 30;
const MAX_JSON = 5 * 1024 * 1024;
const MAX_UPLOAD = 300 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
};
const UPLOAD_EXT = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.svg', '.mp4', '.webm', '.mov', '.pdf']);
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ALLOWED_ORIGINS = new Set([...ALLOWED_HOSTS].map((h) => `http://${h}`));

// The file's first bytes must match its extension, so e.g. an HTML page can't be uploaded as "photo.jpg"
const ascii = (buf, start, end) => buf.toString('latin1', start, end);
const ISO_BOX = /^(ftyp|moov|wide|mdat|free|skip)$/;
const SIGNATURES = {
  '.jpg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  '.png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  '.gif': (b) => ascii(b, 0, 4) === 'GIF8',
  '.webp': (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP',
  '.avif': (b) => ascii(b, 4, 8) === 'ftyp' && /^avi[fs]$/.test(ascii(b, 8, 12)),
  '.mp4': (b) => ascii(b, 4, 8) === 'ftyp',
  '.mov': (b) => ISO_BOX.test(ascii(b, 4, 8)),
  '.webm': (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  '.pdf': (b) => ascii(b, 0, 5) === '%PDF-',
  // SVG is cleaned in the browser before upload; refuse anything that can still run code
  '.svg': (b) => {
    const text = b.toString('utf8');
    return /<svg[\s>]/i.test(text) && !/<script|<foreignObject|<iframe|<embed|<object|\son\w+\s*=|javascript:/i.test(text);
  },
};
SIGNATURES['.jpeg'] = SIGNATURES['.jpg'];

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(Object.assign(new Error('Файл слишком большой'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };

function slugify(name) {
  return name
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => TRANSLIT[c])
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'file';
}

async function backup(name) {
  const file = path.join(CONTENT_DIR, `${name}.json`);
  if (!fs.existsSync(file)) return;
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await fsp.copyFile(file, path.join(BACKUP_DIR, `${name}-${stamp}.json`));

  const old = (await fsp.readdir(BACKUP_DIR)).filter((f) => f.startsWith(`${name}-`)).sort();
  await Promise.all(old.slice(0, -BACKUPS_TO_KEEP).map((f) => fsp.unlink(path.join(BACKUP_DIR, f))));
}

async function saveContent(req, res, name) {
  if (!CONTENT_FILES.includes(name)) return send(res, 404, { error: 'Unknown content file' });
  const raw = await readBody(req, MAX_JSON);
  let data;
  try {
    data = JSON.parse(raw.toString('utf8'));
  } catch {
    return send(res, 400, { error: 'Invalid JSON' });
  }
  if (name === 'projects' && !Array.isArray(data)) return send(res, 400, { error: 'projects must be an array' });
  if (name === 'site' && (typeof data !== 'object' || Array.isArray(data))) return send(res, 400, { error: 'site must be an object' });

  await backup(name);
  const file = path.join(CONTENT_DIR, `${name}.json`);
  const tmp = `${file}.tmp`;
  await fsp.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`);
  await fsp.rename(tmp, file);
  send(res, 200, { ok: true });
}

async function upload(req, res, url) {
  const original = url.searchParams.get('filename') || '';
  const ext = path.extname(original).toLowerCase();
  if (!UPLOAD_EXT.has(ext)) return send(res, 400, { error: `Формат ${ext || '?'} не поддерживается` });

  const body = await readBody(req, MAX_UPLOAD);
  if (!body.length) return send(res, 400, { error: 'Пустой файл' });
  if (!SIGNATURES[ext](body)) return send(res, 400, { error: `Содержимое файла не похоже на ${ext}` });

  await fsp.mkdir(UPLOAD_DIR, { recursive: true });
  const base = slugify(path.basename(original, ext));
  const fileName = `${base}-${Date.now().toString(36)}${ext}`;
  await fsp.writeFile(path.join(UPLOAD_DIR, fileName), body);
  send(res, 200, { path: `assets/uploads/${fileName}` });
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep) || rel.includes('/.') || path.basename(file) === 'server.js') {
    return send(res, 404, 'Not found', 'text/plain');
  }

  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    return send(res, 404, 'Not found', 'text/plain');
  }
  if (!stat.isFile()) return send(res, 404, 'Not found', 'text/plain');

  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
  // An SVG opened directly must never run scripts
  if (type === 'image/svg+xml') headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data:";

  // Range requests — Safari won't play video without them
  const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (range) {
    const start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }

  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  // Only answer to this computer's own address — blocks "DNS rebinding" from malicious sites
  if (!ALLOWED_HOSTS.has(req.headers.host)) return send(res, 403, 'Forbidden', 'text/plain');
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname === '/api/status') return send(res, 200, { admin: true });

    // Changes are accepted only from the admin's own pages, not from other sites open in the browser (CSRF)
    if (url.pathname.startsWith('/api/') && req.method !== 'GET') {
      const origin = req.headers.origin;
      if ((origin && !ALLOWED_ORIGINS.has(origin)) || req.headers['x-kx-admin'] !== '1') {
        return send(res, 403, { error: 'Forbidden' });
      }
    }

    const contentMatch = /^\/api\/content\/(\w+)$/.exec(url.pathname);
    if (contentMatch && req.method === 'PUT') return await saveContent(req, res, contentMatch[1]);
    if (url.pathname === '/api/upload' && req.method === 'POST') return await upload(req, res, url);
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
    await serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, err.status || 500, { error: err.message || 'Server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Сайт с админкой: http://localhost:${PORT}`);
  console.log('Остановить: Ctrl+C');
});
