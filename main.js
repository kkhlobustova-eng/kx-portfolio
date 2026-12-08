// Pages are rendered from content/site.json and content/projects.json.
// data-edit / data-edit-tags / data-media / data-edit-url attributes mark what the local admin (admin/admin.js) can change.

const PAGE = document.body.dataset.page;
const app = document.getElementById('app');

const KX = {
  site: null,
  projects: [],
  editing: false,
  filter: 'all',
  onRender: [],
  // The admin swaps this to preview freshly uploaded files before they're published
  assetUrl: (path) => path,
};
window.KX = KX;

/* Helpers */

const esc = (value = '') =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const multiline = (value) => esc(value).replace(/\n/g, '<br>');
const tagsText = (tags = []) => tags.map((t) => `#${t}`).join('  ');
const isVideo = (src) => /\.(mp4|webm|mov)$/i.test(src || '');
const safeHref = (url) => (/^(https?:|mailto:)/i.test(url || '') || /^assets\//.test(url || '') ? url : '#');

// Content may only point to files of this site, https: or in-browser previews — never javascript: etc.
const isSafeUrl = (url) => (/^[a-z][a-z\d+.-]*:/i.test(url) ? /^(https|blob):/i.test(url) : !url.startsWith('//'));
const asset = (path) => {
  const url = path ? KX.assetUrl(path) : '';
  return esc(url && isSafeUrl(url) ? url : '');
};

function media(src, alt = '', { lazy = true } = {}) {
  if (!src) return '';
  if (isVideo(src)) {
    return `<video src="${asset(src)}" autoplay muted loop playsinline aria-hidden="true"></video>`;
  }
  return `<img src="${asset(src)}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ''}>`;
}

// A box that holds an image/video (or a grey placeholder when empty)
const slot = (src, path, cls, alt = '') =>
  `<div class="${cls}" data-media="${path}"${src ? '' : ' data-empty'}>${media(src, alt)}</div>`;

KX.getProject = () => {
  const slug = new URLSearchParams(location.search).get('slug');
  return KX.projects.find((p) => p.slug === slug);
};

// Resolves "site.home.tagline", "projects.2.title", "project.blocks.0.images.1"
KX.resolve = (path) => {
  const keys = path.split('.');
  const root = keys.shift();
  let target = root === 'site' ? KX.site : root === 'projects' ? KX.projects : KX.getProject();
  const last = keys.pop();
  for (const key of keys) target = target[key];
  return { target, key: last };
};
KX.get = (path) => {
  const { target, key } = KX.resolve(path);
  return target[key];
};
KX.set = (path, value) => {
  const { target, key } = KX.resolve(path);
  target[key] = value;
};

KX.nextProject = (project) => {
  const byNext = KX.projects.find((p) => p.slug === project.next && p !== project);
  if (byNext) return byNext;
  const i = KX.projects.indexOf(project);
  return KX.projects.length > 1 ? KX.projects[(i + 1) % KX.projects.length] : null;
};

/* Content blocks — the same set on every page: heading, text, full-width media, two media side by side */

function renderBlock(block, path) {
  switch (block.type) {
    case 'heading':
      return `<h2 class="block-heading" data-edit="${path}.text" data-placeholder="Заголовок…">${esc(block.text)}</h2>`;
    case 'text':
      return `<p class="block-text" data-edit="${path}.text" data-multiline data-placeholder="Текст…">${multiline(block.text)}</p>`;
    case 'pair':
      return `<div class="block-pair">
          ${slot(block.images[0], `${path}.images.0`, 'block-pair__item')}
          ${slot(block.images[1], `${path}.images.1`, 'block-pair__item')}
        </div>`;
    default:
      return slot(block.images[0], `${path}.images.0`, 'block-full');
  }
}

function renderBlocks(blocks = [], path, mod = '') {
  if (!blocks.length && !KX.editing) return '';
  const items = blocks.map((b, i) => `<div class="block" data-block="${i}">${renderBlock(b, `${path}.${i}`)}</div>`).join('');
  return `<div class="blocks${mod}" data-block-list="${path}">${items}</div>`;
}

/* Header + mobile menu (labels and logo come from content too) */

const NAV = [['works', 'works.html'], ['about', 'about.html'], ['contact', 'contact.html']];
const CURRENT = { works: 'works', project: 'works', about: 'about', contact: 'contact' }[PAGE];

function renderChrome() {
  const { header } = KX.site;
  const link = (cls) => ([key, href]) =>
    `<a class="${cls}" href="${href}"${CURRENT === key ? ' aria-current="page"' : ''} data-edit="site.header.nav.${key}">${esc(header.nav[key])}</a>`;

  document.querySelector('.nav').innerHTML = NAV.map(link('nav__link')).join('');
  document.querySelector('.menu__nav').innerHTML = NAV.map(link('')).join('');
  document.querySelector('.header__logo').innerHTML = `
    <span class="header__logo-inner" data-media="site.header.logoDesk,site.header.logoMob" data-media-label="Логотип (десктоп),Логотип (телефон)">
      <img class="logo-desk" src="${asset(header.logoDesk)}" alt="" width="397.606" height="77.9349">
      <img class="logo-mob" src="${asset(header.logoMob)}" alt="" width="167" height="34.3765">
    </span>`;
}

/* Pages */

function renderHome() {
  const { home } = KX.site;
  return `
    <section class="home">
      <div class="home__media" data-media="site.home.videoDesk,site.home.videoMob" data-media-label="Видео (десктоп),Видео (телефон)">
        <video class="home__video home__video--desk" autoplay muted loop playsinline preload="auto"
               poster="${asset(home.posterDesk)}" src="${asset(home.videoDesk)}" aria-hidden="true"></video>
        <video class="home__video home__video--mob" autoplay muted loop playsinline preload="none"
               poster="${asset(home.posterMob)}" src="${asset(home.videoMob)}" aria-hidden="true"></video>
      </div>
      <h1 class="home__title" data-edit="site.home.tagline">${esc(home.tagline)}</h1>
      ${renderBlocks(home.blocks, 'site.home.blocks', ' blocks--center')}
    </section>`;
}

function renderWorks() {
  const { works } = KX.site;
  const filters = [{ id: 'all', label: works.allLabel }, ...works.filters];

  const filterButtons = filters
    .map((f, i) => {
      const path = f.id === 'all' ? 'site.works.allLabel' : `site.works.filters.${i - 1}.label`;
      return `<button class="filters__btn" type="button" data-filter="${esc(f.id)}"
                      aria-pressed="${KX.filter === f.id}"><span data-edit="${path}">${esc(f.label)}</span></button>`;
    })
    .join('');

  const cards = KX.projects
    .map((p, i) => {
      const hidden = KX.filter !== 'all' && !p.categories.includes(KX.filter);
      return `
        <a class="card" href="project.html?slug=${encodeURIComponent(p.slug)}" data-index="${i}"${hidden ? ' hidden' : ''}>
          ${slot(p.cover, `projects.${i}.cover`, 'card__media', p.title)}
          <div class="card__meta">
            <h2 class="card__title" data-edit="projects.${i}.title">${esc(p.title)}</h2>
            <p class="card__tags" data-edit-tags="projects.${i}.tags">${esc(tagsText(p.tags) || '#')}</p>
          </div>
        </a>`;
    })
    .join('');

  return `
    <section class="works">
      <h1 class="visually-hidden">Works</h1>
      <div class="filters" role="group" aria-label="Filter works">${filterButtons}</div>
      <div class="grid">${cards}</div>
      ${renderBlocks(works.blocks, 'site.works.blocks')}
    </section>`;
}

function renderProject() {
  const p = KX.getProject();
  if (!p) {
    return `<p class="not-found">Проект не найден. <a href="works.html">Все работы</a></p>`;
  }
  document.title = `${p.title} — Kseniia Khlobustova`;

  const field = (label, key) =>
    p[key] || KX.editing
      ? `<p data-field="${key}"><b>${label}</b><span data-edit="project.${key}" data-placeholder="Текст…">${esc(p[key])}</span></p>`
      : '';

  const next = KX.nextProject(p);
  const nextSection = next
    ? `
      <section class="next">
        <h2 class="next__heading">
          <img src="${esc(KX.site.project.nextHeadingImage)}" alt="Next project" width="605.127" height="83.3643">
        </h2>
        <a class="next__card" href="project.html?slug=${encodeURIComponent(next.slug)}">
          <div class="next__media"${next.cover ? '' : ' data-empty'}>${media(next.cover, next.title)}</div>
          <div class="next__meta">
            <p class="next__title">${esc(next.title)}</p>
            <p class="next__tags">${esc(tagsText(next.tags))}</p>
          </div>
        </a>
      </section>`
    : '';

  return `
    <article class="project">
      <div class="case">
        <div class="case__intro">
          ${slot(p.hero, 'project.hero', 'case__img', p.title)}
          <div class="case__text">
            <h1 class="visually-hidden">${esc(p.title)}</h1>
            <div class="case__desc">
              ${field('About: ', 'about')}
              ${field('Constraint: ', 'constraint')}
              ${field('Solution: ', 'solution')}
            </div>
            ${p.caseTags.length || KX.editing ? `<p class="case__tags" data-edit-tags="project.caseTags">${esc(tagsText(p.caseTags))}</p>` : ''}
          </div>
        </div>
        ${renderBlocks(p.blocks, 'project.blocks', ' blocks--project')}
      </div>
      ${nextSection}
    </article>`;
}

function renderAbout() {
  const { about } = KX.site;
  return `
    <section class="about">
      <h1 class="about__story" data-media="site.about.storyImage">
        <img src="${asset(about.storyImage)}" alt="${esc(about.storyAlt)}" width="561.184" height="611.57">
      </h1>
      <p class="about__text" data-edit="site.about.text" data-multiline>${multiline(about.text)}</p>
      ${renderBlocks(about.blocks, 'site.about.blocks', ' blocks--center')}
    </section>`;
}

function renderContact() {
  const c = KX.site.contact;
  const resumeHref = c.resumeFile ? asset(c.resumeFile) : '#';
  return `
    <section class="contact">
      <h1 class="visually-hidden">Contact</h1>
      <div class="contact__main">
        <span class="contact__icon-wrap" data-media="site.contact.iconEmail" data-media-label="иконку">
          <img class="contact__icon" src="${asset(c.iconEmail)}" alt="" width="200.095" height="144.403">
        </span>
        <div class="contact__body">
          <p class="contact__heading" data-edit="site.contact.heading">${esc(c.heading)}</p>
          <a class="pill pill--lg" href="mailto:${esc(c.email)}" data-edit="site.contact.email">${esc(c.email)}</a>
        </div>
      </div>
      <div class="contact__links">
        <div class="contact__item contact__item--heart">
          <span class="contact__icon-wrap" data-media="site.contact.iconLinkedin" data-media-label="иконку">
            <img class="contact__icon" src="${asset(c.iconLinkedin)}" alt="" width="114.324" height="93.8407">
          </span>
          <div class="contact__body">
            <p class="contact__heading" data-edit="site.contact.linkedinHeading">${esc(c.linkedinHeading)}</p>
            <a class="pill" href="${esc(safeHref(c.linkedinUrl))}" target="_blank" rel="noopener"
               data-edit="site.contact.linkedinText" data-edit-url="site.contact.linkedinUrl">${esc(c.linkedinText)}</a>
          </div>
        </div>
        <div class="contact__item contact__item--download">
          <span class="contact__icon-wrap" data-media="site.contact.iconResume" data-media-label="иконку">
            <img class="contact__icon" src="${asset(c.iconResume)}" alt="" width="112" height="90.5936">
          </span>
          <div class="contact__body">
            <p class="contact__heading" data-edit="site.contact.resumeHeading">${esc(c.resumeHeading)}</p>
            <a class="pill" href="${resumeHref}" download data-edit="site.contact.resumeText"
               data-media="site.contact.resumeFile" data-media-label="PDF резюме">${esc(c.resumeText)}</a>
          </div>
        </div>
      </div>
      ${renderBlocks(c.blocks, 'site.contact.blocks', ' blocks--center blocks--contact')}
    </section>`;
}

const RENDERERS = {
  home: renderHome,
  works: renderWorks,
  project: renderProject,
  about: renderAbout,
  contact: renderContact,
};

KX.render = () => {
  renderChrome();
  app.innerHTML = RENDERERS[PAGE]();
  syncVideos();
  KX.onRender.forEach((fn) => fn());
};

/* Behaviour */

// Mobile menu
const menu = document.querySelector('.menu');
const burger = document.querySelector('.burger');

if (menu && burger) {
  const closeBtn = menu.querySelector('.menu__close');

  const setMenu = (open) => {
    menu.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', String(open));
    document.body.style.overflow = open ? 'hidden' : '';
    (open ? closeBtn : burger).focus();
  };

  burger.addEventListener('click', () => setMenu(true));
  closeBtn.addEventListener('click', () => setMenu(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('is-open')) setMenu(false);
  });
}

// Home video: play only the one that matches the current layout
function syncVideos() {
  app.querySelectorAll('.home__video').forEach((video) => {
    if (getComputedStyle(video).display === 'none') {
      video.pause();
      return;
    }
    if (video.preload === 'none') {
      video.preload = 'auto';
      video.load();
    }
    video.play().catch(() => {});
  });
}
window.addEventListener('resize', syncVideos);

// Works filter
app.addEventListener('click', (e) => {
  const button = e.target.closest('.filters__btn');
  if (!button || KX.editing) return;
  KX.filter = button.dataset.filter;
  app.querySelectorAll('.filters__btn').forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
  app.querySelectorAll('.grid .card').forEach((card) => {
    const project = KX.projects[card.dataset.index];
    card.hidden = KX.filter !== 'all' && !project.categories.includes(KX.filter);
  });
});

/* Boot */

async function loadJSON(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

// Admin: local `node server.js`, or the live site once opened with ?admin (remembered in this browser)
async function detectAdminMode() {
  if (['localhost', '127.0.0.1'].includes(location.hostname)) {
    try {
      const res = await fetch('/api/status', { cache: 'no-store' });
      if (res.ok) return 'local';
    } catch { /* plain static server */ }
  }
  try {
    if (new URLSearchParams(location.search).has('admin')) localStorage.setItem('kx-admin', '1');
    if (localStorage.getItem('kx-admin') === '1') return 'github';
  } catch { /* blocked storage */ }
  return null;
}

// Another site could load ours in an invisible frame and trick the admin into clicking (clickjacking)
function framedByOtherSite() {
  try {
    return window.top !== window.self && window.top.location.origin !== location.origin;
  } catch {
    return true;
  }
}

async function loadAdmin() {
  if (framedByOtherSite()) return;
  KX.adminMode = await detectAdminMode();
  if (!KX.adminMode) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = 'admin/admin.css';
  document.head.append(css);
  await import('./admin/admin.js');
}

(async () => {
  try {
    [KX.site, KX.projects] = await Promise.all([loadJSON('content/site.json'), loadJSON('content/projects.json')]);
  } catch (err) {
    app.innerHTML = '<p class="not-found">Не удалось загрузить контент. Откройте сайт через сервер (node server.js), а не как файл.</p>';
    console.error(err);
    return;
  }
  KX.render();
  loadAdmin();
})();
