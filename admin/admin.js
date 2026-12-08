// In-page admin. Loaded by main.js:
//  - locally via `node server.js` (saves into the project folder)
//  - on the live site after opening any page with ?admin (saves to GitHub)

import { createBackend, prepareUpload } from './backends.js';

const KX = window.KX;
const PAGE = document.body.dataset.page;
const app = document.getElementById('app');

let dirty = false;

/* Helpers */

const el = (html) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};

const esc = (value = '') =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };

const slugify = (text) =>
  text
    .toLowerCase()
    .replace(/[а-яё]/g, (c) => TRANSLIT[c])
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-') || 'project';

const uniqueSlug = (base) => {
  let slug = base;
  let n = 2;
  while (KX.projects.some((p) => p.slug === slug)) slug = `${base}-${n++}`;
  return slug;
};

const parseTags = (text) => (text.match(/[^\s#,]+/g) || []).map((t) => t.toLowerCase());

const storage = {
  get(key) {
    try { return sessionStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { sessionStorage.setItem(key, value); } catch { /* private mode */ }
  },
};

/* Backend + login */

const backend = await createBackend(KX.adminMode);
const exitAdmin = () => {
  try { localStorage.removeItem('kx-admin'); } catch { /* blocked storage */ }
  const url = new URL(location.href);
  url.searchParams.delete('admin');
  location.href = url.toString();
};

if (backend.needsLogin()) {
  await new Promise((resolve) => {
    const login = el(`
      <aside class="kx-admin kx-admin--login" aria-label="Вход в админку">
        <div class="kx-admin__head"><strong>Вход в админку</strong></div>
        <form class="kx-admin__body">
          <label class="kx-admin__field">
            Ключ доступа GitHub
            <input type="password" name="token" autocomplete="off" required placeholder="github_pat_…">
          </label>
          <label class="kx-admin__switch">
            <input type="checkbox" name="remember"> Запомнить на этом устройстве
          </label>
          <button type="submit" class="kx-admin__primary">Войти</button>
          <button type="button" data-act="exit">Отмена</button>
          <p class="kx-admin__status" aria-live="polite">Без галочки ключ забудется, когда закроете вкладку. Не ставьте её на чужом компьютере.</p>
        </form>
      </aside>`);
    const form = login.querySelector('form');
    const loginStatus = login.querySelector('.kx-admin__status');
    login.querySelector('[data-act="exit"]').addEventListener('click', exitAdmin);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      loginStatus.textContent = 'Проверяю…';
      loginStatus.dataset.kind = '';
      try {
        await backend.login(form.token.value, form.remember.checked);
        login.remove();
        resolve();
      } catch (err) {
        loginStatus.textContent = err.message;
        loginStatus.dataset.kind = 'error';
      }
    });
    document.body.append(login);
  });
}

const fresh = await backend.load().catch((err) => {
  console.error(err);
  return null;
});
if (fresh) {
  KX.site = fresh.site;
  KX.projects = fresh.projects;
}
KX.assetUrl = backend.assetUrl;

/* Panel */

const panel = el(`
  <aside class="kx-admin" aria-label="Админка">
    <div class="kx-admin__head">
      <strong>Админка</strong>
      <button class="kx-admin__collapse" type="button" data-act="collapse" aria-label="Свернуть">–</button>
    </div>
    <div class="kx-admin__body">
      <label class="kx-admin__switch">
        <input type="checkbox" data-act="toggle"> Редактировать
      </label>
      <button type="button" data-act="create">+ Новый проект</button>
      <button type="button" class="kx-admin__primary" data-act="save" disabled>Сохранить</button>
      <p class="kx-admin__status" aria-live="polite">Изменений нет</p>
      ${backend.mode === 'github' ? '<button type="button" class="kx-admin__link" data-act="logout">Выйти из админки</button>' : ''}
    </div>
  </aside>`);
document.body.append(panel);

const toggleInput = panel.querySelector('[data-act="toggle"]');
const saveBtn = panel.querySelector('[data-act="save"]');
const statusEl = panel.querySelector('.kx-admin__status');

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.dataset.kind = kind;
}

function setDirty(value = true) {
  dirty = value;
  saveBtn.disabled = !value;
  if (value) setStatus('Есть несохранённые изменения', 'warn');
}

async function save() {
  if (document.activeElement && app.contains(document.activeElement)) document.activeElement.blur();
  saveBtn.disabled = true;
  setStatus('Сохраняю…');
  try {
    await backend.save(KX.site, KX.projects);
    setDirty(false);
    setStatus(backend.savedNote, 'ok');
    return true;
  } catch (err) {
    saveBtn.disabled = false;
    setStatus(`Ошибка сохранения: ${err.message}`, 'error');
    return false;
  }
}

async function upload(file) {
  setStatus(`Загружаю ${file.name}…`);
  const path = await backend.upload(await prepareUpload(file));
  setStatus('Файл загружен — не забудьте сохранить', 'warn');
  return path;
}

function pickFile(accept) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addEventListener('change', () => resolve(input.files[0] || null));
    input.click();
  });
}

async function leave(url) {
  if (dirty) {
    const ok = confirm('Есть несохранённые изменения. Сохранить и перейти?');
    if (!ok || !(await save())) return;
  }
  location.href = url;
}

function setEditing(value) {
  KX.editing = value;
  toggleInput.checked = value;
  document.body.classList.toggle('kx-editing', value);
  storage.set('kx-editing', value ? '1' : '');
  KX.render();
}

panel.addEventListener('click', (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'save') save();
  if (act === 'create') createProject();
  if (act === 'collapse') panel.classList.toggle('is-collapsed');
  if (act === 'logout' && (!dirty || confirm('Есть несохранённые изменения. Всё равно выйти?'))) {
    dirty = false;
    backend.logout();
    exitAdmin();
  }
});
toggleInput.addEventListener('change', () => setEditing(toggleInput.checked));

window.addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    if (dirty) save();
  }
});

// Everything the admin can edit: page content, header and mobile menu
const SCOPES = [app, document.querySelector('.header'), document.querySelector('.menu')].filter(Boolean);
const $$ = (selector) => SCOPES.flatMap((scope) => [...scope.querySelectorAll(selector)]);

// Links don't navigate while editing (the admin's own buttons still work)
SCOPES.forEach((scope) => scope.addEventListener('click', (e) => {
  if (KX.editing && e.target.closest('a') && !e.target.closest('input, label')) e.preventDefault();
}, true));

/* Projects */

function newProject(title) {
  return {
    slug: uniqueSlug(slugify(title)),
    title,
    tags: [],
    categories: [],
    cover: '',
    hero: '',
    about: '',
    constraint: '',
    solution: '',
    caseTags: [],
    blocks: [{ type: 'full', images: [''] }],
    next: '',
  };
}

async function createProject() {
  const title = prompt('Название нового проекта', 'New project');
  if (!title || !title.trim()) return;
  const project = newProject(title.trim());
  KX.projects.unshift(project);
  if (!(await save())) {
    KX.projects.shift();
    return;
  }
  if (!KX.editing) storage.set('kx-editing', '1');
  location.href = `project.html?slug=${encodeURIComponent(project.slug)}`;
}

function removeProject(project) {
  if (!confirm(`Удалить проект «${project.title}»? Это можно отменить только до сохранения.`)) return false;
  KX.projects.splice(KX.projects.indexOf(project), 1);
  KX.projects.forEach((p) => {
    if (p.next === project.slug) p.next = '';
  });
  setDirty();
  return true;
}

function move(list, index, delta) {
  const to = index + delta;
  if (to < 0 || to >= list.length) return false;
  [list[index], list[to]] = [list[to], list[index]];
  return true;
}

/* Generic editors */

function makeEditable(node, onCommit) {
  node.contentEditable = 'plaintext-only';
  if (node.contentEditable !== 'plaintext-only') node.contentEditable = 'true';
  node.spellcheck = false;
  if (!node.dataset.placeholder) node.dataset.placeholder = 'Текст…';

  node.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !node.hasAttribute('data-multiline')) {
      e.preventDefault();
      node.blur();
    }
  });
  onCommit(node);
}

function decorateText() {
  $$('[data-edit]').forEach((node) => {
    makeEditable(node, () => {
      const multi = node.hasAttribute('data-multiline');
      node.addEventListener('input', () => {
        const text = multi ? node.innerText.replace(/\n{3,}/g, '\n\n') : node.innerText.replace(/\s*\n\s*/g, ' ');
        KX.set(node.dataset.edit, multi ? text : text.trim());
        setDirty();
      });
    });
  });

  $$('[data-edit-tags]').forEach((node) => {
    node.dataset.placeholder = '#тег  #ещё_тег';
    makeEditable(node, () => {
      node.addEventListener('blur', () => {
        const path = node.dataset.editTags;
        const tags = parseTags(node.innerText);
        if (tags.join() !== KX.get(path).join()) {
          KX.set(path, tags);
          setDirty();
        }
        KX.render();
      });
    });
  });

  $$('[data-edit-url]').forEach((node) => {
    const path = node.dataset.editUrl;
    const btn = el(`<button type="button" class="kx-btn kx-btn--small kx-tools">Ссылка${KX.get(path) ? '' : ' (не задана)'}</button>`);
    btn.addEventListener('click', () => {
      const value = prompt('Адрес ссылки (https://…)', KX.get(path) || 'https://');
      if (value === null) return;
      KX.set(path, value.trim() === 'https://' ? '' : value.trim());
      setDirty();
      KX.render();
    });
    node.after(btn);
  });
}

const POSTERS = { 'site.home.videoDesk': 'site.home.posterDesk', 'site.home.videoMob': 'site.home.posterMob' };

function acceptFor(path) {
  if (/video/i.test(path)) return 'video/mp4,video/webm,video/quicktime';
  if (/resume/i.test(path)) return 'application/pdf';
  return 'image/*,video/mp4,video/webm';
}

function decorateMedia() {
  $$('[data-media]').forEach((node) => {
    const paths = node.dataset.media.split(',');
    const labels = (node.dataset.mediaLabel || '').split(',');
    const tools = el('<div class="kx-tools kx-media-tools"></div>');

    paths.forEach((path, i) => {
      const label = labels[i] || '';
      const has = Boolean(KX.get(path));
      const replace = el(`<button type="button" class="kx-btn">${has ? 'Заменить' : 'Загрузить'} ${label}</button>`);
      replace.addEventListener('click', async (e) => {
        e.preventDefault();
        const file = await pickFile(acceptFor(path));
        if (!file) return;
        try {
          KX.set(path, await upload(file));
          if (POSTERS[path]) KX.set(POSTERS[path], '');
          setDirty();
          KX.render();
        } catch (err) {
          setStatus(`Ошибка загрузки: ${err.message}`, 'error');
        }
      });
      tools.append(replace);

      if (has) {
        const clear = el(`<button type="button" class="kx-btn kx-btn--ghost" aria-label="Убрать ${label}">✕</button>`);
        clear.addEventListener('click', (e) => {
          e.preventDefault();
          KX.set(path, '');
          if (POSTERS[path]) KX.set(POSTERS[path], '');
          setDirty();
          KX.render();
        });
        tools.append(clear);
      }
    });
    // Inline elements (pill links) get their buttons next to them, not inside
    if (node.matches('a')) {
      tools.classList.add('kx-media-tools--inline');
      node.after(tools);
    } else {
      node.append(tools);
    }
  });
}

/* Works page */

function decorateWorks() {
  const filtersEl = app.querySelector('.filters');
  const { filters } = KX.site.works;

  filtersEl.querySelectorAll('.filters__btn').forEach((btn, i) => {
    if (i === 0) return;
    const remove = el(`<button type="button" class="kx-btn kx-btn--ghost kx-tools" aria-label="Удалить категорию">✕</button>`);
    remove.addEventListener('click', (e) => {
      e.stopPropagation();
      const filter = filters[i - 1];
      if (!confirm(`Удалить категорию «${filter.label}»?`)) return;
      filters.splice(i - 1, 1);
      KX.projects.forEach((p) => {
        p.categories = p.categories.filter((c) => c !== filter.id);
      });
      setDirty();
      KX.render();
    });
    btn.after(remove);
  });

  const addFilter = el('<button type="button" class="kx-btn kx-tools">+ Категория</button>');
  addFilter.addEventListener('click', () => {
    const label = prompt('Название категории');
    if (!label || !label.trim()) return;
    let id = slugify(label);
    while (id === 'all' || filters.some((f) => f.id === id)) id += '-2';
    filters.push({ id, label: label.trim() });
    setDirty();
    KX.render();
  });
  filtersEl.append(addFilter);

  app.querySelectorAll('.grid .card').forEach((card) => {
    const index = Number(card.dataset.index);
    const project = KX.projects[index];

    const categories = filters
      .map((f) => `<label><input type="checkbox" value="${esc(f.id)}"${project.categories.includes(f.id) ? ' checked' : ''}> ${esc(f.label)}</label>`)
      .join('');

    const tools = el(`
      <div class="kx-tools kx-card-tools">
        <div class="kx-row">
          <button type="button" class="kx-btn" data-do="left" aria-label="Переместить раньше">←</button>
          <button type="button" class="kx-btn" data-do="right" aria-label="Переместить позже">→</button>
          <button type="button" class="kx-btn" data-do="open">Открыть</button>
          <button type="button" class="kx-btn kx-btn--danger" data-do="delete">Удалить</button>
        </div>
        <div class="kx-row kx-categories">${categories || '<span>Нет категорий</span>'}</div>
      </div>`);

    tools.addEventListener('click', (e) => {
      const action = e.target.closest('[data-do]')?.dataset.do;
      if (!action) return;
      if (action === 'left' && move(KX.projects, index, -1)) setDirty();
      if (action === 'right' && move(KX.projects, index, 1)) setDirty();
      if (action === 'open') return leave(`project.html?slug=${encodeURIComponent(project.slug)}`);
      if (action === 'delete') removeProject(project);
      KX.render();
    });
    tools.addEventListener('change', (e) => {
      const box = e.target.closest('input[type="checkbox"]');
      if (!box) return;
      project.categories = box.checked
        ? [...project.categories, box.value]
        : project.categories.filter((c) => c !== box.value);
      setDirty();
    });
    card.append(tools);
  });

  const createCard = el(`
    <button type="button" class="kx-create-card kx-tools">
      <span>+</span>
      Создать проект
    </button>`);
  createCard.addEventListener('click', createProject);
  app.querySelector('.grid').append(createCard);
}

/* Project page */

function decorateProject() {
  const project = KX.getProject();
  if (!project) return;

  const options = KX.projects
    .filter((p) => p !== project)
    .map((p) => `<option value="${esc(p.slug)}"${p.slug === project.next ? ' selected' : ''}>${esc(p.title)}</option>`)
    .join('');

  const bar = el(`
    <div class="kx-bar kx-tools">
      <label>Название <input type="text" data-bar="title"></label>
      <label>Следующий проект
        <select data-bar="next"><option value="">Автоматически (следующий в списке)</option>${options}</select>
      </label>
      <span class="kx-bar__cover" data-media="project.cover" data-media-label="обложку">Обложка в списке работ:</span>
      <button type="button" class="kx-btn kx-btn--danger" data-bar="delete">Удалить проект</button>
    </div>`);
  const titleInput = bar.querySelector('[data-bar="title"]');
  titleInput.value = project.title;
  titleInput.addEventListener('input', () => {
    project.title = titleInput.value;
    setDirty();
  });
  bar.querySelector('[data-bar="next"]').addEventListener('change', (e) => {
    project.next = e.target.value;
    setDirty();
    KX.render();
  });
  bar.querySelector('[data-bar="delete"]').addEventListener('click', async () => {
    if (!removeProject(project)) return;
    if (await save()) location.href = 'works.html';
  });
  app.prepend(bar);
}

/* Content blocks — on every page */

const BLOCK_TYPES = [
  ['heading', '+ Заголовок'],
  ['text', '+ Текст'],
  ['full', '+ Картинка / видео на всю ширину'],
  ['pair', '+ Две картинки рядом'],
];

function newBlock(type) {
  if (type === 'heading' || type === 'text') return { type, text: '' };
  return { type, images: type === 'pair' ? ['', ''] : [''] };
}

function decorateBlocks() {
  app.querySelectorAll('[data-block-list]').forEach((listEl) => {
    const path = listEl.dataset.blockList;
    const list = () => {
      let blocks = KX.get(path);
      if (!Array.isArray(blocks)) {
        blocks = [];
        KX.set(path, blocks);
      }
      return blocks;
    };

    listEl.querySelectorAll(':scope > [data-block]').forEach((blockEl) => {
      const index = Number(blockEl.dataset.block);
      const tools = el(`
        <div class="kx-tools kx-block-tools">
          <button type="button" class="kx-btn" data-do="up" aria-label="Выше">↑</button>
          <button type="button" class="kx-btn" data-do="down" aria-label="Ниже">↓</button>
          <button type="button" class="kx-btn kx-btn--danger" data-do="delete">Удалить блок</button>
        </div>`);
      tools.addEventListener('click', (e) => {
        const action = e.target.closest('[data-do]')?.dataset.do;
        if (action === 'up' && move(list(), index, -1)) setDirty();
        if (action === 'down' && move(list(), index, 1)) setDirty();
        if (action === 'delete' && confirm('Удалить этот блок?')) {
          list().splice(index, 1);
          setDirty();
        }
        KX.render();
      });
      blockEl.append(tools);
    });

    const add = el(`
      <div class="kx-tools kx-add-block">
        ${BLOCK_TYPES.map(([type, label]) => `<button type="button" class="kx-btn" data-type="${type}">${label}</button>`).join('')}
      </div>`);
    add.addEventListener('click', (e) => {
      const type = e.target.closest('[data-type]')?.dataset.type;
      if (!type) return;
      list().push(newBlock(type));
      setDirty();
      KX.render();
      // put the cursor straight into a new text block
      const blocks = app.querySelectorAll(`[data-block-list="${path}"] > [data-block]`);
      blocks[blocks.length - 1]?.querySelector('[data-edit]')?.focus();
    });
    listEl.append(add);
  });
}

/* Wiring */

function decorate() {
  document.body.classList.toggle('kx-editing', KX.editing);
  if (!KX.editing) return;
  $$('a').forEach((a) => { a.draggable = false; });
  if (PAGE === 'works') decorateWorks();
  if (PAGE === 'project') decorateProject();
  decorateBlocks();
  decorateText();
  decorateMedia();
}

KX.onRender.push(decorate);
setEditing(storage.get('kx-editing') === '1');
