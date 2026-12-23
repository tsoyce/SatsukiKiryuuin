/* XSatsu Студия · запуск: связывает панели, верхнюю строку и адрес страницы (#/doc/<id>). */
(function (global) {
  'use strict';
  const XS = global.XS, UI = XS.UI, S = UI.S, $ = UI.$;

  function initTopbar() {
    $('backHome').onclick = UI.safe(UI.goHome);
    $('docTitle').oninput = () => UI.edit(d => { d.title = $('docTitle').value; document.title = d.title + ' — XSatsu Студия'; }, 'title', {skip: ['stage', 'layers', 'data', 'inspector']});
    const kind = $('docKind');
    for (const [k, v] of Object.entries(XS.Model.KINDS)) kind.add(new Option(v.label, k));
    kind.onchange = () => UI.edit(d => {
      // Тип влияет только на имя файлов по умолчанию (если пользователь его не менял).
      const oldDefault = XS.Model.KINDS[d.kind]?.naming;
      d.kind = kind.value;
      if (d.output.naming === oldDefault) d.output.naming = XS.Model.KINDS[d.kind].naming;
    }, '', {skip: ['stage', 'layers', 'data']});
    $('undoBtn').onclick = UI.undo; $('redoBtn').onclick = UI.redo;
    const menu = $('projectMenu');
    $('projectMenuBtn').onclick = e => {
      e.stopPropagation(); menu.hidden = !menu.hidden;
      const acc = menu.querySelector('[data-account-item]'); if (acc) acc.hidden = !XS.Api?.available;
    };
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) menu.hidden = true; });
    document.addEventListener('click', e => { if (!menu.contains(e.target)) menu.hidden = true; });
    menu.addEventListener('click', UI.safe(async e => {
      const act = e.target.closest('[data-act]')?.dataset.act; if (!act) return;
      menu.hidden = true;
      if (act === 'palette') UI.Palette?.open();
      if (act === 'quickPrint') $('printBtn').click();
      if (act === 'settings') UI.Settings.open();
      if (act === 'account') setTimeout(() => document.querySelector('.topbar [data-account]')?.click()); // после этого нажатия: оно закрывает открытые меню
      if (act === 'saveFile') UI.saveFile();
      if (act === 'duplicate') { const copy = XS.clone(S.doc); copy.id = XS.uid('doc'); copy.title += ' (копия)'; await UI.flush(); await UI.create(copy); UI.toast('Открыта копия проекта.'); }
      if (act === 'exportCsv') XS.download(new Blob([XS.Import.toCsv(S.doc)], {type: 'text/csv;charset=utf-8'}), XS.Zip.sanitizeFilename(S.doc.title) + '.csv');
      if (act === 'fonts') UI.FontPicker?.open();
      if (act === 'check') await runCheck();
      if (act === 'versions') await UI.Account.versions();
      if (act === 'share') await UI.Account.share();
      if (act === 'print') await UI.PrintMaster?.open();
    }));
    document.querySelectorAll('.tab').forEach(t => {
      t.onclick = () => {
        document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
        $('tabLayers').hidden = t.dataset.tab !== 'layers'; $('tabData').hidden = t.dataset.tab !== 'data';
      };
    });
    $('checkClose').onclick = () => $('checkDialog').close();
  }

  async function runCheck() {
    const problems = await UI.busy('Проверяем список и все записи…', () => XS.Export.check(S.doc));
    const body = $('checkBody');
    if (!problems.length) body.innerHTML = '<p class="ok-line">' + XS.Icons.icon('check', 18) + ' Всё в порядке: повторов и опечаток нет, тексты помещаются, поля найдены, символы есть в шрифтах.</p>';
    else {
      const fixes = new Set(problems.map(p => p.fix).filter(Boolean));
      const data = problems.filter(p => p.kind === 'data').length;
      body.innerHTML = `<p>Найдено замечаний: <b>${problems.length}</b>${data ? ' (в данных — ' + data + ', в макете — ' + (problems.length - data) + ')' : ''}. Нажмите, чтобы открыть запись.</p>
        ${fixes.size ? `<div class="insp-actions">${fixes.has('spaces') ? '<button class="btn small" data-fix="spaces">Убрать лишние пробелы</button>' : ''}${fixes.has('latin') ? '<button class="btn small" data-fix="latin">Заменить латинские буквы на русские</button>' : ''}</div>` : ''}
        <ol class="check-list">${problems.slice(0, 400).map(p => `<li class="${p.kind === 'data' ? 'is-data' : ''}"><a data-r="${p.record - 1}">Запись ${p.record}</a>${S.doc.sides.length > 1 || p.kind === 'data' ? ' · ' + XS.esc(p.side) : ''} · ${XS.esc(p.name)}: ${XS.esc(p.msg)}</li>`).join('')}</ol>${problems.length > 400 ? '<p class="muted small">Показаны первые 400.</p>' : ''}`;
      body.querySelectorAll('a[data-r]').forEach(a => { a.onclick = () => { $('checkDialog').close(); UI.setRow(+a.dataset.r); }; });
      body.querySelectorAll('[data-fix]').forEach(b => { b.onclick = UI.safe(async () => { let n = 0; UI.edit(d => { n = XS.Check.fix(d, b.dataset.fix); }); UI.toast('Исправлено значений: ' + n + '.'); await runCheck(); }); });
    }
    if (!$('checkDialog').open) $('checkDialog').showModal();
  }
  UI.runCheck = runCheck;

  /* «Назад» с открытым окном поверх проекта: окно принадлежит проекту и уходит вместе с ним. */
  function closeDialogs() { document.querySelectorAll('dialog[open]:not([data-locked])').forEach(d => d.close()); }

  async function route() {
    if (UI.steppingBack) return;
    const form = /^#\/form\/(.+)$/.exec(location.hash);
    if (form) { if (S.doc) await UI.goHome(); await UI.Forms.openPublic(decodeURIComponent(form[1])); return; }
    UI.Forms?.closePublic();
    // Админка: отдельный экран. Открытый проект сначала сохраняем и закрываем (адрес не трогаем).
    if (/^#\/admin(\/|$)/.test(location.hash)) {
      if (S.doc) { closeDialogs(); S.doc.data.current = S.row; await UI.flush(); S.doc = null; S.readOnly = false; S.link = ''; document.body.classList.remove('read-only'); UI.Mobile?.close(); }
      if (!UI.Admin) {
        try { await UI.busy('Открываем управление…', () => XS.lib('admin')); }
        catch (e) { location.replace('#/'); throw e; } // без сети: главная, а не пустой экран
        if (!/^#\/admin(\/|$)/.test(location.hash)) return; // пока грузилось, ушли в другое место
      }
      await UI.Admin.route(location.hash);
      return;
    }
    UI.Admin?.close();
    // Запасной вход по паролю (при «только через TSOY ID» — для администраторов)
    if (location.hash === '#/login') UI.Account.passwordLogin();
    const invite = /^#\/invite\/([A-Za-z0-9]+)$/.exec(location.hash);
    if (invite) UI.Account.openInvite(invite[1]);
    const link = /^#\/link\/(.+)$/.exec(location.hash);
    if (link) { if (S.link !== link[1]) await UI.Account.openLink(decodeURIComponent(link[1])); return; }
    const m = /^#\/doc\/(.+)$/.exec(location.hash);
    if (m && (!S.doc || S.doc.id !== m[1])) await UI.Home.openId(decodeURIComponent(m[1]));
    else if (!m && S.doc) { closeDialogs(); await UI.goHome(); }
    else if (!m) { $('editor').hidden = true; $('home').hidden = false; UI.Motion?.screen($('home')); await UI.Home.render(); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    XS.Icons.hydrate();
    initTopbar();
    UI.Stage.init(); UI.Layers.init(); UI.Data.init(); UI.Photos.init(); UI.ExportDialog.init(); UI.Home.init(); UI.Keys.init(); UI.Settings.init();
    UI.PrintMaster?.init();
    UI.Tools?.init(); UI.Palette?.init(); UI.WhatsNew?.init(); UI.Forms?.init();
    UI.Motion?.init(); UI.Mobile?.init();
    global.addEventListener('hashchange', UI.safe(route));
    // Сначала узнаём, есть ли сервер и кто вошёл, затем открываем нужный экран.
    UI.Account.init().catch(e => console.warn(e)).finally(() => UI.safe(route)());
  });
})(typeof window !== 'undefined' ? window : globalThis);
