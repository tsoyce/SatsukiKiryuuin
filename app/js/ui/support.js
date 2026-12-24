/* XSatsu Студия · чат поддержки (4.13): «Помощь» в меню аккаунта открывает чат Tajelo рамкой сбоку, проект остаётся на экране.
 * Только рамка, без чужого скрипта: он видел бы проекты. Рамка создаётся по нажатию; разговор с ней — сообщениями (postMessage),
 * кто пишет, подтверждает билет сервера (server/src/Support.php). */
(function (global) {
  'use strict';
  const XS = global.XS, UI = XS.UI, Api = XS.Api, I = (n, s = 16) => XS.Icons.icon(n, s);
  let box = null, frame = null, ready = false, open = false, who = null, late = 0;

  const chat = () => Api.available ? Api.state?.system?.supportChat || '' : '';
  const theme = () => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  // Адрес страницы без #/link/<ключ>: гостевая ссылка — это доступ к проекту, поддержке она не нужна.
  const page = () => ({url: location.origin + location.pathname, title: 'XSatsu Студия'});
  const tell = (type, data) => frame?.contentWindow?.postMessage({sitechat: type, ...data}, new URL(frame.src).origin);
  const userId = () => Api.user()?.id || 0;

  function build() {
    box = document.createElement('section');
    box.className = 'support'; box.hidden = true;
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Помощь');
    document.body.append(box);
    global.addEventListener('message', onMessage);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) show(false); });
    new MutationObserver(() => tell('theme', {theme: theme()})).observe(document.documentElement, {attributes: true, attributeFilter: ['data-theme']});
    global.visualViewport?.addEventListener('resize', fit);
    global.visualViewport?.addEventListener('scroll', fit);
  }
  // Телефон: окно на весь экран над клавиатурой, поле ввода не прячется под неё.
  function fit() {
    const v = global.visualViewport;
    if (!box || !v) return;
    box.style.setProperty('--vv-top', v.offsetTop + 'px');
    box.style.setProperty('--vv-high', v.height + 'px');
  }
  function drop() {
    clearTimeout(late);
    frame = null; ready = false; who = null;
    if (box) box.replaceChildren();
    dot(false);
  }
  function wait(text, button) {
    box.innerHTML = `<div class="support-wait"><p>${text}</p><button type="button" class="btn">${button}</button></div>`;
    box.querySelector('button').onclick = () => show(false);
  }
  function load() {
    drop();
    who = userId();
    wait('Открываем чат…', 'Закрыть');
    frame = document.createElement('iframe');
    frame.title = 'Помощь';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads');
    frame.src = chat();
    box.append(frame);
    late = setTimeout(() => { if (!ready) { drop(); wait('Чат сейчас недоступен', 'Закрыть'); } }, 10000);
  }
  async function onMessage(e) {
    if (!frame || e.source !== frame.contentWindow || e.origin !== new URL(frame.src).origin) return;
    const type = e.data?.sitechat, mine = frame;
    if (type === 'ready') {
      ready = true; clearTimeout(late);
      box.classList.add('ready');
      tell('init', {open, login: !Api.user(), theme: theme(), page: page()});
    } else if (type === 'ticket') {
      const r = Api.user() ? await Api.call('GET', 'v1/support/ticket').catch(() => null) : null;
      if (frame === mine) tell('ticket', {ticket: r?.ticket || ''});
    } else if (type === 'close') show(false);
    else if (type === 'login') { show(false); UI.Account.authDialog('login'); }
    else if (type === 'state') dot(!open && e.data.unread > 0);
  }
  // Ответ пришёл, пока окно закрыто: точка на кнопке аккаунта и в меню.
  function dot(on) { document.querySelectorAll('[data-account]').forEach(b => b.classList.toggle('has-answer', on)); }

  function show(on) {
    if (!box) build();
    if (on && !chat()) return;
    if (on && (!frame || who !== userId())) { box.classList.remove('ready'); load(); }
    open = on; box.hidden = !on;
    fit();
    document.documentElement.classList.toggle('support-open', on);
    if (on) dot(false);
    if (ready) tell(on ? 'open' : 'close', {page: page(), theme: theme()});
    if (!on) [...document.querySelectorAll('[data-account]')].find(b => b.offsetParent)?.focus({preventScroll: true});
  }
  // Вошёл другой человек или вышли — чужой разговор не показываем.
  function sync() { if (frame && who !== userId()) { drop(); if (open) show(false); } }

  /* Что вставили в админке: скрипт, рамка или адрес → адрес чата; не узнали — как есть, сервер ответит ошибкой. */
  function parse(text) {
    const t = String(text || '').trim(), m = /tajelo\.ru\/c\/([0-9a-f]{18})(?![0-9a-f])/.exec(t) || /data-chat="([0-9a-f]{18})"/.exec(t);
    return m ? 'https://tajelo.ru/c/' + m[1] : t;
  }
  UI.Support = {open: () => show(true), available: () => !!chat(), sync, parse};
})(window);
