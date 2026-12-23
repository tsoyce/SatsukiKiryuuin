#!/usr/bin/env bash
# XSatsu Студия · установка на сервере и обновление руками (запускать от root по SSH).
#   bash server-install.sh <коммит-или-ветка> [--with-cron] [--deploy-key "ssh-ed25519 …"]
# Что делает:
#   1. Скачивает код из GitHub (репозиторий публичный) нужного коммита.
#   2. Первый раз: создаёт базу MariaDB xsatsu и пользователя xsatsu@localhost со случайным паролем,
#      /home/tsoy/xsatsu/config.php (пароль базы, код установки), каталог хранилища и /etc/xsatsu-deploy.conf.
#   3. Выкладывает код скриптом xsatsu-deploy.sh из того же коммита: копия, миграции, замена, проверка, откат при неудаче.
#   4. С --with-cron добавляет tsoy задачи: резервная копия 03:15 и обслуживание 04:30.
#   5. С --deploy-key включает автовыкладку: ставит xsatsu-deploy в /usr/local/sbin и разрешает ключу только его.
# Настройки сервера (nginx, BrainyCP, PHP) скрипт не меняет.
set -euo pipefail
REF="${1:?Укажите коммит или ветку}"; shift
WITH_CRON=''; DEPLOY_KEY=''
while [ $# -gt 0 ]; do case "$1" in
  --with-cron) WITH_CRON=1 ;;
  --deploy-key) DEPLOY_KEY="${2:-}"; shift
    [[ "$DEPLOY_KEY" =~ ^ssh-ed25519\ [A-Za-z0-9+/=]+(\ [A-Za-z0-9._@-]+)?$ ]] || { echo "Ключ — одна строка вида «ssh-ed25519 AAAA… имя»."; exit 1; } ;;
  *) echo "Не понял параметр: $1"; exit 1 ;;
esac; shift; done
OWNER=tsoy; HOME_DIR=/home/tsoy; SITE=$HOME_DIR/sites/o.utmns.ru; BASE=$HOME_DIR/xsatsu
URL=https://o.utmns.ru; REPO=tsoyce/SatsukiKiryuuin
say() { printf '\n== %s\n' "$*"; }

say "PHP 8.4"
PHP=""
for c in /opt/brainycp/php84/bin/php /opt/brainycp/*/php84*/bin/php /usr/local/php84/bin/php /opt/php84/bin/php /usr/bin/php8.4 /opt/remi/php84/root/usr/bin/php; do
  for f in $c; do [ -x "$f" ] && "$f" -r 'exit(PHP_MAJOR_VERSION*10+PHP_MINOR_VERSION>=84?0:1);' 2>/dev/null && PHP=$f && break 2; done
done
if [ -z "$PHP" ]; then
  PHP=$(find / -xdev -maxdepth 6 -type f -name php -path '*84*' 2>/dev/null | while read -r f; do [ -x "$f" ] && "$f" -r 'exit(PHP_MAJOR_VERSION*10+PHP_MINOR_VERSION>=84?0:1);' 2>/dev/null && echo "$f" && break; done)
fi
[ -n "$PHP" ] || { echo "Не найден PHP 8.4 (CLI)."; exit 1; }
echo "$PHP ($("$PHP" -r 'echo PHP_VERSION;'))"
# не grep -q: при pipefail ранний выход grep обрывает php (SIGPIPE) и проверка ложно падает
"$PHP" -m | grep -i pdo_mysql >/dev/null || { echo "В PHP 8.4 нет pdo_mysql — включите расширение в BrainyCP."; exit 1; }

say "Код $REF"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" | tar -xz -C "$TMP"
SRC=$(find "$TMP" -mindepth 1 -maxdepth 1 -type d | head -1)
[ -f "$SRC/app/index.html" ] && [ -f "$SRC/server/public/index.php" ] || { echo "В архиве нет app/ или server/."; exit 1; }

say "База и конфигурация"
mkdir -p "$BASE/storage"
if [ ! -f "$BASE/config.php" ]; then
  DBPASS=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 28)
  SETUP=$(head -c 12 /dev/urandom | base64 | tr -dc 'A-Z0-9' | head -c 10)
  mysql -e "CREATE DATABASE IF NOT EXISTS xsatsu CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
            CREATE USER IF NOT EXISTS 'xsatsu'@'localhost' IDENTIFIED BY '$DBPASS';
            ALTER USER 'xsatsu'@'localhost' IDENTIFIED BY '$DBPASS';
            GRANT ALL PRIVILEGES ON xsatsu.* TO 'xsatsu'@'localhost'; FLUSH PRIVILEGES;"
  cat > "$BASE/config.php" <<CFG
<?php
return [
    'env' => 'production',
    'public_origin' => '$URL',
    'db' => ['dsn' => 'mysql:host=localhost;dbname=xsatsu;charset=utf8mb4', 'user' => 'xsatsu', 'password' => '$DBPASS'],
    'storage_dir' => '$BASE/storage',
    'setup_token' => '$SETUP',
    'cookie_secure' => true,
];
CFG
  echo "Создана база xsatsu и $BASE/config.php"
  echo "КОД УСТАНОВКИ (первый администратор на сайте): $SETUP"
else
  echo "config.php уже есть — база не трогается."
fi
chmod 640 "$BASE/config.php"

chown -R $OWNER:$OWNER "$BASE/storage" "$BASE/config.php"; chown $OWNER:$OWNER "$BASE"; chmod 750 "$BASE" "$BASE/storage"
cat > /etc/xsatsu-deploy.conf <<CFG
SITE_DIR=$SITE
BASE_DIR=$BASE
SITE_OWNER=$OWNER
PHP_BIN=$PHP
SITE_URL=$URL
CFG

say "Выкладка"
VERSION=$(sed -nE "s/.*const VERSION = '([0-9.]+)'.*/\1/p" "$SRC/server/src/App.php" | head -1)
tar -czf "$TMP/release.tar.gz" -C "$SRC" app server
env -u SSH_ORIGINAL_COMMAND bash "$SRC/tools/deploy/xsatsu-deploy.sh" deploy "$VERSION" < "$TMP/release.tar.gz"

if [ -n "$DEPLOY_KEY" ]; then
  say "Автовыкладка"
  install -m 755 "$SRC/tools/deploy/xsatsu-deploy.sh" /usr/local/sbin/xsatsu-deploy
  install -d -m 700 /root/.ssh; touch /root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys
  cp -p /root/.ssh/authorized_keys "/root/.ssh/authorized_keys.bak-xsatsu-$(date -u +%Y%m%d%H%M%S)"
  # прежний ключ Студии заменяем, чужие строки не трогаем
  grep -v 'command="/usr/local/sbin/xsatsu-deploy"' /root/.ssh/authorized_keys > "$TMP/keys" || true
  [ -z "$(tail -c1 "$TMP/keys")" ] || echo >> "$TMP/keys"
  printf 'command="/usr/local/sbin/xsatsu-deploy",restrict %s\n' "$DEPLOY_KEY" >> "$TMP/keys"
  cat "$TMP/keys" > /root/.ssh/authorized_keys
  echo "Ключ добавлен: им можно только check, deploy и rollback."
fi

if [ -n "$WITH_CRON" ]; then
  say "cron для $OWNER"
  ( crontab -u $OWNER -l 2>/dev/null | grep -v 'xsatsu/server/bin/' ;
    echo "15 3 * * * XS_CONFIG=$BASE/config.php $PHP $BASE/server/bin/backup.php >> $BASE/storage/cron.log 2>&1";
    echo "30 4 * * * XS_CONFIG=$BASE/config.php $PHP $BASE/server/bin/cleanup.php >> $BASE/storage/cron.log 2>&1" ) | crontab -u $OWNER -
  crontab -u $OWNER -l | grep xsatsu
fi
