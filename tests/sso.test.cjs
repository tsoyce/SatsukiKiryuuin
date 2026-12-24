// Вход через TSOY ID (OIDC) без интернета: node tests/sso.test.cjs
// Поднимает Студию на :8099 и поддельного провайдера (tests/fake-idp.php) на :8098. База — та же, что у api.test.cjs
// (XS_TEST_DSN / XS_TEST_USER / XS_TEST_PASSWORD), очищается перед тестом.
const {spawn, execFileSync} = require('child_process'), path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert'), crypto = require('crypto');
const root = path.join(__dirname, '..');
const RP = 'http://127.0.0.1:8099', IDP = 'http://127.0.0.1:8098';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-sso-'));
const env = {...process.env, XS_ENV: 'dev', XS_DB_DSN: process.env.XS_TEST_DSN || 'mysql:host=127.0.0.1;dbname=xsatsu_test;charset=utf8mb4', XS_DB_USER: process.env.XS_TEST_USER || 'xsatsu',
  XS_DB_PASSWORD: process.env.XS_TEST_PASSWORD ?? 'testpass', XS_STORAGE_DIR: tmp, XS_SETUP_TOKEN: 'setup-123', XS_COOKIE_SECURE: '0', XS_PUBLIC_ORIGIN: RP, XS_CONFIG: '/nonexistent',
  XS_SSO_ISSUER: IDP, FAKE_IDP_DIR: tmp, FAKE_RP: RP};
execFileSync('php', ['-r', `$p=new PDO(getenv('XS_DB_DSN'),getenv('XS_DB_USER'),getenv('XS_DB_PASSWORD'));$p->exec('SET FOREIGN_KEY_CHECKS=0');foreach($p->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN) as $t)$p->exec("DROP TABLE \`$t\`");`], {env});
execFileSync('php', [path.join(root, 'server/bin/migrate.php')], {env});
// Несколько обработчиков: проверка связи в админке обращается к самому сайту (манифест, приёмник событий)
const procs = [spawn('php', ['-S', '127.0.0.1:8099', '-t', path.join(root, 'app'), path.join(root, 'tools/dev-router.php')], {env: {...env, PHP_CLI_SERVER_WORKERS: '4'}, stdio: ['ignore', 'ignore', 'pipe']}),
  spawn('php', ['-S', '127.0.0.1:8098', path.join(root, 'tests/fake-idp.php')], {env, stdio: ['ignore', 'ignore', 'pipe']})];
let log = ''; procs.forEach(p => p.stderr.on('data', d => { log += d; }));

/* Браузер с cookie (несколько cookie, редиректы не следуем). */
class Browser {
  constructor() { this.jar = {}; this.csrf = ''; }
  cookies() { return Object.entries(this.jar).map(([k, v]) => k + '=' + v).join('; '); }
  async go(method, url, {body, headers = {}} = {}) {
    const h = {...headers, Origin: RP}; const c = this.cookies(); if (c) h.Cookie = c;
    if (this.csrf) h['X-XS-CSRF'] = this.csrf;
    const r = await fetch(url.startsWith('http') ? url : RP + url, {method, headers: h, body, redirect: 'manual'});
    for (const s of r.headers.getSetCookie()) { const [kv] = s.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (v === '' || /expires=Thu, 01 Jan 1970|Max-Age=0/i.test(s) && v === '') delete this.jar[k]; else if (/expires=([^;]+)/i.test(s) && new Date(s.match(/expires=([^;]+)/i)[1]) < new Date()) delete this.jar[k]; else this.jar[k] = v; }
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    if (data && typeof data === 'object' && data.csrf !== undefined) this.csrf = data.csrf || '';
    return {status: r.status, location: r.headers.get('location') || '', data};
  }
  api(method, route, body) { return this.go(method, '/api/index.php?r=' + route, body === undefined ? {} : {body: JSON.stringify(body), headers: {'Content-Type': 'application/json'}}); }
}
const b64u = s => Buffer.from(s).toString('base64url');
const ok = (r, status = 200) => { assert.strictEqual(r.status, status, JSON.stringify(r.data).slice(0, 300) + ' ' + r.location); return r.data; };

/* Полный вход: /sso/login.php → провайдер → /sso/callback.php. claims — что «скажет» провайдер. */
async function ssoLogin(br, claims, {back = '/', tamper} = {}) {
  const start = await br.go('GET', '/sso/login.php?back=' + encodeURIComponent(back));
  assert.strictEqual(start.status, 302, start.data);
  const auth = new URL(start.location);
  assert.strictEqual(auth.origin + auth.pathname, IDP + '/authorize');
  const q = auth.searchParams;
  assert.strictEqual(q.get('client_id'), 'xsatsu-test'); assert.strictEqual(q.get('code_challenge_method'), 'S256'); assert.strictEqual(q.get('redirect_uri'), RP + '/sso/callback.php');
  assert.ok(q.get('scope').split(' ').includes('roles'));
  const code = b64u(JSON.stringify({claims: {nonce: q.get('nonce'), ...claims}, challenge: q.get('code_challenge')}));
  let state = q.get('state');
  if (tamper === 'state') state = 'x' + state.slice(1);
  if (tamper === 'cookie') br.jar.xs_sso_state = 'other';
  if (tamper === 'nonce') return br.go('GET', '/sso/callback.php?' + new URLSearchParams({code: b64u(JSON.stringify({claims: {...claims, nonce: 'other'}, challenge: q.get('code_challenge')})), state, iss: IDP}));
  return br.go('GET', '/sso/callback.php?' + new URLSearchParams({code, state, iss: tamper === 'iss' ? 'https://evil.example' : IDP}));
}
const sign = async claims => (await (await fetch(IDP + '/sign', {method: 'POST', body: JSON.stringify(claims)})).json()).token;
const event = (token) => fetch(RP + '/sso/backchannel.php', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: 'event_token=' + encodeURIComponent(token)});
const errorOf = loc => new URL(loc, RP).searchParams.get('sso_error');

(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(RP + '/api/index.php?r=v1/health'); await fetch(IDP + '/jwks.json'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const admin = new Browser(), anon = new Browser();
  ok(await admin.api('POST', 'v1/auth/setup', {token: 'setup-123', login: 'admin', name: 'Артём', password: 'password1'}));
  ok(await admin.api('POST', 'v1/auth/logout'));
  admin.csrf = '';

  // Не настроено: кнопки нет, старт входа возвращает в Студию с объяснением
  let st = ok(await anon.api('GET', 'v1/auth/state'));
  assert.deepStrictEqual(st.sso, {enabled: false, name: 'TSOY ID', only: false});
  let r = await anon.go('GET', '/sso/login.php');
  assert.strictEqual(r.status, 302); assert.match(errorOf(r.location), /не настроен/);

  // Установка по ссылке: плохой билет, провайдер с чужим именем, хороший билет
  // 4.7: только администратор и только кнопкой (открыть ссылку мало); форма — с токеном сеанса
  const formPost = (br, body) => { const c = br.csrf; br.csrf = ''; return br.go('POST', '/sso/install.php', {body: new URLSearchParams(body).toString(), headers: {'Content-Type': 'application/x-www-form-urlencoded'}}).finally(() => { br.csrf = c; }); };
  r = await anon.go('GET', '/sso/install.php?ticket=good-ticket'); assert.strictEqual(r.status, 403); assert.match(r.data, /только администратор/);
  r = await formPost(anon, {ticket: 'good-ticket'}); assert.strictEqual(r.status, 403);
  ok(await admin.api('POST', 'v1/auth/login', {login: 'admin', password: 'password1'}));
  r = await admin.go('GET', '/sso/install.php?ticket=good-ticket'); assert.match(r.data, /Подключить сайт к/);
  assert.strictEqual(ok(await anon.api('GET', 'v1/auth/state')).sso.enabled, false, 'открыть ссылку — ещё не подключить');
  const token = r.data.match(/name="csrf" value="([^"]+)"/)[1];
  assert.strictEqual((await formPost(admin, {ticket: 'good-ticket'})).status, 403);
  r = await formPost(admin, {ticket: 'bad', csrf: token}); assert.match(r.data, /забрать не удалось/);
  r = await admin.go('GET', '/sso/install.php'); assert.match(r.data, /ссылку установки/);
  r = await formPost(admin, {ticket: RP + '/sso/install.php?ticket=good-ticket', csrf: token});
  ok(await admin.api('POST', 'v1/auth/logout')); admin.csrf = '';
  assert.match(r.data, /вход через TSOY ID включён/); assert.match(r.data, /Владелец установки/);
  st = ok(await anon.api('GET', 'v1/auth/state'));
  assert.deepStrictEqual(st.sso, {enabled: true, name: 'TSOY ID', only: false, clientId: 'xsatsu-test', script: IDP + '/assets/js/sso.js'});
  assert.strictEqual(ok(await anon.api('GET', 'v1/health')).sso, true);

  // Старт входа для sso.js — JSON вместо редиректа; чужой «back» — на главную
  r = await anon.go('POST', '/sso/login.php', {headers: {'X-Requested-With': 'sso.js'}});
  assert.ok(ok(r).authorize_url.startsWith(IDP + '/authorize?'));
  { // v4.10: окно входа шлёт back полем POST — после входа человек там, где был
    const w = new Browser();
    const s = await w.go('POST', '/sso/login.php', {headers: {'X-Requested-With': 'sso.js', 'Content-Type': 'application/x-www-form-urlencoded'}, body: 'back=' + encodeURIComponent('/#/mine')});
    const q = new URL(ok(s).authorize_url).searchParams;
    const code = b64u(JSON.stringify({claims: {nonce: q.get('nonce'), sub: 'win-1', preferred_username: 'window'}, challenge: q.get('code_challenge')}));
    r = await w.go('GET', '/sso/callback.php?' + new URLSearchParams({code, state: q.get('state'), iss: IDP}));
    assert.strictEqual(r.location, '/#/mine');
  }
  r = await ssoLogin(new Browser(), {sub: 'x1'}, {back: '//evil.example/'});
  assert.strictEqual(r.location, '/');

  // Владелец установки связывается с существующим администратором по логину, а не заводит второго
  r = await ssoLogin(admin, {sub: 'owner-sub', preferred_username: 'artyom', name: 'Артём Ц.', access_level: 95, roles: ['admin']}, {back: '/#/admin'});
  assert.strictEqual(r.status, 302); assert.strictEqual(r.location, '/#/admin');
  st = ok(await admin.api('GET', 'v1/auth/state'));
  assert.strictEqual(st.user.login, 'admin'); assert.strictEqual(st.user.role, 'admin'); assert.strictEqual(st.user.sso, true);
  // 4.13: билет для чата поддержки подписан секретом чата и говорит номер TSOY ID
  const chatKey = '0123456789abcdef01', chatSecret = 's'.repeat(64);
  ok(await admin.api('PUT', 'v1/admin/support', {chat: 'https://tajelo.ru/c/' + chatKey, secret: chatSecret}));
  const [th, tp, ts] = ok(await admin.api('GET', 'v1/support/ticket')).ticket.split('.');
  assert.strictEqual(ts, crypto.createHmac('sha256', chatSecret).update(th + '.' + tp).digest('base64url'));
  const said = JSON.parse(Buffer.from(tp, 'base64url'));
  assert.deepStrictEqual([said.aud, said.sub, said.name], [chatKey, 'owner-sub', st.user.name]);
  assert.ok(said.exp > Date.now() / 1000 && said.exp < Date.now() / 1000 + 900);

  // Новый человек: заводится с обычной ролью, логин свободный
  ok(await admin.api('POST', 'v1/admin/users', {login: 'maria', password: 'password2'}));
  const maria = new Browser();
  r = await ssoLogin(maria, {sub: 'u-2', sid: 'sid-maria', preferred_username: 'maria', email: 'Maria@example.com', email_verified: true, name: 'Мария', access_level: 20, roles: []});
  assert.strictEqual(r.location, '/');
  st = ok(await maria.api('GET', 'v1/auth/state'));
  assert.strictEqual(st.user.login, 'maria-2'); assert.strictEqual(st.user.role, 'user'); assert.strictEqual(st.user.email, 'maria@example.com');
  // Повторный вход — тот же пользователь (по sub)
  const maria2 = new Browser();
  await ssoLogin(maria2, {sub: 'u-2', sid: 'sid-maria-2', preferred_username: 'someone-else'});
  assert.strictEqual(ok(await maria2.api('GET', 'v1/auth/state')).user.login, 'maria-2');

  // Неподтверждённая почта не связывает с чужой учётной записью
  ok(await admin.api('POST', 'v1/admin/users', {login: 'olga', email: 'olga@example.com', password: 'password3'}));
  const fake = new Browser();
  await ssoLogin(fake, {sub: 'u-olga?', preferred_username: 'olga', email: 'olga@example.com', email_verified: false});
  assert.strictEqual(ok(await fake.api('GET', 'v1/auth/state')).user.login, 'olga-2');
  // Подтверждённая — связывает
  // и гасит прежний пароль и сеансы: учётную запись с чужой почтой мог завести другой человек
  const squatter = new Browser(); ok(await squatter.api('POST', 'v1/auth/login', {login: 'olga', password: 'password3'}));
  const olga = new Browser();
  r = await ssoLogin(olga, {sub: 'u-olga', email: 'olga@example.com', email_verified: true}, {back: '/#/mine'});
  assert.strictEqual(r.location, '/?sso_linked=1#/mine');
  assert.strictEqual(ok(await squatter.api('GET', 'v1/auth/state')).user, null);
  squatter.csrf = ''; ok(await squatter.api('POST', 'v1/auth/login', {login: 'olga', password: 'password3'}), 401);
  assert.strictEqual((await ssoLogin(new Browser(), {sub: 'u-olga'})).location, '/', 'второй вход — без сообщения');
  assert.strictEqual(ok(await olga.api('GET', 'v1/auth/state')).user.login, 'olga');

  // Почта, которая у сайта встречается дважды или уже связана с другим аккаунтом, не связывает
  ok(await admin.api('POST', 'v1/admin/users', {login: 'dup1', email: 'dup@example.com', password: 'password4'}));
  ok(await admin.api('POST', 'v1/admin/users', {login: 'dup2', email: 'dup@example.com', password: 'password4'}));
  const dup = new Browser(); await ssoLogin(dup, {sub: 'u-dup', preferred_username: 'dup', email: 'dup@example.com', email_verified: true});
  assert.strictEqual(ok(await dup.api('GET', 'v1/auth/state')).user.login, 'dup');
  const olgaTwin = new Browser(); await ssoLogin(olgaTwin, {sub: 'u-olga-2', preferred_username: 'olga2', email: 'olga@example.com', email_verified: true});
  assert.strictEqual(ok(await olgaTwin.api('GET', 'v1/auth/state')).user.login, 'olga2');

  // Администратор от провайдера (уровень 70) и снятие прав событием access.changed
  const boss = new Browser();
  await ssoLogin(boss, {sub: 'u-boss', preferred_username: 'boss', access_level: 70, access_tier: 'service_admin', roles: []});
  assert.strictEqual(ok(await boss.api('GET', 'v1/auth/state')).user.role, 'admin');
  assert.strictEqual((await event(await sign({sub: 'u-boss', events: {'access.changed': {roles: [], access_level: 20, access_tier: 'user'}}}))).status, 200);
  assert.strictEqual(ok(await boss.api('GET', 'v1/auth/state')).user.role, 'user');
  // Администратора, назначенного на сайте, вход через провайдера не разжалует (второй админ есть — дело не в «последнем»)
  ok(await admin.api('PATCH', 'v1/admin/users/' + ok(await admin.api('GET', 'v1/admin/users')).users.find(x => x.login === 'boss').id, {role: 'admin'}));
  await ssoLogin(new Browser(), {sub: 'owner-sub', access_level: 20, roles: []});
  assert.strictEqual(ok(await admin.api('GET', 'v1/auth/state')).user.role, 'admin');

  // Подмены: state, cookie другого браузера, iss другого провайдера
  for (const tamper of ['state', 'cookie', 'iss', 'nonce']) {
    r = await ssoLogin(new Browser(), {sub: 'u-9'}, {tamper});
    assert.strictEqual(r.status, 302); assert.ok(errorOf(r.location), tamper + ': ' + r.location);
  }
  // Отказ на стороне провайдера — просто «не вошёл»
  const quiet = new Browser(); const s0 = await quiet.go('GET', '/sso/login.php?back=/x');
  r = await quiet.go('GET', '/sso/callback.php?error=access_denied&state=' + new URL(s0.location).searchParams.get('state'));
  assert.strictEqual(r.location, '/x');

  // События: подпись чужим ключом не принимается
  const forged = (await sign({sub: 'u-2', events: {'user.blocked': {}}})).split('.'); forged[2] = forged[2].split('').reverse().join('');
  assert.strictEqual((await event(forged.join('.'))).status, 400);
  assert.ok(ok(await maria.api('GET', 'v1/auth/state')).user);
  // logout по sid гасит одну сессию
  assert.strictEqual((await event(await sign({sub: 'u-2', sid: 'sid-maria', events: {logout: {}}}))).status, 200);
  assert.strictEqual(ok(await maria.api('GET', 'v1/auth/state')).user, null);
  assert.ok(ok(await maria2.api('GET', 'v1/auth/state')).user);
  // user.blocked — все сессии и учётная запись; user.restored — обратно
  await event(await sign({sub: 'u-2', events: {'user.blocked': {}}}));
  assert.strictEqual(ok(await maria2.api('GET', 'v1/auth/state')).user, null);
  let u = ok(await admin.api('GET', 'v1/admin/users')).users.find(x => x.login === 'maria-2');
  assert.strictEqual(u.status, 'blocked'); assert.match(u.blockedReason, /TSOY ID/); assert.strictEqual(u.sso, true);
  await event(await sign({sub: 'u-2', events: {'user.restored': {}}}));
  u = ok(await admin.api('GET', 'v1/admin/users')).users.find(x => x.login === 'maria-2');
  assert.strictEqual(u.status, 'active');
  // Блокировку администратора сайта вход через провайдера не обходит
  ok(await admin.api('PATCH', 'v1/admin/users/' + u.id, {status: 'blocked', reason: 'спам'}));
  r = await ssoLogin(new Browser(), {sub: 'u-2'});
  assert.match(errorOf(r.location), /спам/);
  // user.updated — имя из профиля
  await event(await sign({sub: 'u-olga', events: {'user.updated': {fields: ['profile'], claims: {name: 'Ольга Новая'}}}}));
  assert.strictEqual(ok(await olga.api('GET', 'v1/auth/state')).user.name, 'Ольга Новая');

  // Выход: локальная сессия закрыта, Студия получает адрес выхода у провайдера
  const out = ok(await olga.api('POST', 'v1/auth/logout'));
  const lo = new URL(out.ssoLogout);
  assert.strictEqual(lo.origin + lo.pathname, IDP + '/logout'); assert.ok(lo.searchParams.get('id_token_hint')); assert.strictEqual(lo.searchParams.get('post_logout_redirect_uri'), RP + '/');
  assert.strictEqual(ok(await olga.api('GET', 'v1/auth/state')).user, null);
  // Вход по паролю — без адреса выхода у провайдера
  const local = new Browser(); ok(await local.api('POST', 'v1/auth/login', {login: 'admin', password: 'password1'}));
  assert.strictEqual(ok(await local.api('POST', 'v1/auth/logout')).ssoLogout, null);

  // Админка → «Вход через TSOY ID»: состояние без значения секрета, проверка связи, новый секрет, переустановка, отключение
  ok(await dup.api('GET', 'v1/admin/sso'), 403);
  const adm = ok(await admin.api('GET', 'v1/admin/sso'));
  assert.strictEqual(adm.enabled, true); assert.strictEqual(adm.source, 'install'); assert.strictEqual(adm.clientId, 'xsatsu-test');
  assert.deepStrictEqual(adm.secret, {set: true, length: 6}); assert.ok(!JSON.stringify(adm).includes('s3cret'));
  assert.strictEqual(adm.owner.login, 'admin'); assert.ok(adm.stats.linked >= 5);
  const chk = ok(await admin.api('POST', 'v1/admin/sso/check')).rows;
  const row = what => chk.find(x => x.what.startsWith(what)) || assert.fail('нет строки ' + what + ': ' + JSON.stringify(chk));
  for (const w of ['Реквизиты', 'Секрет клиента', 'Провайдер принимает секрет', 'Провайдер знает адрес возврата', 'Discovery', 'Часы', 'Ключи подписи', 'Манифест', 'Приёмник событий'])
    assert.strictEqual(row(w).state, 'ok', w + ': ' + JSON.stringify(row(w)));
  ok(await admin.api('PUT', 'v1/admin/sso/secret', {secret: 'wrong-secret'}), 422);
  await ssoLogin(new Browser(), {sub: 'u-after-wrong'}).then(r => assert.ok(!errorOf(r.location), 'неверный секрет не должен был сохраниться'));
  assert.strictEqual(ok(await admin.api('PUT', 'v1/admin/sso/secret', {secret: 's3cret'})).secret.length, 6);
  ok(await admin.api('POST', 'v1/admin/sso/install', {link: RP + '/sso/install.php?ticket=bad'}), 422);
  ok(await admin.api('POST', 'v1/admin/sso/install', {link: RP + '/sso/install.php?ticket=good-ticket'}));
  assert.strictEqual(ok(await admin.api('DELETE', 'v1/admin/sso')).enabled, false);
  assert.strictEqual(ok(await anon.api('GET', 'v1/auth/state')).sso.enabled, false);
  assert.strictEqual(row('Секрет').state, 'ok'); // прежний результат не тронут
  assert.strictEqual(ok(await admin.api('POST', 'v1/admin/sso/check')).rows.find(x => x.what === 'Реквизиты портала').state, 'fail');
  ok(await admin.api('POST', 'v1/admin/sso/install', {link: 'good-ticket'}));
  assert.strictEqual(ok(await anon.api('GET', 'v1/auth/state')).sso.enabled, true);

  // «Вход только через TSOY ID»: включает только тот, кто сам вошёл через провайдера; пароль — запасной вход админов
  ok(await admin.api('POST', 'v1/admin/users', {login: 'admin2', password: 'password5', role: 'admin'}));
  const admin2 = new Browser(); ok(await admin2.api('POST', 'v1/auth/login', {login: 'admin2', password: 'password5'}));
  ok(await admin2.api('PUT', 'v1/admin/sso/only', {on: true}), 422);
  assert.strictEqual(ok(await admin.api('PUT', 'v1/admin/sso/only', {on: true})).only, true);
  assert.deepStrictEqual(ok(await anon.api('GET', 'v1/auth/state')).sso, {enabled: true, name: 'TSOY ID', only: true, clientId: 'xsatsu-test', script: IDP + '/assets/js/sso.js'});
  r = await new Browser().api('POST', 'v1/auth/login', {login: 'maria', password: 'password2'});
  assert.strictEqual(r.status, 403); assert.strictEqual(r.data.ssoOnly, true);
  ok(await new Browser().api('POST', 'v1/auth/login', {login: 'maria', password: 'wrong-pass'}), 401); // неверный пароль — как обычно, без подсказки
  const fb = new Browser(); ok(await fb.api('POST', 'v1/auth/login', {login: 'admin2', password: 'password5'}));
  assert.ok(ok(await admin.api('GET', 'v1/admin/audit&action=login')).events.some(e => e.detail?.via === 'password-fallback'));
  const inv2 = ok(await admin.api('POST', 'v1/admin/invites', {note: 'sso-only'}));
  ok(await new Browser().api('POST', 'v1/auth/register', {invite: inv2.code, login: 'newbie', password: 'password6'}), 403);
  ok(await admin.api('POST', 'v1/admin/sso/install', {link: 'good-ticket'}));
  assert.strictEqual(ok(await admin.api('GET', 'v1/admin/sso')).only, true, 'переустановка не сбрасывает тумблер');
  await ssoLogin(new Browser(), {sub: 'u-only', preferred_username: 'only'}).then(r => assert.ok(!errorOf(r.location)));
  assert.strictEqual(ok(await admin.api('PUT', 'v1/admin/sso/only', {on: false})).only, false);
  ok(await new Browser().api('POST', 'v1/auth/login', {login: 'maria', password: 'password2'}));

  // Манифест портала
  const man = JSON.parse(fs.readFileSync(path.join(root, 'app/.well-known/sso-portal.json'), 'utf8'));
  assert.strictEqual(man.sso_portal, 1); assert.ok(man.roles.some(x => x.slug === 'admin'));

  console.log('Все проверки входа через TSOY ID пройдены.');
})().catch(e => { console.error(e); console.error(log.split('\n').filter(l => /error|warning|fatal/i.test(l)).slice(-20).join('\n')); process.exitCode = 1; })
  .finally(() => procs.forEach(p => p.kill()));
