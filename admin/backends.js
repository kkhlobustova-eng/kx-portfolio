// Where the admin saves content and uploads files.
//  - local:  `node server.js` on this computer writes straight into the project folder
//  - github: on the live site, commits to the GitHub repo; the hosting redeploys automatically

const UPLOAD_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.svg', '.mp4', '.webm', '.mov', '.pdf'];
const MAX_UPLOAD_MB = 90;
const TOKEN_KEY = 'kx-gh-token';

const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };

function fileSlug(name) {
  return name
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => TRANSLIT[c])
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'file';
}

// The GitHub key lives in sessionStorage (gone when the tab closes) unless the admin ticks "remember"
const tokenStore = {
  get() {
    try { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY); } catch { return null; }
  },
  set(value, remember) {
    try {
      (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, value);
      (remember ? sessionStorage : localStorage).removeItem(TOKEN_KEY);
    } catch { /* blocked storage */ }
  },
  clear() {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } catch { /* blocked storage */ }
  },
};

/* Upload checks (run before any upload, in both modes) */

const ISO_BOX = /^(ftyp|moov|wide|mdat|free|skip)$/;
const SIGNATURES = {
  '.jpg': (b, a) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  '.png': (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v),
  '.gif': (b, a) => a(0, 4) === 'GIF8',
  '.webp': (b, a) => a(0, 4) === 'RIFF' && a(8, 12) === 'WEBP',
  '.avif': (b, a) => a(4, 8) === 'ftyp' && /^avi[fs]$/.test(a(8, 12)),
  '.mp4': (b, a) => a(4, 8) === 'ftyp',
  '.mov': (b, a) => ISO_BOX.test(a(4, 8)),
  '.webm': (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  '.pdf': (b, a) => a(0, 5) === '%PDF-',
};
SIGNATURES['.jpeg'] = SIGNATURES['.jpg'];

const SVG_ELEMENTS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'textpath',
  'defs', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'symbol', 'use',
  'title', 'desc', 'filter', 'style', 'metadata',
]);

// Keeps only drawing elements: no scripts, event handlers, external links or embedded HTML
async function sanitizeSvg(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('Файл не похож на SVG');
  }

  const cleanAttributes = (el) => {
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      const isLink = name === 'href' || name.endsWith(':href');
      if (name.startsWith('on') || /javascript:|data:text\/html/i.test(value) || (isLink && !value.startsWith('#'))) {
        el.removeAttribute(attr.name);
      }
    }
  };
  const walk = (el) => {
    for (const child of [...el.children]) {
      const name = child.localName.toLowerCase();
      const unsafeStyle = name === 'style' && /@import|javascript:|expression\(/i.test(child.textContent);
      if ((!SVG_ELEMENTS.has(name) && !name.startsWith('fe')) || unsafeStyle) {
        child.remove();
        continue;
      }
      cleanAttributes(child);
      walk(child);
    }
  };
  cleanAttributes(root);
  walk(root);

  const out = new XMLSerializer().serializeToString(doc);
  return new File([out], file.name, { type: 'image/svg+xml' });
}

export async function prepareUpload(file) {
  const dot = file.name.lastIndexOf('.');
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : '';
  if (!UPLOAD_EXT.includes(ext)) throw new Error(`Формат ${ext || '?'} не поддерживается`);
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) throw new Error(`Файл больше ${MAX_UPLOAD_MB} МБ`);
  if (ext === '.svg') return sanitizeSvg(file);

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const text = (start, end) => String.fromCharCode(...head.subarray(start, end));
  if (!SIGNATURES[ext](head, text)) throw new Error(`Содержимое файла не похоже на ${ext}`);
  return file;
}

/* Local server */

function localBackend() {
  return {
    mode: 'local',
    savedNote: 'Сохранено ✓',
    needsLogin: () => false,
    load: async () => null,
    assetUrl: (path) => path,

    async save(site, projects) {
      for (const [name, data] of [['site', site], ['projects', projects]]) {
        const res = await fetch(`/api/content/${name}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', 'X-KX-Admin': '1' },
          body: JSON.stringify(data),
        });
        if (!res.ok) throw new Error((await res.json()).error || res.status);
      }
    },

    async upload(file) {
      const res = await fetch(`/api/upload?filename=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'X-KX-Admin': '1' },
        body: file,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || res.status);
      return data.path;
    },
  };
}

/* GitHub */

async function toBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function githubBackend() {
  const config = await (await fetch('admin/config.json', { cache: 'no-store' })).json();
  const { owner, repo, branch } = config;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let token = tokenStore.get();

  // Uploaded files wait here until the next save, so one save = one commit = one redeploy
  const pending = new Map(); // path → blob sha
  const previews = new Map(); // path → object URL for showing the file before it's deployed

  async function gh(path, { method = 'GET', body, raw = false } = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      let message = `GitHub ответил ${res.status}`;
      try { message += `: ${(await res.json()).message}`; } catch { /* not JSON */ }
      const err = new Error(message);
      err.status = res.status;
      throw err;
    }
    return raw ? res.text() : res.json();
  }

  return {
    mode: 'github',
    savedNote: 'Сохранено ✓ Сайт обновится через 1–2 минуты',
    repoUrl: `https://github.com/${owner}/${repo}`,
    needsLogin: () => !token,

    async login(newToken, remember = false) {
      token = newToken.trim();
      try {
        const info = await gh(repoPath);
        if (!info.permissions?.push) throw new Error('У этого ключа нет права записи в репозиторий');
      } catch (err) {
        token = null;
        throw err.status === 401 ? new Error('Ключ не подошёл — проверьте, что он скопирован целиком') : err;
      }
      tokenStore.set(token, remember);
    },

    logout() {
      token = null;
      tokenStore.clear();
    },

    // Always edit the latest committed content, even if the hosting hasn't redeployed yet
    async load() {
      const [site, projects] = await Promise.all(
        ['site', 'projects'].map((name) =>
          gh(`${repoPath}/contents/content/${name}.json?ref=${encodeURIComponent(branch)}`, { raw: true })),
      );
      return { site: JSON.parse(site), projects: JSON.parse(projects) };
    },

    assetUrl(path) {
      if (previews.has(path)) return previews.get(path);
      if (path && path.startsWith('assets/uploads/')) {
        return `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${path}`;
      }
      return path;
    },

    async upload(file) {
      const dot = file.name.lastIndexOf('.');
      const ext = file.name.slice(dot).toLowerCase();
      const { sha } = await gh(`${repoPath}/git/blobs`, {
        method: 'POST',
        body: { content: await toBase64(file), encoding: 'base64' },
      });
      const path = `assets/uploads/${fileSlug(file.name.slice(0, dot))}-${Date.now().toString(36)}${ext}`;
      pending.set(path, sha);
      previews.set(path, URL.createObjectURL(file));
      return path;
    },

    async save(site, projects) {
      const siteJson = `${JSON.stringify(site, null, 2)}\n`;
      const projectsJson = `${JSON.stringify(projects, null, 2)}\n`;
      const used = siteJson + projectsJson;

      const ref = await gh(`${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`);
      const parent = await gh(`${repoPath}/git/commits/${ref.object.sha}`);

      const files = [
        { path: 'content/site.json', mode: '100644', type: 'blob', content: siteJson },
        { path: 'content/projects.json', mode: '100644', type: 'blob', content: projectsJson },
        // Only commit uploads that are still used somewhere
        ...[...pending].filter(([path]) => used.includes(path)).map(([path, sha]) => ({ path, mode: '100644', type: 'blob', sha })),
      ];

      const tree = await gh(`${repoPath}/git/trees`, { method: 'POST', body: { base_tree: parent.tree.sha, tree: files } });
      const commit = await gh(`${repoPath}/git/commits`, {
        method: 'POST',
        body: { message: 'Обновление контента через админку', tree: tree.sha, parents: [ref.object.sha] },
      });
      await gh(`${repoPath}/git/refs/heads/${encodeURIComponent(branch)}`, { method: 'PATCH', body: { sha: commit.sha } });
      pending.clear();
    },
  };
}

export async function createBackend(mode) {
  return mode === 'local' ? localBackend() : githubBackend();
}
