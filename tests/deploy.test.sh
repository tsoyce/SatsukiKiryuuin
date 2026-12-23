#!/usr/bin/env bash
# Проверка выкладки без сервера: bash tests/deploy.test.sh (от root; нужны PHP, MariaDB и node, база — как в api.test.cjs).
# Ставит прошлую версию во временную папку, выкладывает новую, портит следующую и смотрит, что старая вернулась.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd); T=$(mktemp -d); chmod 755 "$T"; PORT=8099; OWNER=${XS_TEST_OWNER:-nobody}
SRV=''; trap '[ -z "$SRV" ] || kill "$SRV" 2>/dev/null || true; rm -rf "$T"' EXIT
fail() { echo "ОШИБКА: $*"; exit 1; }
has() { grep -qF -- "$2" "$1" || { cat "$1"; fail "нет строки «$2»"; }; }

DSN=${XS_TEST_DSN:-mysql:host=127.0.0.1;dbname=xsatsu_test;charset=utf8mb4}
export XS_TEST_DSN="$DSN" XS_TEST_USER="${XS_TEST_USER:-xsatsu}" XS_TEST_PASSWORD="${XS_TEST_PASSWORD-testpass}"
php -r '$p=new PDO(getenv("XS_TEST_DSN"),getenv("XS_TEST_USER"),getenv("XS_TEST_PASSWORD"));$p->exec("SET FOREIGN_KEY_CHECKS=0");foreach($p->query("SHOW TABLES")->fetchAll(PDO::FETCH_COLUMN) as $t)$p->exec("DROP TABLE `$t`");'
SITE="$T/www"; BASE="$T/xs"
mkdir -p "$SITE/.well-known/acme" "$BASE/storage"; echo proof > "$SITE/.well-known/acme/a.txt"; echo "x=1" > "$SITE/.user.ini"
printf '# строка панели\n' > "$SITE/.htaccess"; echo старая > "$SITE/index.html"
php -r 'file_put_contents($argv[1], "<?php return ".var_export(["env"=>"dev","public_origin"=>"http://127.0.0.1:'$PORT'","db"=>["dsn"=>getenv("XS_TEST_DSN"),"user"=>getenv("XS_TEST_USER"),"password"=>getenv("XS_TEST_PASSWORD")],"storage_dir"=>$argv[2],"cookie_secure"=>false],true).";");' "$BASE/config.php" "$BASE/storage"
chown -R "$OWNER" "$BASE" "$SITE"
cat > "$T/conf" <<C
SITE_DIR=$SITE
BASE_DIR=$BASE
SITE_OWNER=$OWNER
PHP_BIN=$(command -v php)
SITE_URL=http://127.0.0.1:$PORT
LOCK_FILE=$T/lock
WAIT=9
C
# chown «владелец:владелец»: группа nobody на Debian зовётся nogroup
getent group "$OWNER" > /dev/null || groupadd "$OWNER"
release() { # release <версия> [как испортить]
  rm -rf "$T/r"; mkdir "$T/r"; node "$ROOT/tools/build.cjs" "$T/r/app" > /dev/null; cp -r "$ROOT/server" "$T/r/server"
  sed -i -E "s/(const VERSION = ')[0-9.]+/\1$1/" "$T/r/server/src/App.php"; echo "/* $1 */" >> "$T/r/app/js/ui/boot.js"
  [ -z "${2:-}" ] || eval "$2"
  tar -czf "$T/$1.tar.gz" -C "$T/r" app server
}
run() { XSATSU_DEPLOY_CONF="$T/conf" SSH_ORIGINAL_COMMAND="$1" bash "$ROOT/tools/deploy/xsatsu-deploy.sh" > "$T/log" 2>&1; }
( cd "$T" && exec env PHP_CLI_SERVER_WORKERS=4 php -d opcache.enable=0 -S 127.0.0.1:$PORT -t "$SITE" > "$T/php.log" 2>&1 ) & SRV=$!

release 9.0.1; release 9.0.2; release 9.0.3 'echo "<?php http_response_code(500);" > "$T/r/server/public/index.php"'
release 9.0.4 'echo "КРИВОЙ SQL;" > "$T/r/server/migrations/999_bad.sql"'; release 9.0.5 'ln -s /etc/passwd "$T/r/app/x.txt"'

run 'deploy 9.0.1' < "$T/9.0.1.tar.gz" || { cat "$T/log"; fail "первая выкладка"; }
has "$T/log" 'готово: пусто → 9.0.1'
[ "$(cat "$SITE/.well-known/acme/a.txt")" = proof ] && [ -f "$SITE/.user.ini" ] || fail "файлы панели потеряны"
has "$SITE/.htaccess" '# строка панели'; has "$SITE/.htaccess" '# END XSatsu'
echo old > "$SITE/build/old.0123.js"; touch -d '40 days ago' "$SITE/build/old.0123.js"; echo tab > "$SITE/build/tab.4567.js"

run 'deploy 9.0.2' < "$T/9.0.2.tar.gz" || { cat "$T/log"; fail "обновление"; }
has "$T/log" 'готово: 9.0.1 → 9.0.2'; has "$T/log" 'копия базы и файлов сделана'
ls "$BASE"/storage/backups/xsatsu-*.tar.gz > /dev/null || fail "копии нет"
[ "$(grep -c 'BEGIN XSatsu' "$SITE/.htaccess")" = 1 ] && [ "$(grep -c 'строка панели' "$SITE/.htaccess")" = 1 ] || fail ".htaccess размножился"
[ -f "$SITE/build/tab.4567.js" ] && [ ! -e "$SITE/build/old.0123.js" ] || fail "файлы прошлой сборки: свежие держим, старые нет"

run 'deploy 9.0.3' < "$T/9.0.3.tar.gz" && fail "сломанная версия прошла"; has "$T/log" 'вернул 9.0.2'; has "$T/log" 'страница, скрипты и манифест: 200'
run check; has "$T/log" 'на сайте 9.0.2'
run 'deploy 9.0.4' < "$T/9.0.4.tar.gz" && fail "кривая миграция прошла"; has "$T/log" 'на сайте прежняя версия'
run 'deploy 9.0.5' < "$T/9.0.5.tar.gz" && fail "архив со ссылкой прошёл"; has "$T/log" 'не беру'
run 'deploy 9.0.9' < "$T/9.0.2.tar.gz" && fail "чужая версия прошла"; has "$T/log" 'выкладываем 9.0.9'
run 'deploy 9.0.2' < /dev/null && fail "пустой архив прошёл"
for bad in 'deploy 1.2.3; id' 'sh' '' 'deploy ../x'; do run "$bad" < /dev/null && fail "лишняя команда: $bad"; done
curl -fsS "http://127.0.0.1:$PORT/api/index.php?r=v1/health" > "$T/h"; has "$T/h" '"version":"9.0.2"'

run 'deploy 9.0.1' < "$T/9.0.1.tar.gz" || { cat "$T/log"; fail "повторная выкладка"; }
run rollback < /dev/null || { cat "$T/log"; fail "откат"; }; has "$T/log" 'готово: 9.0.1 → 9.0.2'
[ ! -e "$SITE.new" ] && [ ! -e "$BASE/server.new" ] && [ ! -e "$BASE/back" ] || fail "остались временные папки"
echo "Выкладка: все проверки пройдены."
