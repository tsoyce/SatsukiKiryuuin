/* @ds-bundle: {"format":4,"namespace":"TSOY","components":[{"name":"GroupButton"},{"name":"Badge"},{"name":"Mark"}]} */
/* TSOY group widget 1.5.1 · tsoy-group.js
 * Один файл без зависимостей. Даёт три элемента:
 *   <tsoy-group here="tsoy-in"></tsoy-group>            кнопка группы: по наведению или нажатию открывает облако с проектами
 *   <tsoy-group look="created"></tsoy-group>            та же кнопка в виде плашки «Created by TSOY»
 *   <tsoy-group look="logo"><a href="/">лого</a></tsoy-group>  облако привязано к логотипу сайта: наведение на лого
 *                                                       открывает облако, щелчок ведёт по ссылке лого, стрелка рядом — для касания
 *   <tsoy-badge kind="powered-id"></tsoy-badge>         плашка-ссылка «Powered by TSOY ID»
 *   <tsoy-mark service="tsoy-id" size="48"></tsoy-mark> знак сервиса
 * Почему веб-компоненты в shadow DOM: один и тот же файл встаёт на Laravel, PHP без фреймворка и PWA,
 * и стили сайта не ломают виджет, а виджет не трогает сайт.
 * 1.3.0: список проектов, подписи и адреса настраиваются в одном месте — админка tsoy.in «Сайт → Группа TSOY».
 * Виджет берёт их с https://tsoy.in/group/config.json (или data-config у <script>) на каждой странице — ответ живёт
 * минуту в HTTP-кэше; последний полученный список лежит в localStorage и рисуется сразу, без сети — он же или встроенный.
 * 1.4.0: знак TSOY ID — «отпечаток» (кольца), синий→бирюза под облик сайта входа; фиолетовые пиксели не подходили (решение владельца 16.12).
 * 1.5.0: кнопка группы одета под проект, на котором стоит (here): знак TA цветами проекта, свой акцент обводки и свечения,
 *        у XSatsu — кобальт днём и золото ночью. Фиолетовая TA чужеродно смотрелась в шапках других сайтов (просьба владельца 20.12).
 *        Форму кнопки сайт подгоняет под свои кнопки переменными CSS на элементе или предке:
 *        --tsoy-group-size, --tsoy-group-radius, --tsoy-group-bg, --tsoy-group-border, --tsoy-group-accent.
 * 1.5.1: облако тоже родное сайту: шары и оттенок стекла цветами проекта, знак в шапке облака — его TA;
 *        скругления и шрифт — --tsoy-group-cloud-radius и --tsoy-font («баннер должен быть естественным для каждого интерфейса»).
 *        Обновление в одном месте: копия на сайте сперва зовёт свежий файл с tsoy.in (data-src), а сама
 *        работает, только если он не пришёл — без сети, в PWA офлайн, при запрете CSP (так у SSO: на экране входа
 *        чужой скрипт читал бы пароли, там остаётся своя копия). Облик сайта при этом свой: он в here и в CSS сайта. */
(function () {
  'use strict';
  if (window.TSOY && window.TSOY.version) return;
  var SCRIPT = document.currentScript;
  var REMOTE = (SCRIPT && SCRIPT.getAttribute('data-src')) || 'https://tsoy.in/group/tsoy-group.js';
  var REMOTE_WAIT = 3000;
  /* 1.5.1: эта копия — запасная. Свежую берём с tsoy.in, кроме случаев, когда мы и есть она (тот же сайт или уже
   * подгруженный файл), или сайт просит data-local. Адрес меняется раз в час: правка доезжает до всех сайтов за час
   * без перевыкладки, а браузер всё время между ними берёт файл из кэша. */
  (function () {
    var remoteOrigin = '';
    try { remoteOrigin = new URL(REMOTE).origin; } catch (e) { remoteOrigin = ''; }
    var self = !SCRIPT || SCRIPT.hasAttribute('data-remote') || SCRIPT.hasAttribute('data-local') || !remoteOrigin ||
      remoteOrigin === location.origin || !/^https:\/\//.test(REMOTE);
    if (self) { boot(); return; }
    var s = document.createElement('script'), done = false;
    for (var i = 0; i < SCRIPT.attributes.length; i++) {
      var a = SCRIPT.attributes[i];
      if (/^data-/.test(a.name)) s.setAttribute(a.name, a.value);
    }
    s.setAttribute('data-remote', '');
    s.src = REMOTE + (REMOTE.indexOf('?') < 0 ? '?' : '&') + 'h=' + Math.floor(Date.now() / 36e5);
    s.async = true;
    function fallback() { if (done) return; done = true; if (!(window.TSOY && window.TSOY.version)) boot(); }
    s.onload = function () { fallback(); };
    s.onerror = fallback;
    setTimeout(fallback, REMOTE_WAIT);
    (document.head || document.documentElement).appendChild(s);
  })();

  function boot() {
    if (window.TSOY && window.TSOY.version) return;

    var VERSION = '1.5.1';
    /* Форма TA (viewBox 417×260) — утверждена 11.12.2026, не меняется. Сервисы различаются цветом и фактурой. */
    var TA = 'M0 0h194v56H0zM69 66h56V260h-56zM231.1 0h55l-69 260h-56zM289.1 0h56l72 260h-56z';
    var PIX = (function () {
      /* TSOY ID: ручная сетка 14×9 из финала 11.12, клетки 25.2×24.3 */
      var cols = [2.3, 32.1, 61.9, 91.7, 121.5, 151.2, 181, 210.8, 240.6, 270.4, 300.2, 330, 359.7, 389.5];
      var rows = [2.3, 31.2, 60.1, 89, 117.9, 146.8, 175.6, 204.5, 233.4];
      var on = ['0-5,8-11', '0-5,8-11', '2-3,8-11', '2-3,7-8,11-12', '2-3,7-8,11-12', '2-3,7-8,11-12', '2-3,6-7,12-13', '2-3,6-7,12-13', '2-3,6-7,12-13'];
      var d = '';
      on.forEach(function (spec, r) {
        spec.split(',').forEach(function (rg) {
          var p = rg.split('-'); for (var c = +p[0]; c <= +p[1]; c++) d += 'M' + cols[c] + ' ' + rows[r] + 'h25.2v24.3h-25.2z';
        });
      });
      return d;
    })();

    /* ui — облик кнопки группы на сайте проекта: acc [день, ночь] — акцент обводки и свечения; mk [день, ночь] — цвета TA на кнопке
     * (по умолчанию цвета знака); orb — два шара облака, первый же тонирует стекло. Кнопка всегда сплошная TA: при 14 px фактура, контур и эмблема не читаются. */
    var SERVICES = {
      'tsoy':       { name: 'TSOY',       stops: ['#d45bb4', '#c13ad1', '#8f4fe8', '#3f7fdc'], tex: 'solid', ui: { acc: ['#8b5cf6', '#a78bfa'], orb: ['#c13ad1', '#22d3ee'] } },
      /* v1.0.1: TSOY.IN — ядро группы и носит основной знак (решение владельца 15.12). Линии остались в mark(…, {tex:'lines'}) для графики. */
      'tsoy-in':    { name: 'TSOY.IN',    stops: ['#d45bb4', '#c13ad1', '#8f4fe8', '#3f7fdc'], tex: 'solid', ui: { acc: ['#8b5cf6', '#a78bfa'], orb: ['#c13ad1', '#22d3ee'] } },
      /* A504: TSOY ID — «отпечаток», синий→бирюза сайта входа (16.12). */
      'tsoy-id':    { name: 'TSOY ID',    stops: ['#2f6bff', '#0d9bb5', '#10b39b'], tex: 'rings', ui: { acc: ['#0d8fb0', '#2cc4c0'], orb: ['#2f6bff', '#10b39b'] } },
      'tsoy-cloud': { name: 'TSOY.CLOUD', stops: ['#3b6cff', '#3d8cf7', '#38bdf8'], tex: 'dots', ui: { acc: ['#3b6cff', '#38bdf8'], orb: ['#3b6cff', '#38bdf8'] } },
      'cv':         { name: 'CV',         stops: ['#d45bb4', '#c13ad1', '#8f4fe8', '#3f7fdc'], tex: 'outline', ui: { acc: ['#8f4fe8', '#b78cff'], orb: ['#c13ad1', '#3f7fdc'] } },
      /* «Мундир»: днём кобальт сайта, ночью золото погон — золото на белом не читается, кобальт теряется на тёмно-синем. */
      'xsatsu':     { name: 'XSatsu',     stops: ['#0b1d5e', '#023bb9', '#2f6bff'], tex: 'emblem',
                      ui: { acc: ['#023bb9', '#e7c27d'], orb: ['#023bb9', '#e7c27d'], mk: [['#0b1d5e', '#023bb9', '#2f6bff'], ['#f6dfa4', '#e7c27d', '#b8862f']] } }
    };

    var PROJECTS = [
      { id: 'tsoy-in',    url: 'https://tsoy.in',      ru: 'Банки, карты, вклады',      en: 'Banks, cards, deposits' },
      { id: 'tsoy-id',    url: 'https://id.tsoy.my',   ru: 'Один вход везде',           en: 'One sign-in everywhere' },
      { id: 'tsoy-cloud', url: 'https://tajelo.ru',    ru: 'Файлы, чаты, звонки',       en: 'Files, chats, calls' },
      { id: 'xsatsu',     url: 'https://o.utmns.ru',   ru: 'Пригласительные и дипломы', en: 'Invitations and diplomas' },
      { id: 'cv',         url: 'https://cv.tsoy.in',   ru: 'Опыт и проекты',            en: 'Experience and work' }
    ];
    var AUTHOR_URL = 'https://tsoy.in/author';
    var ID_URL = 'https://id.tsoy.my';

    var T = {
      ru: { morning: 'Доброе утро', day: 'Добрый день', evening: 'Добрый вечер', night: 'Доброй ночи', group: 'Проекты TSOY',
            here: 'вы здесь', author: 'Об авторе', id: 'Вход во все проекты через TSOY ID', created: 'Проект', powered: 'Вход через',
            open: 'Проекты TSOY', close: 'Закрыть' },
      en: { morning: 'Good morning', day: 'Good afternoon', evening: 'Good evening', night: 'Good night', group: 'TSOY projects',
            here: 'you are here', author: 'Author', id: 'One TSOY ID for every project', created: 'Created by', powered: 'Powered by',
            open: 'TSOY projects', close: 'Close' }
    };

    /* ---------- 1.3.0: общая настройка с tsoy.in ---------- */
    var CONFIG_URL = (SCRIPT && SCRIPT.getAttribute('data-config')) || 'https://tsoy.in/group/config.json';
    var CONFIG_KEY = 'tsoy-group:config';
    var groups = new Set();
    function https(u) { return typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) && u.length < 300; }
    function str(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }
    /* Чужие данные: берём только известные поля, адреса только https, длины ограничены. */
    function applyConfig(c) {
      if (!c || !Array.isArray(c.projects)) return false;
      var list = [];
      c.projects.slice(0, 12).forEach(function (p) {
        var id = str(p && p.id, 40);
        if (!/^[a-z0-9-]+$/.test(id) || !https(p.url)) return;
        var mk = str(p.mark, 40);
        list.push({ id: id, mark: SERVICES[mk] ? mk : (SERVICES[id] ? id : 'tsoy'), name: str(p.name, 40), url: p.url, ru: str(p.ru, 60), en: str(p.en, 60) });
      });
      if (!list.length) return false;
      PROJECTS.length = 0; Array.prototype.push.apply(PROJECTS, list);
      if (https(c.author_url)) AUTHOR_URL = c.author_url;
      if (https(c.id_url)) ID_URL = c.id_url;
      ['ru', 'en'].forEach(function (ln) {
        var src = c.texts && c.texts[ln];
        if (!src) return;
        ['group', 'id', 'author'].forEach(function (k) { var v = str(src[k], 80); if (v) T[ln][k] = v; });
      });
      groups.forEach(function (g) { if (!g._open && g._root) g.render(); });
      return true;
    }
    function loadConfig() {
      var cached = null;
      try { cached = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null'); } catch (e) { cached = null; }
      if (cached && cached.cfg) applyConfig(cached.cfg);
      if (!window.fetch) return;
      fetch(CONFIG_URL, { mode: 'cors', credentials: 'omit' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (cfg) {
          if (!cfg || !applyConfig(cfg)) return;
          try { localStorage.setItem(CONFIG_KEY, JSON.stringify({ t: Date.now(), cfg: cfg })); } catch (e) { /* приватный режим */ }
        })
        .catch(function () { /* без сети или CSP — остаётся прежний список */ });
    }

    var uid = 0;
    function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }

    /* Знак сервиса строкой SVG. Фактура включается от 40 px по высоте: мельче линии и пиксели сливаются (решение 11.12). */
    function mark(service, height, opts) {
      var s = SERVICES[service] || SERVICES.tsoy;
      var h = +height || 24, o = opts || {}, id = 'tg' + (++uid), cls = o.cls ? ' class="' + o.cls + '"' : '';
      var tex = o.tex || ((o.solid || h < 40) && s.tex !== 'outline' && s.tex !== 'emblem' ? 'solid' : s.tex);
      var label = o.label === false ? ' aria-hidden="true"' : ' role="img" aria-label="' + esc(s.name) + '"';
      if (tex === 'emblem') {
        var C = 'M8.5 2.5h7l-2.4 8.4 8.4-2.4v7l-8.4-2.4 2.4 8.4h-7l2.4-8.4-8.4 2.4v-7l8.4 2.4z';
        return '<svg viewBox="0 0 24 24" width="' + h + '" height="' + h + '"' + label + '><defs><linearGradient id="' + id + '" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">' +
          stops(o.stops || s.stops) + '</linearGradient></defs><rect width="24" height="24" rx="5" fill="url(#' + id + ')"/>' +
          '<path d="' + C + '" fill="none" stroke="#e7c27d" stroke-width="1.3" stroke-linejoin="round" transform="translate(12 12) scale(.78) translate(-12 -12)"/></svg>';
      }
      var w = Math.round(h * 417 / 260 * 10) / 10;
      var vb = '0 0 417 260', grad = '<linearGradient id="' + id + '" x1="0" y1="0" x2="417" y2="260" gradientUnits="userSpaceOnUse">' + stops(o.stops || s.stops) + '</linearGradient>';
      var body, defs = grad;
      if (tex === 'pixels') body = '<path fill="url(#' + id + ')" d="' + PIX + '"/>';
      else if (tex === 'outline') { vb = '-9 -9 435 278'; w = Math.round(h * 435 / 278 * 10) / 10; body = '<path fill="none" stroke="url(#' + id + ')" stroke-width="14" stroke-linejoin="miter" d="' + TA + '"/>'; }
      else if (tex === 'lines' || tex === 'dots' || tex === 'rings') {
        var m = '';
        if (tex === 'lines') for (var y = 0; y < 260; y += 20) m += '<rect y="' + y + '" width="417" height="12.4" fill="#fff"/>';
        else if (tex === 'rings') for (var rr = 6; rr < 420; rr += 19) m += '<circle cx="208" cy="250" r="' + rr + '" fill="none" stroke="#fff" stroke-width="12"/>';
        else for (var r = 0, yy = 9; yy < 270; yy += 18, r++) for (var x = (r % 2 ? 9 : 0); x < 427; x += 18) m += '<circle cx="' + x + '" cy="' + yy + '" r="7.6" fill="#fff"/>';
        defs += '<mask id="' + id + 'm" maskUnits="userSpaceOnUse" x="0" y="0" width="417" height="260">' + m + '</mask>';
        body = '<path fill="url(#' + id + ')" mask="url(#' + id + 'm)" d="' + TA + '"/>';
      } else body = '<path fill="url(#' + id + ')" d="' + TA + '"/>';
      return '<svg' + cls + ' viewBox="' + vb + '" width="' + w + '" height="' + h + '"' + label + '><defs>' + defs + '</defs>' + body + '</svg>';
    }
    /* 1.5.0: облик кнопки по проекту here. here — id проекта из настройки группы, знак берётся у проекта (p.mark). */
    function skin(here) {
      var p = PROJECTS.filter(function (x) { return x.id === here; })[0];
      var key = (p && p.mark) || here, s = SERVICES[key] || SERVICES.tsoy, ui = s.ui || SERVICES.tsoy.ui;
      var mk = ui.mk || [s.stops, s.stops];
      var orb = ui.orb || SERVICES.tsoy.ui.orb;
      return { acc: ui.acc, css: ':host{--acc:' + ui.acc[0] + ';--o1:' + orb[0] + ';--o2:' + orb[1] + '}:host([data-dark]){--acc:' + ui.acc[1] + '}', mark: function (h) {
        /* разные цвета днём и ночью — два знака, тема переключает их без перерисовки */
        if (mk[0] === mk[1]) return mark(key, h, { label: false, tex: 'solid', stops: mk[0] });
        return mark(key, h, { label: false, tex: 'solid', stops: mk[0], cls: 'lt' }) + mark(key, h, { label: false, tex: 'solid', stops: mk[1], cls: 'dk' });
      } };
    }
    function stops(list) {
      return list.map(function (c, i) { return '<stop offset="' + (list.length === 1 ? 0 : i / (list.length - 1)) + '" stop-color="' + c + '"/>'; }).join('');
    }

    function lang(el) {
      var l = (el.getAttribute('lang') || document.documentElement.lang || 'ru').slice(0, 2).toLowerCase();
      return T[l] ? l : 'ru';
    }
    /* Тема: атрибут theme, иначе тема сайта (class dark / data-theme / data-bs-theme), иначе система. */
    function dark(el) {
      var t = el.getAttribute('theme');
      if (t === 'dark') return true;
      if (t === 'light') return false;
      var h = document.documentElement, b = document.body, v = h.getAttribute('data-theme') || h.getAttribute('data-bs-theme') || (b && b.getAttribute('data-theme'));
      if (v === 'dark' || h.classList.contains('dark') || (b && b.classList.contains('dark'))) return true;
      if (v === 'light' || h.classList.contains('light')) return false;
      return !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    }
    var themed = new Set();
    function syncTheme() { themed.forEach(function (el) { el.toggleAttribute('data-dark', dark(el)); }); }
    if (window.MutationObserver) {
      var themeObs = new MutationObserver(syncTheme);
      themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-bs-theme'] });
      document.addEventListener('DOMContentLoaded', function () { if (document.body) themeObs.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-theme'] }); });
    }
    if (window.matchMedia) { var mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', syncTheme); }

    function greeting(t) {
      var h = new Date().getHours();
      return h >= 5 && h < 12 ? t.morning : h < 18 && h >= 12 ? t.day : h >= 18 && h < 23 ? t.evening : t.night;
    }

    var BASE = ':host{all:initial;display:inline-block;vertical-align:middle;font-family:var(--tsoy-font,Onest,Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);' +
      '--ink:#14121f;--muted:#5d5a70;--line:rgba(20,18,31,.12);--chip:rgba(255,255,255,.72);--glass:rgba(255,255,255,.78);--hover:rgba(20,18,31,.05);--acc:#8b5cf6;' +
      '--a:var(--tsoy-group-accent,var(--acc));--ring:var(--a)}' +
      ':host([data-dark]){--ink:#f2f0fa;--muted:#a7a3bd;--line:rgba(255,255,255,.14);--chip:rgba(22,22,34,.6);--glass:rgba(22,20,34,.74);--hover:rgba(255,255,255,.07);--acc:#a78bfa}' +
      'svg{display:block;flex:none}a,button{font:inherit;color:inherit}:host([data-dark]) svg.lt,:host(:not([data-dark])) svg.dk{display:none}' +
      /* 1.5.0: обводка и фон кнопки с оттенком проекта, форму сайт задаёт переменными --tsoy-group-* */
      '.chip{display:inline-flex;align-items:center;gap:8px;height:var(--tsoy-group-size,32px);padding:0 12px 0 10px;border-radius:var(--tsoy-group-radius,999px);' +
      'border:1px solid var(--tsoy-group-border,color-mix(in srgb,var(--a) 22%,var(--line)));background:var(--tsoy-group-bg,color-mix(in srgb,var(--a) 6%,var(--chip)));color:var(--ink);' +
      'font-size:13px;line-height:1;text-decoration:none;cursor:pointer;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);' +
      'transition:border-color .2s,box-shadow .2s,transform .2s;white-space:nowrap;position:relative}' +
      '.chip:hover,.chip[aria-expanded=true]{border-color:transparent;box-shadow:0 0 0 1px color-mix(in srgb,var(--a) 60%,transparent),0 6px 20px -8px color-mix(in srgb,var(--a) 65%,transparent)}' +
      '.chip:active{transform:scale(.97)}.chip:focus-visible{outline:2px solid var(--ring);outline-offset:2px}' +
      '.chip .pre{color:var(--muted)}.chip b{font-weight:700;letter-spacing:.01em}' +
      '.chip svg{transition:transform .35s cubic-bezier(.3,1.6,.5,1)}.chip:hover svg,.chip[aria-expanded=true] svg{transform:rotate(-6deg) scale(1.08)}' +
      '.icon{width:var(--tsoy-group-size,36px);height:var(--tsoy-group-size,36px);padding:0;justify-content:center}' +
      /* 1.2.0: look="logo" — логотип сайта остаётся своим (slot) и наследует стили страницы */
      ':host([look=logo]){all:unset;display:inline-flex;align-items:center;gap:2px;position:relative}' +
      '.anchor{display:inline-flex;align-items:center;gap:2px}' +
      '.more{display:grid;place-items:center;width:22px;height:32px;padding:0;border:0;border-radius:8px;background:none;color:var(--muted);cursor:pointer;transition:color .2s,background .2s}' +
      '.more:hover,.more[aria-expanded=true]{color:var(--a);background:color-mix(in srgb,var(--a) 10%,transparent)}.more:focus-visible{outline:2px solid var(--ring);outline-offset:1px}' +
      '.more svg{transition:transform .3s cubic-bezier(.3,1.6,.5,1)}.more[aria-expanded=true] svg{transform:rotate(180deg)}' +
      '@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important}}';

    var CLOUD = '.cloud{position:fixed;inset:auto;margin:0;padding:0;border:0;background:none;overflow:visible;color:var(--ink);width:min(392px,calc(100vw - 16px));z-index:2147483000}' +
      '.cloud:not(.show){display:none}' +
      '.cloud{--cr:var(--tsoy-group-cloud-radius,24px)}' +
      '.card{position:relative;overflow:hidden;border-radius:var(--cr);padding:20px 16px 12px;background:color-mix(in srgb,var(--o1,#c13ad1) 5%,var(--glass));border:1px solid var(--line);' +
      '-webkit-backdrop-filter:blur(24px) saturate(1.6);backdrop-filter:blur(24px) saturate(1.6);' +
      'box-shadow:0 1px 0 rgba(255,255,255,.35) inset,0 24px 64px -16px color-mix(in srgb,var(--o1,#c13ad1) 30%,rgba(8,8,20,.4)),0 4px 16px -4px rgba(8,8,20,.18);' +
      'opacity:0;transform:translateY(var(--dy,8px)) scale(.97);transform-origin:var(--ox,20px) var(--oy,0);transition:opacity .18s ease,transform .32s cubic-bezier(.2,1.2,.4,1)}' +
      '.in .card{opacity:1;transform:none}' +
      '.orb{position:absolute;border-radius:50%;filter:blur(36px);opacity:.55;pointer-events:none;animation:drift 12s ease-in-out infinite alternate}' +
      '.o1{width:180px;height:180px;top:-80px;left:-40px;background:var(--o1,#c13ad1)}.o2{width:200px;height:200px;top:-60px;right:-80px;background:var(--o2,#22d3ee);animation-delay:-6s}' +
      ':host([data-dark]) .orb{opacity:.38}' +
      '@keyframes drift{to{transform:translate(24px,16px) scale(1.12)}}' +
      '.head{position:relative;display:flex;align-items:center;gap:12px;padding:0 4px 16px}' +
      '.head h2{margin:0;font-size:20px;line-height:1.15;font-weight:700;letter-spacing:-.01em}.head p{margin:4px 0 0;font-size:13px;color:var(--muted)}' +
      '.x{margin-left:auto;align-self:flex-start;width:32px;height:32px;border:0;border-radius:min(50%,max(6px,calc(var(--cr) - 8px)));background:transparent;color:var(--muted);cursor:pointer;font-size:20px;line-height:1}' +
      '.x:hover{background:var(--hover);color:var(--ink)}.x:focus-visible{outline:2px solid var(--ring)}' +
      '.grid{position:relative;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;margin:0;padding:0;list-style:none}' +
      '.p{display:flex;align-items:center;gap:12px;padding:12px;border-radius:max(6px,calc(var(--cr) - 8px));text-decoration:none;color:var(--ink);position:relative;' +
      'opacity:0;transform:translateY(6px);transition:background .2s,transform .25s cubic-bezier(.2,1.2,.4,1),opacity .25s}' +
      '.in .p{opacity:1;transform:none;transition-delay:calc(var(--i)*35ms + 40ms),calc(var(--i)*35ms + 40ms),calc(var(--i)*35ms + 40ms),0s}' +
      'a.p:hover{background:var(--hover);transform:translateY(-2px);transition-delay:0s}a.p:focus-visible{outline:2px solid var(--ring);outline-offset:-2px}' +
      '.tile{width:40px;height:40px;border-radius:max(4px,calc(var(--cr) - 12px));display:grid;place-items:center;flex:none;background:var(--hover);transition:transform .35s cubic-bezier(.3,1.6,.5,1)}' +
      'a.p:hover .tile{transform:rotate(-6deg) scale(1.06)}' +
      '.p b{display:block;font-size:14px;line-height:1.2;font-weight:700}.p small{display:block;font-size:12px;line-height:1.3;color:var(--muted);margin-top:2px}' +
      '.tile{background:color-mix(in srgb,var(--c) 12%,transparent)}a.p:hover{background:color-mix(in srgb,var(--c) 8%,transparent)}' +
      '.wide{grid-column:1/-1}' +
      '.cur{cursor:default;background:color-mix(in srgb,var(--c) 7%,transparent)}.cur small{color:var(--ink);font-weight:600}' +
      '.cur .tile{box-shadow:0 0 0 1.5px var(--c) inset}' +
      '.foot{position:relative;display:flex;justify-content:space-between;gap:8px;margin-top:8px;padding:12px 4px 4px;border-top:1px solid var(--line);font-size:12px}' +
      '.foot a{color:var(--muted);text-decoration:none;display:inline-flex;align-items:center;gap:6px;min-height:24px}.foot a:hover{color:var(--ink)}' +
      '@media (max-width:420px){.grid{grid-template-columns:minmax(0,1fr)}}';

    /* ---------- <tsoy-group> ---------- */
    function Group() { return Reflect.construct(HTMLElement, [], Group); }
    Group.prototype = Object.create(HTMLElement.prototype);
    Group.prototype.constructor = Group;
    Group.observedAttributes = ['theme', 'here', 'look', 'lang', 'name'];
    Group.prototype.connectedCallback = function () {
      themed.add(this); groups.add(this); this.toggleAttribute('data-dark', dark(this));
      if (!this._root) { this._root = this.attachShadow({ mode: 'open' }); this.render(); }
    };
    Group.prototype.disconnectedCallback = function () { themed.delete(this); groups.delete(this); this.close(true); };
    Group.prototype.attributeChangedCallback = function (n) {
      if (!this._root) return;
      if (n === 'theme') this.toggleAttribute('data-dark', dark(this)); else { this.close(true); this.render(); }
    };
    Group.prototype.render = function () {
      var self = this, t = T[lang(this)], look = this.getAttribute('look') || 'button', here = this.getAttribute('here') || '';
      var cid = 'tsoy-cloud-' + (++uid);
      var sk = skin(here);
      var inner = look === 'created' ? '<span class="pre">' + t.created + '</span>' + sk.mark(12) + '<b>TSOY</b>'
        : look === 'icon' ? sk.mark(14) : sk.mark(13) + '<b>TSOY</b>';
      var name = (this.getAttribute('name') || '').trim();
      var tiles = PROJECTS.map(function (p, i) {
        var mk = p.mark || p.id, s = SERVICES[mk] || SERVICES.tsoy, cur = p.id === here;
        var body = '<span class="tile">' + mark(mk, mk === 'xsatsu' ? 28 : 16, { label: false }) + '</span><span><b>' + esc(p.name || s.name) + '</b><small>' +
          (cur ? t.here : esc(p[t === T.en ? 'en' : 'ru'])) + '</small></span>';
        var st = ' style="--i:' + i + ';--c:' + s.stops[s.stops.length > 2 ? 1 : 0] + '"';
        var wide = PROJECTS.length % 2 && i === PROJECTS.length - 1 ? ' class="wide"' : '';
        return '<li' + wide + '>' + (cur ? '<span class="p cur" aria-current="page"' + st + '>' + body + '</span>' : '<a class="p" href="' + esc(p.url) + '"' + st + '>' + body + '</a>') + '</li>';
      }).join('');
      var trigger = look === 'logo'
        ? '<span class="anchor" part="anchor"><slot></slot><button class="more chip-btn" type="button" part="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="' + cid + '" aria-label="' + t.open + '">' +
          '<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></span>'
        : '<button class="chip chip-btn' + (look === 'icon' ? ' icon' : '') + '" type="button" part="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="' + cid + '"' +
          (look === 'icon' ? ' aria-label="' + t.open + '"' : '') + '>' + inner + '</button>';
      this._root.innerHTML = '<style>' + BASE + sk.css + CLOUD + '</style>' + trigger +
        '<div class="cloud" id="' + cid + '" part="cloud" role="dialog" aria-label="' + esc(t.group) + '"' + ('popover' in HTMLElement.prototype ? ' popover="manual"' : '') + '>' +
        '<div class="card"><i class="orb o1"></i><i class="orb o2"></i>' +
        '<div class="head">' + sk.mark(26) + '<div><h2>' + esc(greeting(t) + (name ? ', ' + name : '')) + '</h2><p>' + esc(t.group) + '</p></div>' +
        '<button class="x" type="button" aria-label="' + t.close + '">×</button></div>' +
        '<ul class="grid">' + tiles + '</ul>' +
        '<div class="foot"><a href="' + esc(ID_URL) + '">' + mark('tsoy-id', 10, { label: false }) + esc(t.id) + '</a><a href="' + esc(AUTHOR_URL) + '">' + esc(t.author) + ' ›</a></div>' +
        '</div></div>';
      this._btn = this._root.querySelector('.chip-btn');
      this._anchor = this._root.querySelector('.anchor') || this._btn;
      this._cloud = this._root.querySelector('.cloud');
      /* у лого наведение дольше: мышь часто проходит через него к меню */
      var delay = look === 'logo' ? 220 : 90;
      var timer;
      function later(fn, ms) { clearTimeout(timer); timer = setTimeout(fn, ms); }
      function mouse(e) { return e.pointerType === 'mouse'; }
      this._btn.addEventListener('click', function () { self._open ? self.close() : self.open(); });
      this._btn.addEventListener('keydown', function (e) { if (e.key === 'ArrowDown') { e.preventDefault(); self.open(true); } });
      [this._anchor, this._cloud].forEach(function (el) {
        el.addEventListener('pointerenter', function (e) { if (mouse(e)) later(function () { self.open(); }, self._open ? 0 : delay); });
        el.addEventListener('pointerleave', function (e) { if (mouse(e) && !self._pinned) later(function () { self.close(); }, 240); });
      });
      this._btn.addEventListener('pointerdown', function (e) { if (!mouse(e)) self._pinned = true; });
      this._root.querySelector('.x').addEventListener('click', function () { self.close(); self._btn.focus(); });
      this._cloud.addEventListener('keydown', function (e) { if (e.key === 'Escape') { self.close(); self._btn.focus(); } });
    };
    Group.prototype.open = function (focus) {
      if (this._open) return;
      var self = this, c = this._cloud;
      this._open = true; this._btn.setAttribute('aria-expanded', 'true');
      c.classList.add('show'); if (c.showPopover) c.showPopover();
      this.place();
      requestAnimationFrame(function () { requestAnimationFrame(function () { c.classList.add('in'); }); });
      if (focus) { var a = c.querySelector('a'); if (a) a.focus(); }
      this._away = function (e) { var p = e.composedPath ? e.composedPath() : []; if (p.indexOf(self) < 0 && p.indexOf(c) < 0) self.close(); };
      this._key = function (e) { if (e.key === 'Escape') self.close(); };
      this._move = function () { self.place(); };
      document.addEventListener('pointerdown', this._away, true);
      document.addEventListener('keydown', this._key);
      window.addEventListener('resize', this._move);
      window.addEventListener('scroll', this._move, true);
    };
    Group.prototype.close = function (now) {
      if (!this._open) return;
      var c = this._cloud;
      this._open = false; this._pinned = false;
      this._btn.setAttribute('aria-expanded', 'false');
      c.classList.remove('in');
      document.removeEventListener('pointerdown', this._away, true);
      document.removeEventListener('keydown', this._key);
      window.removeEventListener('resize', this._move);
      window.removeEventListener('scroll', this._move, true);
      var self = this;
      clearTimeout(this._hide);
      this._hide = setTimeout(function () { if (self._open) return; if (c.hidePopover && c.matches(':popover-open')) c.hidePopover(); c.classList.remove('show'); }, now ? 0 : 180);
    };
    /* Облако встаёт под кнопкой, а если снизу тесно — над ней. Края экрана держат по 8 px. */
    Group.prototype.place = function () {
      var b = (this._anchor || this._btn).getBoundingClientRect(), c = this._cloud, vw = document.documentElement.clientWidth, vh = window.innerHeight;
      var w = c.offsetWidth, h = c.offsetHeight, gap = 8;
      var below = vh - b.bottom >= h + gap + 8 || b.top < h + gap + 8;
      var top = below ? b.bottom + gap : b.top - gap - h;
      /* кнопка справа — облако растёт влево, от её правого края */
      var left = b.left + b.width / 2 > vw / 2 ? b.right - w : b.left;
      left = Math.min(Math.max(8, left), vw - w - 8);
      c.style.top = Math.max(8, top) + 'px'; c.style.left = left + 'px';
      c.style.setProperty('--dy', below ? '-8px' : '8px');
      c.style.setProperty('--ox', Math.round(b.left + b.width / 2 - left) + 'px');
      c.style.setProperty('--oy', below ? '0' : '100%');
    };

    /* ---------- <tsoy-badge> ---------- */
    var BADGES = {
      'powered-id': { svc: 'tsoy-id', url: function () { return ID_URL; }, key: 'powered' },
      'created':    { svc: 'tsoy', url: function () { return AUTHOR_URL; }, key: 'created' }
    };
    function Badge() { return Reflect.construct(HTMLElement, [], Badge); }
    Badge.prototype = Object.create(HTMLElement.prototype);
    Badge.prototype.constructor = Badge;
    Badge.observedAttributes = ['kind', 'theme', 'lang', 'href'];
    Badge.prototype.connectedCallback = function () { themed.add(this); this.toggleAttribute('data-dark', dark(this)); this.render(); };
    Badge.prototype.disconnectedCallback = function () { themed.delete(this); };
    Badge.prototype.attributeChangedCallback = function () { if (this.shadowRoot) { this.toggleAttribute('data-dark', dark(this)); this.render(); } };
    Badge.prototype.render = function () {
      var root = this.shadowRoot || this.attachShadow({ mode: 'open' });
      var k = BADGES[this.getAttribute('kind')] || BADGES['powered-id'], t = T[lang(this)], s = SERVICES[k.svc];
      root.innerHTML = '<style>' + BASE + skin(k.svc).css + '</style><a class="chip" part="badge" href="' + esc(this.getAttribute('href') || k.url()) + '">' +
        '<span class="pre">' + t[k.key] + '</span>' + mark(k.svc, 12, { label: false }) + '<b>' + esc(s.name) + '</b></a>';
    };

    /* ---------- <tsoy-mark> ---------- */
    function Mark() { return Reflect.construct(HTMLElement, [], Mark); }
    Mark.prototype = Object.create(HTMLElement.prototype);
    Mark.prototype.constructor = Mark;
    Mark.observedAttributes = ['service', 'size', 'solid'];
    Mark.prototype.connectedCallback = function () { this.render(); };
    Mark.prototype.attributeChangedCallback = function () { if (this.shadowRoot) this.render(); };
    Mark.prototype.render = function () {
      var root = this.shadowRoot || this.attachShadow({ mode: 'open' });
      root.innerHTML = '<style>:host{display:inline-block;line-height:0;vertical-align:middle}svg{display:block}</style>' +
        mark(this.getAttribute('service') || 'tsoy', this.getAttribute('size') || 32, { solid: this.hasAttribute('solid') });
    };

    if (window.customElements) {
      if (!customElements.get('tsoy-group')) customElements.define('tsoy-group', Group);
      if (!customElements.get('tsoy-badge')) customElements.define('tsoy-badge', Badge);
      if (!customElements.get('tsoy-mark')) customElements.define('tsoy-mark', Mark);
    }

    /* v1.1.0: слоты для сайтов, чей код не должен знать имён группы (SSO-движок публичный и нейтральный):
     * сайт ставит пустые <span data-group-slot="icon|button|created|powered"></span>, а проект берёт из
     * data-here у тега <script>. Виджет сам кладёт в слот нужный элемент. */
    var HERE = (SCRIPT && SCRIPT.getAttribute('data-here')) || '';
    function mountSlots() {
      var list = document.querySelectorAll('[data-group-slot]:not([data-group-mounted])');
      for (var i = 0; i < list.length; i++) {
        var slot = list[i], look = slot.getAttribute('data-group-slot'), el;
        if (look === 'powered') { el = document.createElement('tsoy-badge'); el.setAttribute('kind', 'powered-id'); }
        else { el = document.createElement('tsoy-group'); el.setAttribute('look', look || 'button'); }
        var here = slot.getAttribute('data-here') || HERE, ln = slot.getAttribute('lang'), nm = slot.getAttribute('data-name');
        if (here && look !== 'powered') el.setAttribute('here', here);
        if (ln) el.setAttribute('lang', ln);
        if (nm) el.setAttribute('name', nm);
        slot.setAttribute('data-group-mounted', '');
        slot.appendChild(el);
      }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountSlots); else mountSlots();
    loadConfig();

    /* Для страниц без разметки: TSOY.GroupButton({here:'tsoy-in'}) вернёт готовый элемент. */
    function make(tag) {
      return function (props) {
        var el = document.createElement(tag), p = props || {};
        Object.keys(p).forEach(function (k) { if (p[k] === true) el.setAttribute(k, ''); else if (p[k] != null && p[k] !== false) el.setAttribute(k, p[k]); });
        return el;
      };
    }
    window.TSOY = {
      version: VERSION, services: SERVICES, skin: skin, projects: PROJECTS, mark: mark, config: CONFIG_URL, applyConfig: applyConfig,
      mount: mountSlots, GroupButton: make('tsoy-group'), Badge: make('tsoy-badge'), Mark: make('tsoy-mark'), remote: REMOTE
    };
  }
})();
