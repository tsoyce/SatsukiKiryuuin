# Выкладка XSatsu Студии с сервером

Студия — статический сайт (`app/`) + небольшой PHP-сервер (`server/`) для аккаунтов и проектов в MariaDB.
Без сервера Студия тоже работает: проекты хранятся в браузере.

## Как устроено на o.utmns.ru

```
/home/tsoy/sites/o.utmns.ru/        web-root (nginx): содержимое app/ + api/index.php и sso/*.php (по 3 строки, подключают сервер)
/home/tsoy/xsatsu/config.php        настройки: пароль базы, код установки (не в git, права 640)
/home/tsoy/xsatsu/server/           код сервера: src/, public/, migrations/, bin/
/home/tsoy/xsatsu/prev/             прошлая версия сайта и сервера для отката
/home/tsoy/xsatsu/storage/assets/   файлы проектов по SHA-256 (фоны, картинки, шрифты)
/home/tsoy/xsatsu/storage/backups/  резервные копии (bin/backup.php, 14 дней)
/home/tsoy/xsatsu/storage/font-cache/  кэш шрифтов Google Fonts (до 400 МБ, можно удалить в любой момент)
База: MariaDB, база xsatsu, пользователь xsatsu@localhost (права только на эту базу)
```

Для каталога Google Fonts в редакторе серверу нужен исходящий HTTPS к `fonts.googleapis.com` и `fonts.gstatic.com`
(PHP: расширение curl или `allow_url_fopen`). Без него Студия работает, но добавлять шрифты можно только файлом.

Код сервера и секреты лежат вне web-root, наружу открыт только `api/index.php`.

## Установка и обновление

Одна команда от root на сервере (ключ — на ноутбуке):

```bash
ssh root@45.131.40.141 'curl -fsSL https://raw.githubusercontent.com/tsoyce/SatsukiKiryuuin/<коммит>/tools/deploy/server-install.sh | bash -s <коммит> --with-cron'
```

Скрипт `tools/deploy/server-install.sh`:

1. Находит PHP 8.4 (CLI) из BrainyCP и проверяет `pdo_mysql`.
2. Первый раз создаёт базу и пользователя MariaDB (случайный пароль), `config.php` и **код установки** — печатает его.
3. Выкладывает код скриптом `tools/deploy/xsatsu-deploy.sh` (он же работает при автовыкладке): копия базы и файлов →
   миграции → новый код на место старого → проверка живого сайта. Не ответил нужной версией — прошлая возвращается сама.
4. С `--with-cron` — задачи для tsoy: резервная копия в 03:15, обслуживание в 04:30.
5. С `--deploy-key "ssh-ed25519 …"` — включает автовыкладку (ниже).

Настройки nginx, BrainyCP и PHP скрипт не меняет.

### Автовыкладка

Слияние в `main` с зелёным CI само уезжает на сервер (`.github/workflows/deploy.yml`), если версия в `server/src/App.php`
новее той, что на сайте: **нет новой версии — нет выкладки**. Сайт собирается в GitHub Actions (`tools/build.cjs`):
скрипты и стили склеены, PDF, шрифты и админка грузятся по надобности. Руками выкладывается несобранный `app/` — он тоже рабочий.

Включить один раз:

1. Сделать пару ключей: `ssh-keygen -t ed25519 -N '' -C xsatsu-deploy -f xsatsu-deploy`.
2. На сервере: `server-install.sh <коммит> --with-cron --deploy-key "$(cat xsatsu-deploy.pub)"`. Ключ прописывается
   с принудительной командой и `restrict`: им можно только `check`, `deploy X.Y.Z` и `rollback`.
3. В GitHub, Settings → Environments → production: `DEPLOY_SSH_KEY` (закрытый ключ), `DEPLOY_TARGET` (`пользователь@сервер`),
   `DEPLOY_KNOWN_HOSTS` (`ssh-keyscan -t ed25519 <сервер>`). Закрытый ключ после этого удалить.

Без секретов прогон «Выкладка» ничего не делает. Правка самого `xsatsu-deploy.sh` попадает на сервер только через пункт 2:
ключ GitHub заменить его не может.

### Откат

GitHub → Actions → «Выкладка» → Run workflow → «откатить», или на сервере `xsatsu-deploy rollback`. Возвращается код прошлой
версии (`/home/tsoy/xsatsu/prev/`), повторный откат ведёт обратно. Базу откат не трогает: миграции только добавляют.
Копия базы перед каждой выкладкой — в `storage/backups/`.

### Создание базы вручную (если нужно)

```sql
CREATE DATABASE xsatsu CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'xsatsu'@'localhost' IDENTIFIED BY '<пароль>';
GRANT ALL PRIVILEGES ON xsatsu.* TO 'xsatsu'@'localhost';
```

Потом `config.php` по образцу `server/config/config.example.php` и `php84 server/bin/migrate.php`.

## Первый вход

1. Откройте https://o.utmns.ru — Студия предложит создать администратора.
2. Введите код установки (его напечатал скрипт, он же в `config.php`, ключ `setup_token`), логин и пароль.
3. «Настройки → Пользователи»: добавьте коллег или создайте коды приглашений. «Настройки → Сайт»: регистрация, корзина, объявление.
4. На главной «В этом браузере → Перенести все в аккаунт» — старые проекты из браузера переедут на сервер.

Другой путь создать администратора: `XS_CONFIG=/home/tsoy/xsatsu/config.php php84 /home/tsoy/xsatsu/server/bin/create-admin.php <логин>`.

## Вход через TSOY ID

Студия — портал TSOY ID (`https://id.tsoy.my`, ключ `sso.issuer` в `config.php`; по умолчанию он и есть).
Подключение — без правки файлов на сервере:

1. В TSOY ID: «Порталы» → новый портал, адрес `https://o.utmns.ru`. Адреса по умолчанию подходят:
   возврат `https://o.utmns.ru/sso/callback.php`, события `https://o.utmns.ru/sso/backchannel.php`,
   после выхода `https://o.utmns.ru/`. Scope — `openid profile email roles`.
2. В карточке портала — «Ссылка установки» (живёт полчаса) и открыть её: `https://o.utmns.ru/sso/install.php?ticket=…`.
   Открывать под входом администратора Студии (с 4.7): страница спросит подтверждение кнопкой, гостю предложит войти.
   Студия сама забирает реквизиты (секрет хранится в базе, таблица `sso_client`) и показывает «вход включён».
3. «Войти как владелец»: TSOY ID узнаёт выдавшего ссылку, и Студия связывает его с существующей учётной записью
   (тот же логин или почта), а не заводит новую.

Когда вход через TSOY ID впервые связывается с учётной записью, заведённой на сайте (по почте или логину), её прежний
пароль и открытые сеансы гаснут: почту на сайте никто не подтверждал. Администраторам пароль оставляется — это запасной вход.

Дальше в окне входа первой стоит кнопка «Войти через TSOY ID»; вход по паролю остаётся. Администратор Студии —
слово `admin` портала или уровень от 70 в TSOY ID. Заблокированные и удалённые в TSOY ID отключаются событием
(данные и проекты остаются). Манифест портала (роли, цвет, логотип) — `/.well-known/sso-portal.json`.
Мост виден в админке: «Вход через TSOY ID» (`#/admin/sso`) — реквизиты, «Проверить связь», переустановка по ссылке,
новый секрет (сначала проверяется у TSOY ID, неверный не сохраняется), отключение.
Тумблер «Вход только через TSOY ID» (там же): «Войти» ведёт сразу к TSOY ID, регистрация — тоже через него, пароль выключен.
Включить может только администратор, который сам вошёл через TSOY ID. Запасной вход, если TSOY ID упал: администраторы
входят паролем по адресу `https://o.utmns.ru/#/login`; всем — `'sso' => [..., 'local_login' => true]` в config.php на время;
нет пароля — `bin/create-admin.php` на сервере.
Переустановка — новая ссылка установки (секрет перевыпускается, старый принимается ещё сутки).
Реквизиты можно задать и в `config.php`: `'sso' => ['issuer' => …, 'client_id' => …, 'client_secret' => …, 'redirect_uri' => …]`.

## Обслуживание

| Команда | Что делает |
|---|---|
| `php84 server/bin/migrate.php [--status]` | Применить миграции базы |
| `php84 server/bin/backup.php` | Дамп базы + файлы → `storage/backups/*.tar.gz`, старше 14 дней удаляются (три последние остаются всегда). Без mysqldump и tar: только PHP |
| `php84 server/bin/cleanup.php` | Корзина старше срока, просроченные сессии, неиспользуемые файлы |
| `php84 server/bin/create-admin.php <логин>` | Администратор из консоли |

Копию можно сделать и кнопкой: админка → «Сервер» → «Сделать копию».

Восстановление из копии (от root; базу заменяет целиком, сначала сделайте копию текущей):

```bash
cd $(mktemp -d) && tar -xzf /home/tsoy/xsatsu/storage/backups/xsatsu-<время>.tar.gz
mysql xsatsu < xsatsu-<время>.sql
cp -rn assets/. /home/tsoy/xsatsu/storage/assets/ && chown -R tsoy:tsoy /home/tsoy/xsatsu/storage/assets
```

## Локальная разработка

```bash
XS_DB_DSN='mysql:host=127.0.0.1;dbname=xsatsu_dev;charset=utf8mb4' XS_DB_USER=… XS_DB_PASSWORD=… \
XS_STORAGE_DIR=/tmp/xs XS_SETUP_TOKEN=dev XS_COOKIE_SECURE=0 XS_CONFIG=/none \
php -S 127.0.0.1:8091 -t app tools/dev-router.php
```

Тесты: `node tests/core.test.cjs` (ядро), `node tests/api.test.cjs` (API; нужна MariaDB, см. начало файла),
`node tests/browser.test.cjs` (собранный сайт в браузере: компьютер и телефон), `bash tests/deploy.test.sh` (выкладка и откат, от root).
Посмотреть собранный сайт: `node tools/build.cjs /tmp/dist` и `-t /tmp/dist` вместо `-t app`.

## Версия 4: что учесть при выкладке

- Миграция `002_forms.sql` (анкеты регистрации) применяется тем же `server-install.sh` автоматически; `v1/health` покажет `schema: 002_forms`, версию `4.0.0`.
- Анкеты гостей открываются по адресу `https://o.utmns.ru/#/form/<код>` без входа, даже если на сайте выключен режим без аккаунта.
  Ответы ограничены: 30 в час с одного адреса, 5000 на анкету, длина ответа — 300 символов (абзац — 2000).
- `app/sw.js` кэширует Студию для работы без сети. Сборка ставит отпечатки сама; для несобранной выкладки **при каждом релизе** меняйте `?v=` у скриптов в `index.html`
  и имя `CACHE` в `sw.js` — иначе часть пользователей один раз откроет прошлую версию скриптов. API (`/api/`) не кэшируется.
  На localhost service worker не включается (чтобы не мешать разработке); включить для проверки — `?sw=1` в адресе.
- Импорт из Google Таблиц идёт из браузера пользователя напрямую в Google (сервер не участвует); таблица должна быть открыта по ссылке.
