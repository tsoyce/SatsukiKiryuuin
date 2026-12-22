#!/usr/bin/env bash
# XSatsu Студия · выкладка выпуска на сервер. Одна и та же для автовыкладки и для server-install.sh.
#
# Автовыкладка: скрипт стоит в /usr/local/sbin/xsatsu-deploy и прописан принудительной командой ключа GitHub Actions,
# поэтому этим ключом нельзя сделать ничего другого (docs/DEPLOY.md, «Автовыкладка»). Команды:
#   check          — связь есть, какая версия на сайте;
#   deploy X.Y.Z   — архив выпуска (.tar.gz с app/ и server/) на stdin;
#   rollback       — вернуть прошлую версию кода (базу не трогает).
#
# Порядок: проверить архив → копия базы и файлов → миграции → новый код на место старого, старый рядом (prev/) →
# проверка живого сайта; не ответил как надо — прошлая версия возвращается сама.
# Настройки — /etc/xsatsu-deploy.conf (пишет server-install.sh). Журнал прогона открыт всем: адресов и путей не печатаем.
set -euo pipefail
umask 022

CONF=${XSATSU_DEPLOY_CONF:-/etc/xsatsu-deploy.conf}
[ -r "$CONF" ] || { echo "нет настроек выкладки"; exit 2; }
# shellcheck source=/dev/null
. "$CONF"
: "${SITE_DIR:?}" "${BASE_DIR:?}" "${SITE_OWNER:?}" "${PHP_BIN:?}" "${SITE_URL:?}"
SITE_URL=${SITE_URL%/}; PREV="$BASE_DIR/prev"
MAX_BYTES=${MAX_BYTES:-104857600}; WAIT=${WAIT:-90}

ver() { sed -nE "s/.*const VERSION = '([0-9]+\.[0-9]+\.[0-9]+)'.*/\1/p" "$1/src/App.php" 2>/dev/null | head -1 || true; }
as_owner() { sudo -u "$SITE_OWNER" XS_CONFIG="$BASE_DIR/config.php" "$PHP_BIN" "$@"; }
code() { curl -s -o /dev/null -m 15 -w '%{http_code}' "$1" || true; }
live() { curl -fsS -m 15 "$SITE_URL/api/index.php?r=v1/health" 2>/dev/null || true; }

# Живой сайт отвечает нужной версией: ждём, пока PHP заметит новые файлы (opcache).
alive() {
  local want=$1 h='' t=0 js c bad=0
  while :; do
    h=$(live)
    case "$h" in *'"ok":true'*"\"version\":\"$want\""*|*"\"version\":\"$want\""*'"ok":true'*) break ;; esac
    t=$((t + 3)); [ "$t" -lt "$WAIT" ] || { echo "  сервер не отвечает версией $want"; return 1; }
    sleep 3
  done
  echo "  сервер: $want, база на месте"
  js=$(curl -fsS -m 15 "$SITE_URL/" | sed -nE 's/.*<script defer src="([^"]+)".*/\1/p' | head -1)
  for u in / "/${js:-нет-скрипта}" /sw.js /.well-known/sso-portal.json; do
    c=$(code "$SITE_URL$u"); [ "$c" = 200 ] || { echo "  $u — $c"; bad=1; }
  done
  [ "$bad" = 0 ] && echo "  страница, скрипты и манифест: 200"
  return $bad
}
# Поменять код местами с prev/: нынешний становится прошлым.
swap() { # swap <новый сайт> <новый сервер>
  local out="$BASE_DIR/prev.new"
  rm -rf "$out"; mkdir -p "$out"; chmod 700 "$out"
  if [ -d "$BASE_DIR/server" ]; then mv "$BASE_DIR/server" "$out/server"; fi
  mv "$2" "$BASE_DIR/server"
  if [ -d "$SITE_DIR" ]; then mv "$SITE_DIR" "$out/site"; fi
  mv "$1" "$SITE_DIR"
  rm -rf "$PREV"; mv "$out" "$PREV"
}
back() {
  [ -d "$PREV/site" ] && [ -d "$PREV/server" ] || { echo "прошлой версии нет"; return 1; }
  # из prev/ сначала вынимаем: swap положит туда нынешнюю версию
  rm -rf "$BASE_DIR/back"; mv "$PREV" "$BASE_DIR/back"
  swap "$BASE_DIR/back/site" "$BASE_DIR/back/server"
  rm -rf "$BASE_DIR/back"
}

cmd=${SSH_ORIGINAL_COMMAND:-$*}
case "$cmd" in
  check) echo "связь есть; на сайте $(ver "$BASE_DIR/server")"; exit 0 ;;
  rollback) WANT='' ;;
  deploy\ *) WANT=${cmd#deploy }; [[ "$WANT" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "версия — три числа через точку"; exit 2; } ;;
  *) echo "можно только «check», «deploy X.Y.Z» и «rollback»"; exit 2 ;;
esac

# Вторая выкладка поверх первой не начинается.
exec 9>"${LOCK_FILE:-/var/lock/xsatsu-deploy.lock}"
flock -n 9 || { echo "уже идёт другая выкладка"; exit 3; }
WAS=$(ver "$BASE_DIR/server")

if [ -z "$WANT" ]; then
  echo "== откат с $WAS"
  back || exit 1
  NOW=$(ver "$BASE_DIR/server")
  alive "$NOW" || { echo "== ВНИМАНИЕ: после отката сайт отвечает не так"; exit 1; }
  echo "== готово: $WAS → $NOW"; exit 0
fi

WORK=$(mktemp -d); NEW_SITE="$SITE_DIR.new"; NEW_SERVER="$BASE_DIR/server.new"
trap 'rm -rf "$WORK" "$NEW_SITE" "$NEW_SERVER"' EXIT

echo "== было: ${WAS:-пусто}"
head -c "$MAX_BYTES" > "$WORK/release.tar.gz"
mkdir "$WORK/x"
tar -tvzf "$WORK/release.tar.gz" > "$WORK/list.txt" 2>/dev/null || { echo "архив не пришёл или битый"; exit 2; }
! grep -v '^[-d]' "$WORK/list.txt" > /dev/null || { echo "в архиве ссылки или особые файлы — не беру"; exit 2; }
tar -xzf "$WORK/release.tar.gz" -C "$WORK/x" --no-same-owner
[ -f "$WORK/x/app/index.html" ] && [ -f "$WORK/x/server/public/index.php" ] || { echo "в архиве нет app/ или server/"; exit 2; }
GOT=$(ver "$WORK/x/server")
[ "$GOT" = "$WANT" ] || { echo "в архиве ${GOT:-неизвестно что}, а выкладываем $WANT"; exit 2; }
echo "== в архиве: $GOT, $(du -h "$WORK/release.tar.gz" | cut -f1)"

# ---- готовим новую версию рядом, живой сайт ещё не трогаем
rm -rf "$NEW_SERVER" "$NEW_SITE"
cp -r "$WORK/x/server" "$NEW_SERVER"
cp -r "$WORK/x/app" "$NEW_SITE"
mkdir -p "$NEW_SITE/api" "$NEW_SITE/sso"
sed "s#__XS_SERVER_DIR__#$BASE_DIR/server#" "$NEW_SERVER/public/api-stub.php" > "$NEW_SITE/api/index.php"
for n in login callback backchannel install; do sed "s#__XS_SERVER_DIR__#$BASE_DIR/server#" "$NEW_SERVER/public/sso-stub.php" > "$NEW_SITE/sso/$n.php"; done
if [ -d "$SITE_DIR" ]; then
  # Служебные файлы панели и сертификатов (.well-known, .user.ini…) переносим; общий каталог сливаем, чужое в нём остаётся.
  for f in "$SITE_DIR"/.[!.]*; do
    [ -e "$f" ] || continue; b=$(basename "$f")
    if [ "$b" = .htaccess ] && [ -f "$NEW_SITE/.htaccess" ]; then # строки панели + свежий блок Студии
      { sed '/^# BEGIN XSatsu$/,/^# END XSatsu$/d' "$f"; cat "$WORK/x/app/.htaccess"; } > "$NEW_SITE/.htaccess"
    elif [ ! -e "$NEW_SITE/$b" ]; then cp -a "$f" "$NEW_SITE/"
    elif [ -d "$f" ] && [ -d "$NEW_SITE/$b" ]; then # старое, поверх него — новое
      mv "$NEW_SITE/$b" "$WORK/merge"; cp -a "$f" "$NEW_SITE/$b"; cp -r "$WORK/merge/." "$NEW_SITE/$b/"; rm -rf "$WORK/merge"; fi
  done
  # Открытая вкладка прошлой версии ещё попросит свои файлы (админку, PDF): держим их месяц, имена не пересекаются.
  if [ -d "$SITE_DIR/build" ] && [ -d "$NEW_SITE/build" ]; then
    touch "$NEW_SITE"/build/*
    find "$SITE_DIR/build" -maxdepth 1 -type f -mtime -30 > "$WORK/keep.txt"
    while IFS= read -r f; do [ -e "$NEW_SITE/build/$(basename "$f")" ] || cp -p "$f" "$NEW_SITE/build/"; done < "$WORK/keep.txt"
  fi
fi
chown -R "$SITE_OWNER:$SITE_OWNER" "$NEW_SITE" "$NEW_SERVER"
find "$NEW_SITE" "$NEW_SERVER" -type d -exec chmod 755 {} +
find "$NEW_SITE" "$NEW_SERVER" -type f -exec chmod 644 {} +

if [ -d "$BASE_DIR/server" ]; then
  as_owner "$NEW_SERVER/bin/backup.php" > "$WORK/backup.txt" 2>&1 || { sed 's/^/  /' "$WORK/backup.txt" | tail -3; echo "копия не получилась — выкладку не начинаю"; exit 1; }
  echo "== копия базы и файлов сделана"
fi
as_owner "$NEW_SERVER/bin/migrate.php" > "$WORK/migrate.txt" 2>&1 || { tail -3 "$WORK/migrate.txt"; echo "миграция не прошла — на сайте прежняя версия"; exit 1; }
echo "== миграции: $(tail -1 "$WORK/migrate.txt")"

swap "$NEW_SITE" "$NEW_SERVER"
echo "== стало: $(ver "$BASE_DIR/server")"
if ! alive "$WANT"; then
  if [ -d "$PREV/site" ] && [ -d "$PREV/server" ]; then
    back; echo "== ВНИМАНИЕ: новая версия не ответила, вернул $(ver "$BASE_DIR/server")"
    alive "$(ver "$BASE_DIR/server")" || echo "== прошлая версия тоже не отвечает: смотрите сервер"
  else echo "== ВНИМАНИЕ: сайт отвечает не так, а прошлой версии нет"; fi
  exit 1
fi
echo "== готово: ${WAS:-пусто} → $WANT"
