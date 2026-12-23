/* XSatsu Студия · движение: вход экранов, закрытие окон с анимацией, плавная смена темы, очередь карточек.
 * Стили — css/motion.css. Всё отключается системным «уменьшить движение» или «Настройки → Анимации». */
(function (global) {
  'use strict';
  const XS = global.XS, UI = XS.UI;
  const root = document.documentElement;
  const mq = global.matchMedia ? global.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function reduced() {
    const m = root.dataset.motion;
    return m === 'off' || (m !== 'on' && !!mq?.matches);
  }
  /* Перезапуск CSS-анимации: снять класс, дождаться кадра, поставить; снять после окончания. */
  function play(el, cls, ms = 700) {
    if (!el || reduced()) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(el['_t_' + cls]);
    el['_t_' + cls] = setTimeout(() => el.classList.remove(cls), ms);
  }
  const screen = el => play(el, 'screen-in', 900);
  const flip = el => play(el, 'flip', 300);

  /* Окна закрываются с анимацией: close() ждёт конца dlg-out, повторный showModal() её отменяет. */
  function patchDialogs() {
    const P = global.HTMLDialogElement?.prototype;
    if (!P || P._xsPatched) return;
    const nativeClose = P.close, nativeShowModal = P.showModal, nativeShow = P.show;
    P.close = function (value) {
      if (!this.open || reduced() || this.dataset.closing !== undefined) return nativeClose.call(this, value);
      this.dataset.closing = '';
      const done = e => {
        if (e && e.target !== this) return;
        if (this.dataset.closing === undefined) return;
        this.removeEventListener('animationend', done);
        delete this.dataset.closing;
        nativeClose.call(this, value);
      };
      this.addEventListener('animationend', done);
      setTimeout(done, 220);
    };
    P.showModal = function () {
      if (this.dataset.closing !== undefined) { delete this.dataset.closing; return; }
      return nativeShowModal.call(this);
    };
    P.show = function () {
      if (this.dataset.closing !== undefined) { delete this.dataset.closing; return; }
      return nativeShow.call(this);
    };
    P._xsPatched = true;
  }

  /* Порядковый номер карточек — для очереди появления (animation-delay в CSS). */
  function indexChildren(grid) {
    let i = 0;
    for (const el of grid.children) el.style.setProperty('--i', Math.min(i++, 16));
  }

  /* Смена темы кругом от места нажатия (стили — motion.css, .theme-vt). apply меняет data-theme.
   * Вид не меняется («как в системе» ↔ та же тема), анимации выключены или браузер не умеет — просто apply(). */
  const looksDark = () => root.dataset.theme === 'dark' || (root.dataset.theme !== 'light' && !!global.matchMedia?.('(prefers-color-scheme: dark)').matches);
  let themeRun = 0;
  function theme(apply, from) {
    const was = root.dataset.theme, wasDark = looksDark();
    apply();
    if (looksDark() === wasDark || reduced() || !document.startViewTransition) return;
    // снимок «до» браузер делает позже: возвращаем прежнюю тему, новую ставит сам переход
    if (was === undefined) delete root.dataset.theme; else root.dataset.theme = was;
    const r = from.getBoundingClientRect?.() || from, x = r.left + r.width / 2, y = r.top + r.height / 2;
    root.style.setProperty('--vt-x', x + 'px');
    root.style.setProperty('--vt-y', y + 'px');
    root.style.setProperty('--vt-r', Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))) + 'px');
    root.classList.add('theme-vt');
    const run = ++themeRun, done = () => { if (run === themeRun) root.classList.remove('theme-vt'); }; // новый круг обрывает прошлый
    document.startViewTransition(apply).finished.then(done, done);
  }

  /* Смена темы без круга — на полсекунды включаем плавный переход цветов. */
  function watchTheme() {
    let last = root.dataset.theme || '';
    new MutationObserver(() => {
      const now = root.dataset.theme || '';
      if (now === last) return;
      last = now;
      if (reduced() || root.classList.contains('theme-vt')) return;
      root.classList.add('theme-anim');
      clearTimeout(watchTheme.t);
      watchTheme.t = setTimeout(() => root.classList.remove('theme-anim'), 450);
    }).observe(root, {attributes: true, attributeFilter: ['data-theme']});
  }

  /* Заглушки карточек, пока список проектов идёт с сервера. */
  function skeleton(grid, n = 4) {
    grid.innerHTML = Array.from({length: n}, () => '<div class="skeleton" aria-hidden="true"><div class="sk thumb"></div><div class="sk line"></div><div class="sk line short"></div></div>').join('');
    grid.dataset.loading = '1';
  }
  function revealCards(grid) {
    if (grid.dataset.loading) { delete grid.dataset.loading; indexChildren(grid); play(grid, 'cards-in', 900); }
  }

  function init() {
    watchTheme();
    for (const id of ['presetGrid', 'projectGrid']) {
      const g = document.getElementById(id);
      if (g) new MutationObserver(() => indexChildren(g)).observe(g, {childList: true});
    }
  }

  patchDialogs();
  UI.Motion = {init, reduced, play, screen, flip, theme, skeleton, revealCards};
})(typeof window !== 'undefined' ? window : globalThis);
