/* XSatsu Студия · админка → «Вход через TSOY ID» (мост): что настроено, проверка связи, переустановка по ссылке,
 * новый секрет (проверяется у провайдера до сохранения), отключение. Сервер — server/src/SsoAdmin.php. */
(function (global) {
  'use strict';
  const XS = global.XS, UI = XS.UI, A = UI.Admin, H = A.H, esc = H.esc, I = H.I;
  const MARK = {ok: ['check', 'good', 'есть'], warn: ['warn', 'warn', 'не всё'], fail: ['warn', 'bad', 'нет']};

  async function sso(ctx) {
    const s = await H.api('GET', 'v1/admin/sso');
    if (!ctx.alive()) return;
    A.badge('sso', s.enabled ? '' : '!', 'warn');
    const kv = rows => `<dl class="adm-kv">${rows.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
    const code = v => v ? `<code>${esc(v)}</code>` : '—';
    const managed = s.source === 'config';
    ctx.actions.innerHTML = s.enabled ? `<button class="btn primary" data-check>${I('check', 15)}Проверить связь</button>` : '';
    ctx.body.innerHTML = `${s.enabled ? '' : `<ul class="adm-warns"><li class="warn">${I('warn', 16)}<span>Вход через ${esc(s.name)} не установлен. В карточке портала в ${esc(s.name)} нажмите «Ссылка установки» и вставьте её ниже.</span></li></ul>`}
      ${s.enabled ? `<section class="adm-card ${s.only ? 'is-alert' : ''}"><h3>${I('user', 16)}Как входят на сайт</h3>
        <label class="adm-switch"><input type="checkbox" data-only ${s.only ? 'checked' : ''} ${managed ? 'disabled' : ''}><span class="sw"></span><span><b>Вход только через ${esc(s.name)}</b>
          <small class="muted">«Войти» ведёт сразу к ${esc(s.name)} — без окна, логина и пароля. Регистрация и приглашения — тоже через ${esc(s.name)}; вход по паролю выключен.${managed ? ' Задаётся в config.php: sso.only.' : ''}</small></span></label>
        <p class="muted small">Запасной вход, если ${esc(s.name)} недоступен: администраторы входят паролем по адресу <a href="#/login"><code>${esc(H.origin())}#/login</code></a>${s.localLogin ? ' (сейчас config.php разрешает пароль всем: sso.local_login)' : ''}. Пароля нет — его задаёт другой администратор («Пользователи → Временный пароль») или команда <code>bin/create-admin.php</code> на сервере.</p>
        ${!s.meLinked ? `<p class="note">Чтобы включить, сначала войдите в Студию через ${esc(s.name)} сами.</p>` : ''}
      </section>` : ''}
      <div class="adm-grid2">
        <section class="adm-card"><h3>${I('lock', 16)}Мост</h3>
          ${kv([['Провайдер', code(s.issuer)], ['Состояние', s.enabled ? H.chip('включён', 'good') + (managed ? ' ' + H.chip('из config.php', 'off') : '') : H.chip('не установлен', 'bad')],
            s.enabled ? ['Портал', esc(s.portalName || '—')] : null, s.enabled ? ['client_id', code(s.clientId)] : null,
            s.enabled ? ['Секрет клиента', s.secret?.set ? 'есть, ' + s.secret.length + ' знаков' : H.chip('нет', 'bad')] : null,
            s.enabled ? ['Адрес возврата', code(s.redirectUri)] : null, s.enabled ? ['После выхода', code(s.postLogoutUri)] : null,
            s.backchannelUri ? ['Приёмник событий', code(s.backchannelUri)] : null, s.enabled ? ['Области', code(s.scopes)] : null,
            s.installedAt ? ['Установлен', esc(H.date(s.installedAt))] : null, s.owner ? ['Владелец установки', esc(s.owner.login) + (s.owner.email ? ' · ' + esc(s.owner.email) : '')] : null])}
          <p class="muted small">Администратор Студии — слово «admin» портала или уровень от 70 в ${esc(s.name)}.${s.only ? '' : ' Вход по паролю остаётся.'}</p>
        </section>
        <section class="adm-card"><h3>${I('users', 16)}Люди</h3>
          ${kv([['Связаны с ' + esc(s.name), H.num(s.stats.linked)], ['Входов за 30 дней', H.num(s.stats.logins30)], ['Активных сеансов через мост', H.num(s.stats.sessions)],
            ['Админы от провайдера', H.num(s.stats.admins)], ['Отключены провайдером', s.stats.blocked ? H.chip(H.num(s.stats.blocked), 'warn') : '0']])}
          ${s.events.length ? `<h4>Последнее</h4><ul class="adm-evs">${s.events.map(H.eventLine).join('')}</ul>` : ''}
        </section>
      </div>
      <section class="adm-card adm-sso-check" hidden><h3>${I('check', 16)}Проверка связи</h3><table class="adm-table compact"><tbody></tbody></table></section>
      ${managed ? '' : `<div class="adm-grid2">
        <section class="adm-card"><h3>${I('link', 16)}${s.enabled ? 'Переустановить' : 'Установить'} по ссылке</h3>
          <form class="stack" data-install>${H.field('Ссылка установки', 'link', 'url', '', 'required placeholder="https://…/sso/install.php?ticket=…" autocomplete="off"', 'Живёт 30 минут. ' + esc(s.name) + ' при этом перевыпускает секрет; прежний принимается ещё сутки.')}
            <div class="dialog-actions"><span class="spacer"></span><button class="btn primary">${I('link', 15)}${s.enabled ? 'Переустановить' : 'Установить'}</button></div></form>
        </section>
        ${s.enabled ? `<section class="adm-card"><h3>${I('lock', 16)}Новый секрет клиента</h3>
          <form class="stack" data-secret>${H.field('client_secret', 'secret', 'password', '', 'required autocomplete="off"', 'После «Перевыпустить секрет» в карточке портала. Сначала проверяется у ' + esc(s.name) + ': неверный не сохранится.')}
            <div class="dialog-actions"><button type="button" class="btn danger" data-off>Отключить вход</button><span class="spacer"></span><button class="btn primary">Проверить и сохранить</button></div></form>
        </section>` : ''}
      </div>`}`;
    const check = UI.safe(async () => {
      const box = ctx.body.querySelector('.adm-sso-check');
      const r = await UI.busy('Проверяю связь…', () => H.api('POST', 'v1/admin/sso/check'));
      if (!ctx.alive()) return;
      box.hidden = false;
      box.querySelector('tbody').innerHTML = r.rows.map(x => { const [ic, kind, word] = MARK[x.state] || MARK.warn; return `<tr><td>${I(ic, 15)}</td><td>${esc(x.what)}</td><td>${H.chip(word, kind)}</td><td class="muted">${esc(x.detail)}</td></tr>`; }).join('');
      const bad = r.rows.filter(x => x.state === 'fail').length;
      UI.toast(bad ? 'Есть проблемы: ' + bad : 'Связь в порядке.', !!bad);
    });
    ctx.actions.querySelector('[data-check]')?.addEventListener('click', check);
    const only = ctx.body.querySelector('[data-only]');
    if (only) only.onchange = UI.safe(async () => {
      const on = only.checked;
      if (on && !await H.confirm('Включить вход только через ' + s.name + '? Кнопка «Войти» поведёт сразу туда, пароль останется только запасным входом администраторов (' + H.origin() + '#/login).', {ok: 'Включить'})) { only.checked = false; return; }
      try { await H.api('PUT', 'v1/admin/sso/only', {on}); } catch (e) { only.checked = !on; throw e; }
      await XS.Api.init(); UI.toast(on ? 'Теперь «Войти» ведёт сразу в ' + s.name + '.' : 'Вход по паролю снова доступен всем.'); ctx.reload();
    });
    const inst = ctx.body.querySelector('[data-install]');
    if (inst) inst.onsubmit = UI.safe(async e => { e.preventDefault(); await UI.busy('Забираю реквизиты…', () => H.api('POST', 'v1/admin/sso/install', H.form(inst))); UI.toast('Вход через ' + s.name + ' установлен.'); ctx.reload(); });
    const sec = ctx.body.querySelector('[data-secret]');
    if (sec) sec.onsubmit = UI.safe(async e => { e.preventDefault(); await UI.busy('Проверяю секрет…', () => H.api('PUT', 'v1/admin/sso/secret', H.form(sec))); UI.toast('Секрет принят и сохранён.'); ctx.reload(); });
    ctx.body.querySelector('[data-off]')?.addEventListener('click', UI.safe(async () => {
      if (!await H.confirm('Отключить вход через ' + s.name + '? Кнопка пропадёт, сеансы останутся. Связи людей сохранятся — после переустановки вход их узнает.', {ok: 'Отключить', danger: true})) return;
      await H.api('DELETE', 'v1/admin/sso'); UI.toast('Вход через ' + s.name + ' отключён.'); ctx.reload();
    }));
  }

  A.section({id: 'sso', title: 'Вход через TSOY ID', icon: 'lock', order: 85, sub: 'Мост с провайдером входа: реквизиты, проверка связи, секрет', render: sso});
})(typeof window !== 'undefined' ? window : globalThis);
