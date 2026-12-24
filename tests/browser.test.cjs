// Проверка Студии в браузере: node tests/browser.test.cjs — собранный сайт, компьютер (1440) и телефон (iPhone 13, 390).
// Нужны PHP, MariaDB (база — как в api.test.cjs, очищается) и playwright с Chromium.
// Проходит путь человека: шаблон → имена → сохранение → выгрузка → печать → логотип → список → «Назад», анкета гостя,
// управление, работа без сети. При ошибке снимок экрана — в tests/out/browser-*.png.
const {chromium, devices} = require('playwright');
const {spawn, execFileSync} = require('child_process'), path = require('path'), fs = require('fs'), os = require('os'), assert = require('assert');
const {build} = require('../tools/build.cjs');
const root = path.join(__dirname, '..'), PORT = 8098, BASE = `http://127.0.0.1:${PORT}/`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xs-browser-')), site = path.join(tmp, 'site'), out = path.join(__dirname, 'out');
fs.mkdirSync(out, {recursive: true}); fs.mkdirSync(path.join(tmp, 'storage'));
build(path.join(root, 'app'), site);
const env = {...process.env, XS_ENV: 'dev', XS_DB_DSN: process.env.XS_TEST_DSN || 'mysql:host=127.0.0.1;dbname=xsatsu_test;charset=utf8mb4', XS_DB_USER: process.env.XS_TEST_USER || 'xsatsu',
  XS_DB_PASSWORD: process.env.XS_TEST_PASSWORD ?? 'testpass', XS_STORAGE_DIR: path.join(tmp, 'storage'), XS_SETUP_TOKEN: 'setup-123', XS_COOKIE_SECURE: '0', XS_PUBLIC_ORIGIN: BASE.slice(0, -1), XS_CONFIG: '/nonexistent', PHP_CLI_SERVER_WORKERS: '4'};
execFileSync('php', ['-r', `$p=new PDO(getenv('XS_DB_DSN'),getenv('XS_DB_USER'),getenv('XS_DB_PASSWORD'));$p->exec('SET FOREIGN_KEY_CHECKS=0');foreach($p->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN) as $t)$p->exec("DROP TABLE \`$t\`");`], {env});
execFileSync('php', [path.join(root, 'server/bin/migrate.php')], {env});
const srv = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', site, path.join(root, 'tools/dev-router.php')], {env, stdio: 'ignore'});

const PROFILES = {
  'компьютер': {viewport: {width: 1440, height: 900}},
  'телефон': {...devices['iPhone 13'], defaultBrowserType: undefined}
};

async function openPage(browser, profile, errors) {
  const ctx = await browser.newContext({locale: 'ru-RU', acceptDownloads: true, ...PROFILES[profile]});
  // Облако группы живёт на другом сайте: проверка от него не зависит (в Студии есть запасная копия).
  await ctx.route(u => new URL(u).origin !== BASE.slice(0, -1), r => r.abort());
  const watch = p => {
    p.on('pageerror', e => errors.push('ошибка скрипта: ' + e.message));
    p.on('console', m => { if (m.type() === 'error' && !/net::ERR_(FAILED|INTERNET_DISCONNECTED)/.test(m.text())) errors.push(m.text().slice(0, 200)); });
    p.on('dialog', d => d.accept());
  };
  ctx.on('page', watch);
  return ctx.newPage();
}
const api = (p, method, route, body) => p.evaluate(([m, r, b]) => XS.Api.call(m, r, b), [method, route, body]);
const libs = p => p.evaluate(() => ({pdf: !!window.PDFLib, font: !!window.fontkit, pdfjs: !!window.pdfjsLib, admin: !!XS.UI.Admin}));
/* Ждём до 2 с: панели въезжают с краю, и на долю секунды страница шире экрана. */
const noOverflow = async (p, where) => {
  let x = 0;
  for (let i = 0; i < 20; i++) { x = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (x <= 0) return; await p.waitForTimeout(100); }
  assert.fail(where + ': страница шире экрана на ' + x + ' px');
};
const start = async (p, url = BASE) => {
  await p.goto(url); await p.waitForFunction(() => window.XS?.UI?.Home && !document.getElementById('home').hidden);
};

async function walk(browser, profile, login) {
  const errors = [], phone = profile === 'телефон';
  let p = await openPage(browser, profile, errors), step = '';
  const at = s => { step = s; };
  try {
    at('главная');
    await start(p);
    await p.waitForTimeout(900); assert.ok(!await p.evaluate(() => whatsNewDialog.open), '«Что нового» показали новичку');
    assert.deepStrictEqual(await libs(p), {pdf: false, font: false, pdfjs: false, admin: false}, 'на главной тяжёлые библиотеки не нужны');
    await noOverflow(p, step);
    await api(p, 'POST', 'v1/auth/login', {login, password: 'password1'});
    await p.reload(); await p.waitForSelector('.preset');

    at('смена темы кругом');
    await p.evaluate(() => {
      window.__vt = []; const start = document.startViewTransition.bind(document);
      document.startViewTransition = fn => {
        const t = start(fn);
        t.ready.then(() => __vt.push(document.getAnimations().some(a => a.animationName === 'theme-reveal')), () => {});
        return t;
      };
    });
    const theme = () => p.evaluate(() => ({attr: document.documentElement.dataset.theme, pref: XS.UI.Prefs.get('theme'), circles: __vt.filter(Boolean).length, busy: document.documentElement.classList.contains('theme-vt')}));
    const settled = () => p.waitForFunction(() => !document.documentElement.classList.contains('theme-vt'));
    const toggle = async () => { await p.locator('#home [data-account]:visible').first().click(); await p.click('#accountMenu [data-a="theme"]'); };
    await toggle(); await p.waitForFunction(() => __vt.length === 1); await settled();
    assert.deepStrictEqual(await theme(), {attr: 'dark', pref: 'dark', circles: 1, busy: false});
    await toggle(); await p.waitForFunction(() => __vt.length === 2); await settled();
    assert.deepStrictEqual(await theme(), {attr: 'light', pref: 'light', circles: 2, busy: false});
    await p.evaluate(() => XS.UI.Prefs.set({theme: 'auto'}, {from: document.body})); // система светлая — вид тот же, круга нет
    assert.deepStrictEqual(await theme(), {attr: undefined, pref: 'auto', circles: 2, busy: false});
    await p.evaluate(() => { XS.UI.Prefs.set({motion: 'off'}); XS.UI.Prefs.set({theme: 'dark'}, {from: document.body}); }); // анимации выключены
    assert.deepStrictEqual(await theme(), {attr: 'dark', pref: 'dark', circles: 2, busy: false});
    await p.evaluate(() => XS.UI.Prefs.set({theme: 'auto', motion: 'auto'}));

    at('шаблон → редактор');
    await p.locator('.preset').nth(1).click();
    await p.waitForSelector('#editor:not([hidden])'); await p.waitForFunction(() => /^#\/doc\//.test(location.hash));
    const title = 'Проверка ' + login;
    await p.fill('#docTitle', title);
    await noOverflow(p, step);
    if (phone) { // «⋯ → Аккаунт»: меню с темой закрывалось тем же нажатием и вставало за край экрана
      await p.click('#projectMenuBtn'); await p.click('[data-account-item]'); await p.waitForSelector('#accountMenu:not([hidden])');
      const box = await p.locator('#accountMenu').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 390, 'меню за краем экрана: ' + JSON.stringify(box));
      await p.keyboard.press('Escape'); await p.mouse.click(195, 400);
    }

    at('запись и сохранение');
    await p.evaluate(() => XS.UI.edit(d => { d.data.rows = []; XS.Model.addRow(d, {'ФИО': 'Иванов Иван Иванович'}); XS.Model.addRow(d, {'ФИО': 'Петрова Анна Сергеевна'}); }));
    await p.waitForFunction(() => /сохранено/i.test(document.getElementById('saveState').textContent), null, {timeout: 15000});

    at('выгрузка');
    await p.click('#exportBtn'); await p.waitForSelector('#exportDialog[open]'); await noOverflow(p, step);
    const [file] = await Promise.all([p.waitForEvent('download', {timeout: 30000}), p.click('#exportGo')]);
    assert.ok(/\.(zip|pdf)$/.test(file.suggestedFilename()), file.suggestedFilename());
    assert.ok(fs.statSync(await file.path()).size > 3000, 'файл выгрузки пустой');
    assert.strictEqual((await libs(p)).pdf, true);

    at('PDF как фон');
    const pdf = path.join(tmp, login + '.pdf');
    fs.writeFileSync(pdf, Buffer.from(await p.evaluate(async () => {
      const r = await XS.Export.run(XS.UI.S.doc, {...XS.Model.defaultOutput('custom'), packaging: 'single'});
      return [...new Uint8Array(await r.blob.arrayBuffer())];
    })));
    const size = await p.evaluate(async bytes => {
      const a = await XS.Assets.fromFile(new File([new Uint8Array(bytes)], 'фон.pdf', {type: 'application/pdf'}));
      const c = await XS.Assets.pdfRaster({...a, id: 't'}, 1, 300); return [c.width, c.height];
    }, [...fs.readFileSync(pdf)]);
    assert.ok(size[0] > 200 && size[1] > 50, 'страница PDF не нарисовалась');

    at('логотип → главная → снова проект');
    await p.click('#backHome'); await p.waitForSelector('#home:not([hidden])');
    const card = p.locator('#projectGrid [data-open]', {hasText: title});
    await card.first().click(); await p.waitForSelector('#editor:not([hidden])');
    assert.strictEqual(await p.inputValue('#docTitle'), title);
    assert.strictEqual(await p.evaluate(() => XS.UI.S.doc.data.rows.length), 2, 'записи не сохранились');

    at('«Назад» и «Вперёд» браузера');
    await p.goBack(); await p.waitForSelector('#home:not([hidden])'); assert.ok(!/#\/doc\//.test(p.url()), p.url());
    await p.goForward(); await p.waitForFunction(t => !document.getElementById('editor').hidden && document.getElementById('docTitle').value === t, title);
    await p.evaluate(() => XS.UI.ExportDialog.open()); await p.waitForSelector('#exportDialog[open]');
    await p.goBack(); await p.waitForSelector('#home:not([hidden])'); await p.waitForFunction(() => !document.querySelector('dialog[open]'));
    const depth = await p.evaluate(() => history.length); // лого возвращает по истории, а не копит записи
    for (let i = 0; i < 2; i++) { await card.first().click(); await p.waitForSelector('#editor:not([hidden])'); await p.click('#backHome'); await p.waitForSelector('#home:not([hidden])'); }
    assert.strictEqual(await p.evaluate(() => history.length), depth);
    await p.waitForSelector('#projectGrid .project');
    assert.ok(await p.evaluate(() => projectGrid.getBoundingClientRect().top + scrollY < innerHeight / 2 && projectGrid.getBoundingClientRect().top < presetGrid.getBoundingClientRect().top), 'проекты ниже первого экрана');
    await card.first().click(); await p.waitForSelector('#editor:not([hidden])');

    at('прямая ссылка на проект');
    const url = p.url(); await p.goto('about:blank'); await p.goto(url);
    await p.waitForFunction(t => document.getElementById('docTitle').value === t, title);

    at('анкета гостя');
    const pid = await p.evaluate(() => XS.UI.S.doc.id);
    const {token} = await api(p, 'POST', `v1/projects/${pid}/forms`, {title: 'Регистрация', fields: [{column: 'ФИО', required: true}, {column: 'Email', type: 'email'}]});
    const guest = await openPage(browser, profile, errors);
    await guest.goto(BASE + '#/form/' + token); await guest.waitForSelector('.guest-form');
    await noOverflow(guest, step);
    await guest.click('.guest-form button[type=submit]'); await guest.waitForSelector('.form-error:not([hidden])');
    await guest.locator('.guest-form [data-col="ФИО"] input').fill('Гостева Анна');
    await guest.click('.guest-form button[type=submit]'); await guest.waitForSelector('.consent.invalid');
    await guest.check('.consent input');
    await guest.click('.guest-form button[type=submit]'); await guest.waitForSelector('.guest-form', {state: 'detached'});
    await guest.context().close();
    assert.strictEqual((await api(p, 'GET', `v1/projects/${pid}/forms`)).forms[0].pending, 1);

    at('управление');
    await p.click('#backHome'); await p.waitForSelector('#home:not([hidden])');
    assert.strictEqual((await libs(p)).admin, false);
    await p.evaluate(() => { location.hash = '#/admin'; });
    await p.waitForSelector('#admin:not([hidden]) .adm-card, #admin:not([hidden]) .adm-grid2'); await noOverflow(p, step);
    if (phone) {
      await p.click('.adm-burger'); await p.click('.adm-nav a[data-sec=users]');
      await p.waitForSelector('#admin .adm-table tbody tr'); assert.ok(await p.evaluate(() => !admin.classList.contains('nav-open')), 'меню не закрылось');
      await p.waitForFunction(() => [...document.querySelectorAll('#admin .adm-table tbody tr:first-child td')].filter(td => td.dataset.label && td.offsetHeight).length >= 5);
    } else assert.ok(await p.evaluate(() => document.querySelector('.adm-main').clientWidth > innerWidth * .7), 'раздел сжат');
    at('помощь'); // чат подставной: проверяем, что рамка открывается, понимает «закрыть» и не живёт после выхода
    await p.context().route('https://tajelo.ru/**', r => r.fulfill({contentType: 'text/html', body: `<button onclick="parent.postMessage({sitechat: 'close'}, '*')">x</button><script>
      addEventListener('message', e => { if (e.data.sitechat === 'init') document.body.dataset.page = e.data.page.url; }); parent.postMessage({sitechat: 'ready'}, '*')</script>`}));
    await p.evaluate(() => { location.hash = '#/admin/settings'; });
    await p.fill('[name=supportChat]', '<script src="https://tajelo.ru/public/modules/sitechat/chat.js" data-chat="0123456789abcdef01" defer></' + 'script>');
    await p.click('.adm-settings .btn.primary'); await p.waitForFunction(() => XS.UI.Support.available());
    await p.evaluate(() => XS.UI.Support.open());
    const help = p.frameLocator('.support.ready iframe');
    assert.strictEqual(await help.locator('body[data-page]').getAttribute('data-page'), BASE, 'чату ушёл лишний адрес');
    await noOverflow(p, step);
    await help.locator('button').click(); await p.waitForSelector('.support', {state: 'hidden'});
    await api(p, 'PUT', 'v1/admin/support', {chat: ''});
    for (const s of ['users', 'projects', 'storage', 'library', 'settings', 'server', 'sso']) {
      at('управление: ' + s);
      await p.evaluate(x => { location.hash = '#/admin/' + x; }, s);
      await p.waitForFunction(() => !document.querySelector('#admin .adm-loading')); await p.waitForTimeout(400);
      assert.strictEqual(await p.locator('#admin .adm-error').count(), 0, 'раздел не открылся');
      await noOverflow(p, step);
    }
    at('«Назад» из управления');
    await p.goBack(); await p.waitForFunction(() => location.hash === '#/admin/server');
    await p.evaluate(() => { location.hash = '#/'; });
    await p.waitForSelector('#home:not([hidden])'); assert.ok(await p.locator('#admin').isHidden(), 'управление не закрылось');
    await p.context().close();

    at('«Что нового» прежнему пользователю');
    p = await openPage(browser, profile, errors);
    await start(p); await p.evaluate(() => { localStorage.clear(); localStorage.setItem('xs-seen-version', '4.9'); }); await p.reload();
    await p.waitForSelector('#whatsNewDialog[open]'); assert.deepStrictEqual(await p.locator('.wn-ver').allTextContents(), ['4.11', '4.10', '4.9'], 'не всё новое или показали и старое');
    // видевшему 4.10 — только 4.11: один выпуск, без заголовков с номерами
    await p.evaluate(() => localStorage.setItem('xs-news-seen', '4.10.0')); await p.reload();
    await p.waitForSelector('#whatsNewDialog[open]'); assert.strictEqual(await p.locator('.wn-ver').count(), 0, 'показали и старое');
    await p.click('#whatsNewGo'); await p.reload(); await p.waitForTimeout(1200); assert.ok(!await p.evaluate(() => whatsNewDialog.open));
    await p.context().close();

    at('без сети');
    p = await openPage(browser, profile, errors);
    await start(p, BASE + '?sw=1');
    await p.waitForFunction(() => navigator.serviceWorker.controller, null, {timeout: 20000}); // установлен и ведёт страницу
    await p.waitForFunction(async () => {
      for (const k of await caches.keys()) if ((await (await caches.open(k)).keys()).filter(r => r.url.includes('/build/')).length >= 7) return true;
      return false;
    }, null, {timeout: 20000, polling: 300});
    await p.context().setOffline(true);
    await p.reload(); await p.waitForSelector('#home:not([hidden])');
    assert.deepStrictEqual(await p.evaluate(async () => { await XS.lib('pdf-lib'); await XS.lib('fontkit'); return [typeof PDFLib, typeof fontkit]; }), ['object', 'object'], 'без сети не собрать PDF');
    await p.context().close();

    assert.deepStrictEqual([...new Set(errors)], [], 'ошибки в консоли');
    console.log('OK  ' + profile);
  } catch (e) {
    await p.screenshot({path: path.join(out, 'browser-' + (phone ? 'phone' : 'desktop') + '.png')}).catch(() => {});
    e.message = profile + ', шаг «' + step + '»: ' + e.message + (errors.length ? '\n  консоль: ' + [...new Set(errors)].join('\n  ') : '');
    throw e;
  }
}

(async () => {
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + 'api/index.php?r=v1/health'); break; } catch (e) { await new Promise(r => setTimeout(r, 100)); } }
  const browser = await chromium.launch({env: {...process.env, LC_ALL: 'C.UTF-8'}}); // иначе Chromium теряет русские имена скачанных файлов
  try {
    const setup = await openPage(browser, 'компьютер', []);
    await start(setup);
    await api(setup, 'POST', 'v1/auth/setup', {token: 'setup-123', login: 'desk', password: 'password1'});
    await setup.reload(); await setup.waitForFunction(() => window.XS?.Api?.user?.());
    await api(setup, 'POST', 'v1/admin/users', {login: 'phone', name: 'Телефон', role: 'admin', password: 'password1'});
    await setup.context().close();
    const done = await Promise.allSettled([walk(browser, 'компьютер', 'desk'), walk(browser, 'телефон', 'phone')]);
    for (const r of done) if (r.status === 'rejected') { console.error(process.env.DEBUG_STACK ? r.reason.stack : r.reason.message); process.exitCode = 1; }
    if (!process.exitCode) console.log('Все проверки в браузере пройдены.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { srv.kill(); fs.rmSync(tmp, {recursive: true, force: true}); });
