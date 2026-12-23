/* XSatsu Студия · главная: создать проект из шаблона или PDF, открыть файл, список проектов. */
(function (global) {
  'use strict';
  const XS = global.XS, UI = XS.UI, $ = UI.$;
  let projects = [];

  function presetCard({id, kind, title, hint, special, isNew, make}, onclick) {
    const b = document.createElement('button');
    b.className = 'preset' + (special ? ' special' : '') + (make ? ' has-thumb' : ''); b.type = 'button';
    b.innerHTML = (make ? '<span class="pthumb">' + XS.Icons.icon('file', 26) + '</span>' : '') +
      `<span class="kind">${XS.esc(XS.Model.KINDS[kind]?.label || kind)}${isNew ? ' <em class="new">новое</em>' : ''}</span><b>${XS.esc(title)}</b><span class="muted small">${XS.esc(hint)}</span>`;
    b.onclick = UI.safe(onclick);
    if (make) thumbs.queue(b.querySelector('.pthumb'), id, make);
    return b;
  }

  /* Превью шаблонов — готовые картинки presets/thumbs/<id>.webp (tools/build-preset-thumbs.cjs): на главной не нужны
   * ни библиотека шрифтов, ни сами шрифты и фоны. Картинки нет (новый шаблон) — рисуем сами, по очереди. */
  const thumbs = (() => {
    let chain = Promise.resolve();
    const show = (el, url, onerror) => {
      const img = new Image(); img.alt = ''; img.loading = 'lazy'; img.onerror = onerror || null; img.src = url;
      el.replaceChildren(img);
    };
    async function draw(el, id, make) {
      try { show(el, await UI.presetThumb(make, 150, 'image/jpeg')); }
      catch (e) { console.warn('Превью шаблона', id, e); }
    }
    return {queue: (el, id, make) => show(el, 'presets/thumbs/' + id + '.webp', () => { chain = chain.then(() => draw(el, id, make)); })};
  })();
  UI.presetThumb = async (make, px, mime) => {
    const doc = await make();
    await XS.Fonts.ensureForDoc(doc);
    const scene = XS.Scene.build(doc, 0, doc.data.rows[0] || null, 0);
    return (await XS.CanvasRender.toCanvas(scene, 25.4 * px / Math.max(doc.page.width, doc.page.height))).toDataURL(mime, 0.82);
  };
  function renderPresets() {
    const grid = $('presetGrid');
    grid.replaceChildren(
      presetCard({kind: 'custom', title: 'Из PDF-шаблона', hint: 'Загрузите готовый макет (PDF) — размер и оборот возьмутся из файла', special: true}, () => {
        const i = document.createElement('input'); i.type = 'file'; i.accept = '.pdf,application/pdf';
        i.onchange = UI.safe(async () => { if (i.files[0]) await UI.create(await UI.busy('Открываем PDF…', () => XS.Presets.fromPdf(i.files[0]))); });
        i.click();
      }),
      ...XS.Presets.LIST.map(p => presetCard(p, async () => UI.create(await UI.busy('Создаём «' + p.title + '»…', p.make)))),
      presetCard({kind: 'custom', title: 'Пустой макет', hint: 'А4, без фона — всё с нуля', special: true}, async () => {
        const doc = XS.Model.blankDoc('custom', 'Новый проект', {width: 210, height: 297});
        await UI.create(doc);
      })
    );
    siteTemplates(grid).catch(e => console.warn('Шаблоны сайта', e));
  }

  /* Шаблоны сайта (публикует администратор в админке): идут сразу после «Из PDF-шаблона», с меткой «сайт». */
  let siteList = null, siteAt = 0;
  async function siteTemplates(grid) {
    if (!XS.Api?.available) return;
    if (!siteList || Date.now() - siteAt > 60000) { siteList = (await XS.Api.call('GET', 'v1/templates')).templates; siteAt = Date.now(); }
    if (!grid.isConnected || !siteList.length) return;
    const cards = siteList.map(t => {
      const b = presetCard({kind: t.kind, title: t.title, hint: t.description || Math.round(t.page.width) + '×' + Math.round(t.page.height) + ' мм'}, async () => UI.create(await UI.busy('Создаём «' + t.title + '»…', () => fromSite(t))));
      b.classList.add('has-thumb', 'site-tpl');
      b.insertAdjacentHTML('afterbegin', '<span class="pthumb">' + (t.thumb ? '<img alt="" src="' + XS.esc(t.thumb) + '">' : XS.Icons.icon('file', 26)) + '</span>');
      b.querySelector('.kind').insertAdjacentHTML('beforeend', ' <em class="site">шаблон сайта</em>');
      return b;
    });
    grid.querySelectorAll('.site-tpl').forEach(x => x.remove());
    grid.children[0].after(...cards);
  }
  async function fromSite(t) {
    const r = await XS.Api.call('GET', 'v1/templates/' + t.id);
    const raw = {...r.doc, id: XS.uid('doc'), title: t.title};
    const doc = XS.Model.normalizeDoc(await XS.Store.hydrate(raw));
    const missing = [...Object.values(doc.assets || {}), ...(doc.fonts || [])].filter(x => !x.data && x.sha256);
    if (missing.length) UI.toast('Часть файлов шаблона не загрузилась — попробуйте ещё раз.', true);
    return doc;
  }
  UI.siteTemplatesReset = () => { siteList = null; };

  /* Списки: «На сервере» (mine), «Доступные мне» (shared), «В этом браузере» (local), «Корзина» (trash). */
  let scope = 'local';
  const SCOPES = [['mine', 'Мои проекты', 'cloud'], ['shared', 'Доступные мне', 'users'], ['local', 'В этом браузере', 'file'], ['trash', 'Корзина', 'trash']];
  function renderScopes() {
    const box = $('projectScopes'), user = XS.Api?.user();
    box.hidden = !user;
    if (!user) { scope = 'local'; return; }
    box.replaceChildren(...SCOPES.map(([id, label, icon]) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'scope' + (id === scope ? ' active' : '');
      b.innerHTML = XS.Icons.icon(icon, 15) + label; b.onclick = UI.safe(async () => { scope = id; showAll = false; await render(); });
      return b;
    }));
  }
  /* 4.9: у кого есть проекты, видит сначала их, а баннер и шаблоны — ниже. Порядок решаем по прошлому разу
   * (чтобы страница не прыгала) и правим, когда пришёл список. Пустой раздел, открытый вручную, порядок не меняет. */
  const FIRST = 'xs-projects-first', whose = () => FIRST + ':' + (XS.Api?.user()?.login || '');
  let showAll = false;
  const remembered = () => { try { return localStorage.getItem(whose()) === '1'; } catch (e) { return false; } };
  function projectsFirst(on) {
    const home = $('home'), mine = $('homeProjects'), create = $('homeCreate');
    if (home.classList.contains('projects-first') !== on) { home.classList.toggle('projects-first', on); if (on) create.before(mine); else create.after(mine); }
    $('goCreate').hidden = !on;
  }
  async function render() {
    renderPresets();
    projectsFirst(remembered());
    const user = XS.Api?.user();
    if (user && !render.started) { render.started = true; scope = 'mine'; }
    if (!user) scope = 'local';
    renderScopes();
    if (scope !== 'local') UI.Motion?.skeleton($('projectGrid'), Math.min(6, Math.max(2, projects.length || 4)));
    let loaded = true;
    try { projects = scope === 'local' ? await XS.Store.local.list() : await XS.Store.remote.list(scope); }
    catch (e) { UI.toast(e.message, true); projects = []; loaded = false; } // сбой связи — не повод считать, что проектов нет
    if (loaded && scope !== 'trash' && (projects.length || scope === (user ? 'mine' : 'local'))) {
      projectsFirst(projects.length > 0);
      try { localStorage.setItem(whose(), projects.length ? '1' : ''); } catch (e) { /* приватный режим */ }
    }
    renderProjects();
    UI.Motion?.revealCards($('projectGrid'));
  }
  const ACTS = {
    mine: [['open', 'Открыть'], ['copy', 'copy', 'Копия'], ['file', 'download', 'Скачать файл проекта'], ['share', 'share', 'Доступ'], ['del', 'trash', 'В корзину']],
    shared: [['open', 'Открыть'], ['copy', 'copy', 'Копия себе'], ['file', 'download', 'Скачать файл проекта'], ['del', 'close', 'Убрать из списка']],
    local: [['open', 'Открыть'], ['copy', 'copy', 'Копия'], ['file', 'download', 'Скачать файл проекта'], ['upload', 'cloud', 'Перенести в аккаунт'], ['del', 'trash', 'Удалить']],
    trash: [['restore', 'Восстановить'], ['purge', 'trash', 'Удалить навсегда']]
  };
  function renderProjects() {
    const q = XS.key($('projectSearch').value), grid = $('projectGrid');
    const list = projects.filter(p => !q || XS.key(p.title).includes(q) || XS.key(p.owner?.name || '').includes(q));
    const user = XS.Api?.user();
    $('projectCount').textContent = projects.length ? '· ' + projects.length : '';
    $('migrateAll').hidden = !(user && scope === 'local' && projects.length);
    $('storageHint').textContent = scope === 'local'
      ? (user ? 'Эти проекты лежат только в этом браузере. Перенесите их в аккаунт — тогда они откроются на любом компьютере, появятся версии и совместная работа.' : 'Проекты хранятся в этом браузере. Для переноса на другой компьютер — «Проект → Сохранить файл проекта» или войдите в аккаунт.')
      : scope === 'trash' ? 'Проекты из корзины удаляются навсегда через ' + (XS.Api.state?.system?.trashDays || 30) + ' дн.' : scope === 'shared' ? 'Проекты коллег, к которым вам открыли доступ.' : 'Проекты в вашем аккаунте на сервере: открываются с любого компьютера, у каждого есть версии.';
    const acts = ACTS[scope] || ACTS.local;
    // Шаблоны под списком не должны уезжать на десятый экран: сначала два-три ряда, остальное по кнопке.
    const rows = UI.Mobile?.isMobile() ? 3 : 2, fit = rows * Math.max(2, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    const cut = !showAll && !q && list.length > fit;
    $('projectAll').hidden = !cut; $('projectAll').textContent = 'Показать все: ' + list.length;
    grid.replaceChildren(...(cut ? list.slice(0, fit) : list).map(p => {
      const card = document.createElement('div');
      card.className = 'project';
      const date = new Date(scope === 'trash' ? p.deletedAt : p.updatedAt);
      const badge = scope === 'shared' ? `<span class="tag">${XS.esc(p.owner?.name || p.owner?.login || '')} · ${p.permission === 'edit' ? 'редактирование' : 'просмотр'}</span>` : p.shared ? `<span class="tag">${XS.Icons.icon('users', 12)} общий</span>` : '';
      card.innerHTML = `<div class="thumb" data-open>${p.thumb ? `<img src="${XS.esc(p.thumb)}" alt="">` : '<span class="muted">нет превью</span>'}${badge}</div>
        <div class="info"><b data-open title="${XS.esc(p.title)}">${XS.esc(p.title)}</b>
        <span class="muted small">${XS.esc(XS.Model.KINDS[p.kind]?.label || '')} · записей: ${p.rows} · ${Math.round(p.page?.width || 0)}×${Math.round(p.page?.height || 0)} мм</span>
        <span class="muted small">${scope === 'trash' ? 'удалён' : 'изменён'} ${isNaN(date) ? '' : date.toLocaleString('ru-RU', {dateStyle: 'short', timeStyle: 'short'})}</span></div>
        <div class="acts">${acts.map(([act, icon, title], i) => title ? `${i === acts.length - 1 ? '<span class="spacer"></span>' : ''}<button class="btn small${['del', 'purge'].includes(act) ? ' danger' : ''}" data-act="${act}" title="${title}">${XS.Icons.icon(icon, 15)}</button>` : `<button class="btn small main" data-act="${act}" title="${icon}">${XS.Icons.icon(act === 'restore' ? 'restore' : 'folderOpen', 15)}<span>${icon}</span></button>`).join('')}</div>`;
      card.addEventListener('click', UI.safe(async e => {
        const act = e.target.closest('[data-act]')?.dataset.act || (e.target.closest('[data-open]') && scope !== 'trash' ? 'open' : '');
        if (!act) return;
        if (act === 'open') return openId(p.id, scope);
        if (act === 'restore') { await XS.Store.remote.restore(p.id); UI.toast('Проект восстановлен.'); return render(); }
        if (act === 'purge') { if (confirm('Удалить «' + p.title + '» навсегда? Это нельзя отменить.')) { await XS.Store.remote.remove(p.id, true); await render(); } return; }
        if (act === 'del') {
          if (scope === 'local') { if (UI.Prefs.get('confirmDelete') && !confirm('Удалить проект «' + p.title + '»? Это нельзя отменить. Можно сначала скачать файл проекта.')) return; await XS.Store.local.remove(p.id); }
          else { await XS.Store.remote.remove(p.id); UI.toast(scope === 'shared' ? 'Проект убран из списка.' : 'Проект в корзине. Восстановить — «Корзина».'); }
          return render();
        }
        const doc = scope === 'local' ? await XS.Store.local.get(p.id) : await UI.busy('Загружаем проект…', () => XS.Store.remote.get(p.id, {progress: UI.busyText}));
        if (!doc) throw new Error('Проект не найден.');
        if (act === 'copy') { doc.id = XS.uid('doc'); doc.title += ' (копия)'; await UI.busy('Копируем…', () => scope === 'local' ? XS.Store.local.save(doc, p.thumb) : XS.Store.remote.create(doc, p.thumb)); if (scope === 'shared') { scope = 'mine'; } await render(); }
        if (act === 'file') XS.download(XS.Store.toFile(doc), XS.Zip.sanitizeFilename(doc.title) + '.xsatsu.json');
        if (act === 'upload') { await migrate([p]); }
        if (act === 'share') { await UI.open(doc); await UI.Account.share(); }
      }));
      return card;
    }));
    if (!list.length) {
      const [title, text] = projects.length ? ['Ничего не найдено', 'Попробуйте другое слово или очистите поиск.']
        : scope === 'trash' ? ['Корзина пуста', 'Удалённые проекты будут лежать здесь, пока их не восстановят.']
        : scope === 'shared' ? ['Пока пусто', 'Когда коллега откроет вам доступ к проекту, он появится здесь.']
        : ['Пока нет проектов', 'Выберите шаблон или загрузите свой PDF — первый проект появится здесь.'];
      grid.innerHTML = `<div class="empty-brand"><span class="portrait">${XS.Icons.logo(56)}</span><span><b>${title}</b>${text}</span>${XS.Icons.emblem ? XS.Icons.emblem(40) : ''}</div>`;
    }
  }
  /* Перенос проектов из браузера в аккаунт: копия на сервер, из браузера — удаляется после успешной загрузки. */
  async function migrate(items) {
    let n = 0;
    await UI.busy('Переносим проекты в аккаунт…', async () => {
      for (const p of items) {
        const doc = await XS.Store.local.get(p.id);
        if (!doc) continue;
        $('busyText').textContent = 'Переносим «' + doc.title + '» (' + (n + 1) + ' из ' + items.length + ')…';
        await XS.Store.remote.create(doc, p.thumb);
        await XS.Store.local.remove(p.id);
        n++;
      }
    });
    UI.toast('Перенесено в аккаунт: ' + n + '.');
    scope = 'mine';
    await render();
  }
  async function openId(id, from) {
    let doc = null;
    if (from === 'mine' || from === 'shared') doc = await UI.busy('Загружаем проект…', () => XS.Store.remote.get(id, {progress: UI.busyText}));
    else doc = await XS.Store.get(id).catch(e => { UI.toast(e.message, true); return null; });
    if (!doc) { UI.toast('Проект не найден.', true); return UI.goHome(); }
    await UI.open(doc);
    UI.warnMissingFiles(doc);
  }

  function init() {
    $('projectSearch').oninput = renderProjects;
    $('projectAll').onclick = () => { showAll = true; renderProjects(); };
    $('goCreate').onclick = () => $('homeCreate').scrollIntoView({behavior: UI.Motion?.reduced() ? 'auto' : 'smooth'});
    $('migrateAll').onclick = UI.safe(async () => { if (confirm('Перенести все проекты из этого браузера (' + projects.length + ') в аккаунт? После загрузки они удалятся из браузера.')) await migrate(projects); });
    $('openProjectFile').onchange = UI.safe(async e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      const doc = await UI.busy('Открываем ' + f.name + '…', async () => XS.Import.projectFromJson(await f.text()));
      await UI.create(doc);
      UI.toast(XS.Store.where(doc.id) === 'remote' ? 'Проект открыт и сохранён в аккаунте.' : 'Проект открыт и сохранён в браузере.');
    });
  }

  UI.Home = {init, render, openId};
})(typeof window !== 'undefined' ? window : globalThis);
