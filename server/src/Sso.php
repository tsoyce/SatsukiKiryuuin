<?php
/* XSatsu Студия · вход через TSOY ID (OpenID Connect: Authorization Code + PKCE, id_token RS256 по JWKS).
 * Реквизиты портала приезжают по ссылке установки из карточки портала (/sso/install.php?ticket=…) и лежат в таблице
 * sso_client; config.php может задать их сам (ключ sso). Адрес провайдера (issuer) берётся ТОЛЬКО из config:
 * установщик сверяет с ним ответ, иначе ссылкой установки можно было бы подсунуть чужого провайдера.
 * Сайт остаётся со своей учётной записью и сессией: вход через TSOY ID находит или заводит пользователя по sub
 * и открывает обычную сессию Студии. Вход по паролю не убран. */
declare(strict_types=1);

namespace XSatsu;

final class Sso
{
    private const STATE_COOKIE = 'xs_sso_state';
    private const STATE_TTL = 900;

    /* ---------- реквизиты ---------- */
    public static function issuer(): string
    {
        return rtrim((string)(App::$config['sso']['issuer'] ?? ''), '/');
    }
    public static function appName(): string
    {
        $c = self::client();
        return ($c['app_name'] ?? '') !== '' ? (string)$c['app_name'] : (string)(App::$config['sso']['app_name'] ?? 'TSOY ID');
    }

    private static ?array $client = null;
    /** Реквизиты портала: config.php (если заданы целиком) или то, что забрал установщик. Null — вход не настроен. */
    public static function client(): ?array
    {
        if (self::$client !== null) return self::$client ?: null;
        $issuer = self::issuer();
        $cfg = (array)(App::$config['sso'] ?? []);
        $c = null;
        if ($issuer !== '') {
            if (($cfg['client_id'] ?? '') !== '' && ($cfg['client_secret'] ?? '') !== '' && ($cfg['redirect_uri'] ?? '') !== '') {
                $c = ['issuer' => $issuer, 'client_id' => (string)$cfg['client_id'], 'client_secret' => (string)$cfg['client_secret'],
                    'redirect_uri' => (string)$cfg['redirect_uri'], 'post_logout_uri' => (string)($cfg['post_logout_uri'] ?? ''),
                    'scopes' => (string)($cfg['scopes'] ?? 'openid profile email roles'), 'app_name' => (string)($cfg['app_name'] ?? ''),
                    'owner_sub' => '', 'owner_login' => '', 'owner_email' => '', 'installed_at' => null];
            } else {
                try { $c = App::one('SELECT * FROM sso_client WHERE id = 1'); } catch (\Throwable) { $c = null; }
                /* Реквизиты от другого провайдера (сменили issuer в config) не годятся: их id_token не пройдёт проверку. */
                if ($c && rtrim((string)$c['issuer'], '/') !== $issuer) $c = null;
            }
        }
        self::$client = $c ?: [];
        return $c ?: null;
    }
    public static function ready(): bool { return self::client() !== null; }
    /** v4.6: «Вход только через TSOY ID» — кнопка «Войти» ведёт сразу к провайдеру, пароль и регистрация выключены
     *  (запасной вход по паролю остаётся администраторам — см. passwordAllowed). Без моста не действует. */
    public static function only(): bool
    {
        $c = self::client();
        if (!$c) return false;
        return self::fromConfig() ? !empty(App::$config['sso']['only']) : !empty($c['sso_only']);
    }
    /** Можно ли этому пользователю войти паролем. При «только через TSOY ID» — администраторам (запасной вход на случай,
     *  когда провайдер недоступен) или всем, если config.php разрешает (`sso.local_login`). */
    public static function passwordAllowed(?array $user): bool
    {
        if (!self::only() || !empty(App::$config['sso']['local_login'])) return true;
        return $user !== null && $user['role'] === 'admin';
    }
    public static function publicState(): ?array
    {
        if (self::issuer() === '') return null;
        $c = self::client();
        /* v4.10: окно входа поверх Студии — sso.js провайдера, ему нужен номер портала (он и так виден в адресе входа). */
        return ['enabled' => $c !== null, 'name' => self::appName(), 'only' => self::only()]
            + ($c ? ['clientId' => $c['client_id'], 'script' => $c['issuer'] . '/assets/js/sso.js'] : []);
    }

    /* ---------- старт входа ---------- */
    public static function login(): ?array
    {
        $c = self::client();
        if (!$c) return self::fail('Вход через ' . self::appName() . ' ещё не настроен на этом сайте.');
        $back = self::safeBack((string)($_POST['back'] ?? $_GET['back'] ?? '/'));
        $state = bin2hex(random_bytes(16));
        $nonce = bin2hex(random_bytes(16));
        $verifier = App::token(48);
        App::q('DELETE FROM sso_states WHERE created_at < ?', [App::now(-self::STATE_TTL)]);
        App::q('INSERT INTO sso_states (state_hash, nonce, verifier, back, created_at) VALUES (?,?,?,?,?)', [hash('sha256', $state), $nonce, $verifier, $back, App::now()]);
        /* state ещё и в cookie этого браузера: колбэк с чужим state (вход, начатый на другом устройстве) не примется. */
        self::cookie(self::STATE_COOKIE, $state, time() + self::STATE_TTL);
        $url = $c['issuer'] . '/authorize?' . http_build_query([
            'response_type' => 'code', 'client_id' => $c['client_id'], 'redirect_uri' => $c['redirect_uri'], 'scope' => $c['scopes'],
            'state' => $state, 'nonce' => $nonce, 'code_challenge' => self::b64u(hash('sha256', $verifier, true)), 'code_challenge_method' => 'S256',
        ]);
        if (($_SERVER['HTTP_X_REQUESTED_WITH'] ?? '') === 'sso.js') return ['authorize_url' => $url];
        self::redirect($url);
        return null;
    }

    /* ---------- возврат от провайдера ---------- */
    public static function callback(): ?array
    {
        $c = self::client();
        if (!$c) return self::fail('Вход через ' . self::appName() . ' ещё не настроен на этом сайте.');
        $state = (string)($_GET['state'] ?? '');
        $cookieState = (string)($_COOKIE[self::STATE_COOKIE] ?? '');
        self::cookie(self::STATE_COOKIE, '', time() - 3600);
        $row = $state !== '' ? App::one('SELECT * FROM sso_states WHERE state_hash = ?', [hash('sha256', $state)]) : null;
        if ($row) App::q('DELETE FROM sso_states WHERE state_hash = ?', [$row['state_hash']]);
        $back = $row['back'] ?? '/';
        if (isset($_GET['error'])) {
            /* Отказ в тихой проверке или «Отмена» на экране входа — просто «не вошёл». */
            if (in_array($_GET['error'], ['access_denied', 'login_required', 'interaction_required', 'consent_required'], true)) { self::redirect($back); return null; }
            return self::fail('Провайдер входа ответил ошибкой: ' . substr((string)($_GET['error_description'] ?? $_GET['error']), 0, 200), $back);
        }
        if (!$row || $cookieState === '' || !hash_equals($cookieState, $state) || $row['created_at'] < App::now(-self::STATE_TTL))
            return self::fail('Вход устарел или начат в другом окне. Попробуйте ещё раз.', $back);
        /* RFC 9207: ответ другого провайдера с нашим state — его код в наш /token не несём. */
        if (isset($_GET['iss']) && rtrim((string)$_GET['iss'], '/') !== $c['issuer']) return self::fail('Ответ пришёл не от ' . self::appName() . '.', $back);
        $code = (string)($_GET['code'] ?? '');
        if ($code === '') return self::fail('Провайдер не прислал код входа.', $back);
        try {
            $res = self::http('POST', $c['issuer'] . '/token', ['grant_type' => 'authorization_code', 'code' => $code, 'redirect_uri' => $c['redirect_uri'],
                'client_id' => $c['client_id'], 'client_secret' => $c['client_secret'], 'code_verifier' => $row['verifier']]);
            $tokens = json_decode($res['body'], true);
            if (!is_array($tokens) || empty($tokens['id_token'])) throw new \RuntimeException('обмен кода: ' . (is_array($tokens) ? (string)($tokens['error_description'] ?? $tokens['error'] ?? 'нет id_token') : 'ответ ' . $res['code']));
            $claims = self::verifyJwt((string)$tokens['id_token'], $c);
            if (!hash_equals($row['nonce'], (string)($claims['nonce'] ?? ''))) throw new \RuntimeException('nonce не совпал');
        } catch (\Throwable $e) {
            error_log('XSatsu SSO: ' . $e->getMessage());
            return self::fail('Не удалось завершить вход через ' . self::appName() . '. Попробуйте ещё раз.', $back);
        }
        try { $user = self::findOrCreate($claims, $c); }
        catch (HttpError $e) { return self::fail($e->getMessage(), $back); }
        Auth::startSession($user, isset($claims['sid']) ? substr((string)$claims['sid'], 0, 64) : null, (string)$tokens['id_token']);
        App::audit('login', 'user', (string)$user['id'], ['via' => 'sso']);
        self::redirect(self::$passwordDropped ? self::withParam($back, 'sso_linked', '1') : $back);
        return null;
    }

    private static bool $passwordDropped = false;
    /** Найти своего пользователя по claims или завести (integration.md §3, шаг 4). */
    public static function findOrCreate(array $claims, array $c): array
    {
        $sub = (string)($claims['sub'] ?? '');
        if ($sub === '' || strlen($sub) > 64) throw new HttpError(400, 'Провайдер не назвал пользователя.');
        $email = isset($claims['email']) && is_string($claims['email']) && filter_var($claims['email'], FILTER_VALIDATE_EMAIL) ? mb_strtolower($claims['email']) : null;
        $verified = ($claims['email_verified'] ?? false) === true;
        $username = is_string($claims['preferred_username'] ?? null) ? mb_strtolower(trim($claims['preferred_username'])) : '';
        $name = trim((string)($claims['name'] ?? '')) ?: trim(((string)($claims['given_name'] ?? '')) . ' ' . ((string)($claims['family_name'] ?? ''))) ?: $username;

        $u = App::one('SELECT * FROM users WHERE sso_sub = ?', [$sub]);
        $linked = null;
        if (!$u && ($c['owner_sub'] ?? '') !== '' && hash_equals((string)$c['owner_sub'], $sub)) {
            /* Владелец установки (его назвал сам провайдер при обмене билета): связываем с уже существующей учётной
               записью по логину или почте, а не заводим вторую. Предпочитаем администратора. */
            $ol = mb_strtolower(trim((string)$c['owner_login'])); $oe = mb_strtolower(trim((string)$c['owner_email']));
            $u = $ol === '' && $oe === '' ? null : App::one('SELECT * FROM users WHERE sso_sub IS NULL AND ((? <> \'\' AND login = ?) OR (? <> \'\' AND LOWER(email) = ?)) ORDER BY role = \'admin\' DESC, id LIMIT 1',
                [$ol, $ol, $oe, $oe]);
            if ($u) $linked = 'owner';
        }
        if (!$u && $email && $verified) {
            $rows = App::all('SELECT * FROM users WHERE email IS NOT NULL AND LOWER(email) = ?', [$email]);
            if (count($rows) === 1 && $rows[0]['sso_sub'] === null) { $u = $rows[0]; $linked = 'email'; }
        }
        if (!$u && !$email && $username !== '') {
            $r = App::one('SELECT * FROM users WHERE login = ? AND sso_sub IS NULL AND (email IS NULL OR email = \'\')', [$username]);
            if ($r) { $u = $r; $linked = 'login'; }
        }
        if ($u && $linked) {
            App::q('UPDATE users SET sso_sub = ? WHERE id = ?', [$sub, $u['id']]);
            /* v4.7: почту и логин на сайте человек вписывает сам, их никто не подтверждал. Значит, учётную запись мог завести
               и другой — с чужим адресом. Хозяина адреса назвал провайдер, поэтому прежний пароль и открытые сеансы гасим:
               дальше сюда входит только он. Администратору пароль оставляем — это запасной вход, а права у него и так есть. */
            if ($u['role'] !== 'admin') {
                App::q('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [Auth::hash(App::token(32)), $u['id']]);
                App::q('DELETE FROM sessions WHERE user_id = ?', [$u['id']]);
                self::$passwordDropped = true;
            }
            App::audit('sso.link', 'user', (string)$u['id'], ['by' => $linked] + (self::$passwordDropped ? ['password' => 'reset'] : []));
        }
        if (!$u) {
            $login = self::freeLogin($username !== '' ? $username : ($email ? explode('@', $email)[0] : 'user'));
            App::q('INSERT INTO users (login, name, email, password_hash, role, status, created_at, sso_sub) VALUES (?,?,?,?,?,?,?,?)',
                [$login, mb_substr($name !== '' ? $name : $login, 0, 190), $verified ? $email : null, Auth::hash(App::token(32)), 'user', 'active', App::now(), $sub]);
            $u = App::one('SELECT * FROM users WHERE id = ?', [(int)App::db()->lastInsertId()]);
            App::audit('register', 'user', (string)$u['id'], ['login' => $login, 'via' => 'sso']);
        }
        if ($u['status'] !== 'active') {
            /* Блокировку, пришедшую событием от провайдера, снимает сам провайдер: раз он пустил — человек снова активен.
               Блокировку администратора сайта вход через провайдера не обходит. */
            if (empty($u['sso_blocked'])) throw new HttpError(403, 'Учётная запись заблокирована' . (!empty($u['blocked_reason']) ? ': ' . $u['blocked_reason'] : '') . '. Обратитесь к администратору сайта.');
            App::q('UPDATE users SET status = \'active\', sso_blocked = 0, blocked_reason = NULL, blocked_at = NULL WHERE id = ?', [$u['id']]);
        }
        /* Пустые поля заполняем из профиля провайдера; заполненное на сайте не перетираем. Почту — только подтверждённую:
           иначе чужой адрес, заявленный у провайдера, потом мешал бы связать настоящую учётную запись. */
        if (($u['name'] === '' || $u['name'] === $u['login']) && $name !== '') App::q('UPDATE users SET name = ? WHERE id = ?', [mb_substr($name, 0, 190), $u['id']]);
        if (empty($u['email']) && $email && $verified) App::q('UPDATE users SET email = ? WHERE id = ?', [$email, $u['id']]);
        self::applyRole((int)$u['id'], $claims);
        return App::one('SELECT * FROM users WHERE id = ?', [$u['id']]);
    }

    /* Права: администратор Студии — слово admin портала или уровень от 70 (администратор сервиса и выше).
     * Снимаем админство только то, которое выдал провайдер: администратора, назначенного на сайте, вход не разжалует. */
    public static function applyRole(int $userId, array $claims): void
    {
        if (!array_key_exists('access_level', $claims) && !array_key_exists('roles', $claims)) return; // scope roles не выдан
        $roles = array_filter((array)($claims['roles'] ?? []), 'is_string');
        $admin = in_array('admin', $roles, true) || (int)($claims['access_level'] ?? 0) >= 70;
        $u = App::one('SELECT role, role_source FROM users WHERE id = ?', [$userId]);
        if (!$u) return;
        if ($admin && $u['role'] !== 'admin') {
            App::q('UPDATE users SET role = \'admin\', role_source = \'sso\' WHERE id = ?', [$userId]);
            App::audit('sso.role', 'user', (string)$userId, ['role' => 'admin']);
        } elseif (!$admin && $u['role'] === 'admin' && $u['role_source'] === 'sso'
            && (int)App::one('SELECT COUNT(*) n FROM users WHERE role = \'admin\' AND status = \'active\' AND id <> ?', [$userId])['n'] > 0) {
            App::q('UPDATE users SET role = \'user\', role_source = \'local\' WHERE id = ?', [$userId]);
            App::audit('sso.role', 'user', (string)$userId, ['role' => 'user']);
        }
    }

    private static function freeLogin(string $base): string
    {
        $base = preg_replace('/[^\p{L}\p{N}._@\-]+/u', '', mb_strtolower($base)) ?? '';
        if (mb_strlen($base) < 3) $base = 'user' . ($base !== '' ? '-' . $base : '');
        $base = mb_substr($base, 0, 90);
        for ($i = 1; $i < 1000; $i++) {
            $login = $i === 1 ? $base : $base . '-' . $i;
            if (!App::one('SELECT id FROM users WHERE login = ?', [$login])) return $login;
        }
        return $base . '-' . bin2hex(random_bytes(3));
    }

    /** Адрес выхода у провайдера для сессии с id_token (или null). */
    public static function logoutUrl(?string $idToken): ?string
    {
        $c = self::client();
        if (!$c || !$idToken) return null;
        $q = ['id_token_hint' => $idToken];
        if ($c['post_logout_uri'] !== '') $q['post_logout_redirect_uri'] = $c['post_logout_uri'];
        return $c['issuer'] . '/logout?' . http_build_query($q);
    }

    /* ---------- события провайдера (backchannel) ---------- */
    public static function backchannel(): ?array
    {
        header('Cache-Control: no-store');
        $c = self::client();
        $token = (string)($_POST['event_token'] ?? $_POST['logout_token'] ?? '');
        if (!$c || $token === '') { self::plain(400, 'event_token required'); return null; }
        try { $claims = self::verifyJwt($token, $c); }
        catch (\Throwable $e) { error_log('XSatsu SSO event: ' . $e->getMessage()); self::plain(400, 'bad token'); return null; }
        $sub = (string)($claims['sub'] ?? '');
        $sid = (string)($claims['sid'] ?? '');
        $u = $sub !== '' ? App::one('SELECT * FROM users WHERE sso_sub = ?', [$sub]) : null;
        $done = [];
        foreach ((array)($claims['events'] ?? []) as $event => $detail) {
            $p = (is_array($detail) ? $detail : []) + $claims;
            switch ($event) {
                case 'logout':
                case 'http://schemas.openid.net/event/backchannel-logout':
                    if ($sid !== '') App::q('DELETE FROM sessions WHERE sso_sid = ?', [$sid]);
                    break;
                case 'user.blocked':
                case 'user.deleted':
                case 'access.revoked':
                    if (!$u) break;
                    App::q('DELETE FROM sessions WHERE user_id = ?', [$u['id']]);
                    /* Данные не стираем никогда, даже по окончательному удалению: проекты остаются у сайта, и их
                       может забрать администратор (передача проекта). Учётная запись выключается. */
                    if ($event !== 'access.revoked' || in_array($p['mode'] ?? '', ['closed', 'removed'], true)) {
                        $why = ['user.blocked' => 'заблокирован в ', 'user.deleted' => 'аккаунт удалён в ', 'access.revoked' => 'доступ закрыт в '][$event] . self::appName();
                        App::q('UPDATE users SET status = \'blocked\', sso_blocked = 1, blocked_reason = ?, blocked_at = ? WHERE id = ? AND status = \'active\'', [mb_substr(ucfirst($why), 0, 190), App::now(), $u['id']]);
                    }
                    break;
                case 'user.restored':
                case 'access.granted':
                    if ($u) App::q('UPDATE users SET status = \'active\', sso_blocked = 0, blocked_reason = NULL, blocked_at = NULL WHERE id = ? AND sso_blocked = 1', [$u['id']]);
                    break;
                case 'access.changed':
                    if ($u) self::applyRole((int)$u['id'], $p);
                    break;
                case 'user.updated':
                    if ($u && is_array($p['claims'] ?? null)) {
                        $cl = $p['claims'];
                        $name = trim((string)($cl['name'] ?? ''));
                        if ($name !== '') App::q('UPDATE users SET name = ? WHERE id = ?', [mb_substr($name, 0, 190), $u['id']]);
                        if (isset($cl['email']) && filter_var($cl['email'], FILTER_VALIDATE_EMAIL) && ($cl['email_verified'] ?? false) === true)
                            App::q('UPDATE users SET email = ? WHERE id = ?', [mb_strtolower((string)$cl['email']), $u['id']]);
                    }
                    break;
                default:
                    continue 2;
            }
            $done[] = (string)$event;
        }
        if ($done) App::audit('sso.event', 'user', $u ? (string)$u['id'] : '', ['events' => implode(', ', $done)]);
        self::plain(200, 'ok');
        return null;
    }

    /* ---------- установка по ссылке из карточки портала ---------- */
    public static function install(): ?array
    {
        header('Cache-Control: no-store');
        $issuer = self::issuer();
        $ticket = trim((string)($_GET['ticket'] ?? $_POST['ticket'] ?? ''));
        $msg = [];
        $owner = null;
        if ($issuer === '') $msg[] = ['fail', 'Адрес провайдера входа не задан в config.php (sso.issuer).'];
        /* v4.7: мост меняет только администратор Студии и только нажатием кнопки. Раньше хватало открыть адрес с билетом —
           без входа, а ссылку можно было подсунуть. Код ссылки не теряется: после входа возвращаемся сюда же. */
        $admin = (Auth::current()['role'] ?? '') === 'admin';
        if ($issuer !== '' && !$admin) return self::installLogin($ticket);
        $post = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST'; // CSRF-токен формы проверен в Auth::checkWriteRequest
        if ($issuer !== '' && $ticket !== '' && $post) {
            try {
                $owner = self::redeem($ticket);
                $msg[] = ['ok', 'Реквизиты получены: вход через ' . self::appName() . ' включён.'];
            } catch (\Throwable $e) {
                error_log('XSatsu SSO install: ' . $e->getMessage());
                $msg[] = ['fail', 'Реквизиты забрать не удалось: ' . $e->getMessage()];
            }
        }
        $c = self::client();
        $h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES);
        $app = $h(self::appName());
        $body = '';
        foreach ($msg as [$k, $t]) $body .= '<p class="' . $k . '">' . ($k === 'ok' ? '✓ ' : '✗ ') . $h($t) . '</p>';
        if ($c) {
            $body .= '<p>Сайт подключён к <b>' . $h($c['issuer']) . '</b>' . ($c['installed_at'] ? ' с ' . $h(substr((string)$c['installed_at'], 0, 16)) . ' UTC' : '') . '.</p>';
            if ($owner) $body .= '<p>Владелец установки — <b>' . $h($owner['name'] ?? $owner['login'] ?? '') . '</b>. Войдите: если на сайте уже есть ваша учётная запись (тот же логин или почта), вход свяжется с ней.</p>';
            $body .= '<p><a class="btn" href="login.php">Войти через ' . $app . '</a> <a href="../">На главную</a></p>';
        }
        $csrf = '<input type="hidden" name="csrf" value="' . $h(App::$session['csrf'] ?? '') . '">';
        if ($ticket !== '' && !$post) $body = '<form method="post" action="?">' . $csrf . '<input type="hidden" name="ticket" value="' . $h($ticket) . '"><p>' . ($c ? 'Сайт уже подключён. Заменить реквизиты входа на те, что выдаст ' : 'Подключить сайт к ')
            . '<b>' . $h($issuer) . '</b>?</p><p><button class="btn">' . ($c ? 'Заменить' : 'Подключить') . '</button> <a href="../">Отмена</a></p></form>';
        elseif ($issuer !== '' && !$owner) $body .= '<form method="post" action="?">' . $csrf . '<p>Откройте здесь ссылку установки из карточки портала в ' . $app . ' или вставьте её целиком:</p><input type="text" name="ticket" placeholder="https://…/sso/install.php?ticket=…" autocomplete="off"><p><button class="btn">Подключить</button></p></form>';
        self::page($app, $body);
        return null;
    }
    /* Гостю и обычному пользователю: войти администратором и вернуться к этой же ссылке. */
    private static function installLogin(string $ticket): ?array
    {
        $h = fn($s) => htmlspecialchars((string)$s, ENT_QUOTES);
        $app = $h(self::appName());
        $here = '/sso/install.php' . ($ticket !== '' ? '?ticket=' . rawurlencode($ticket) : '');
        $body = '<p>Подключить вход может только администратор Студии. Войдите и вернитесь на эту страницу.</p><p>'
            . (self::ready() ? '<a class="btn" href="login.php?back=' . $h(rawurlencode($here)) . '">Войти через ' . $app . '</a> ' : '')
            . '<a' . (self::ready() ? '' : ' class="btn"') . ' href="../#/login" target="_blank" rel="noopener">Войти паролем</a> <a href="' . $h($here) . '">Я вошёл</a></p>';
        self::page($app, $body, 403);
        return null;
    }
    private static function page(string $app, string $body, int $status = 200): void
    {
        http_response_code($status);
        header('Content-Type: text/html; charset=utf-8');
        header('X-Frame-Options: DENY');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: same-origin'); // не no-referrer: с ним браузер шлёт у формы Origin: null
        echo '<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Вход через ' . $app . ' — установка</title>'
            . '<style>body{font:15px/1.55 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 20px;color:#111}.ok{color:#15803d}.fail{color:#b91c1c}input{width:100%;padding:9px;border:1px solid #ccd;border-radius:8px;font:inherit}.btn{display:inline-block;padding:8px 16px;border-radius:8px;background:#7a1f2b;color:#fff;text-decoration:none;border:0;font:inherit;cursor:pointer}</style></head>'
            . '<body><h1>Вход через ' . $app . '</h1>' . $body . '</body></html>';
    }

    /** Обменять билет установки на реквизиты и сохранить их. Возвращает владельца установки (или null). Одна точка для
     *  /sso/install.php и админки («Переустановить по ссылке»). */
    public static function redeem(string $ticket): ?array
    {
        $issuer = self::issuer();
        if ($issuer === '') throw new \RuntimeException('адрес провайдера не задан в config.php (sso.issuer)');
        if (preg_match('~[?&]ticket=([^&\s]+)~', $ticket, $m)) $ticket = rawurldecode($m[1]);
        if ($ticket === '' || strlen($ticket) > 300) throw new \RuntimeException('нет билета в ссылке');
        $res = self::http('POST', $issuer . '/portal/bootstrap', ['ticket' => $ticket]);
        $d = json_decode($res['body'], true);
        if ($res['code'] !== 200 || !is_array($d) || empty($d['ok'])) throw new \RuntimeException(is_array($d) && isset($d['error']) ? (string)$d['error'] : 'провайдер ответил ' . $res['code']);
        if (rtrim((string)($d['issuer'] ?? ''), '/') !== $issuer) throw new \RuntimeException('провайдер назвал себя иначе, чем в config.php');
        foreach (['client_id', 'client_secret', 'redirect_uri'] as $k) if (!is_string($d[$k] ?? null) || $d[$k] === '') throw new \RuntimeException('в ответе нет ' . $k);
        $owner = is_array($d['owner'] ?? null) ? $d['owner'] : null;
        /* ON DUPLICATE, а не REPLACE: переустановка меняет реквизиты, но не тумблер «только через TSOY ID». */
        App::q('INSERT INTO sso_client (id, issuer, client_id, client_secret, redirect_uri, post_logout_uri, scopes, portal_name, app_name, owner_sub, owner_login, owner_email, installed_at) VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?)
            ON DUPLICATE KEY UPDATE issuer = VALUES(issuer), client_id = VALUES(client_id), client_secret = VALUES(client_secret), redirect_uri = VALUES(redirect_uri), post_logout_uri = VALUES(post_logout_uri),
              scopes = VALUES(scopes), portal_name = VALUES(portal_name), app_name = VALUES(app_name), owner_sub = VALUES(owner_sub), owner_login = VALUES(owner_login), owner_email = VALUES(owner_email), installed_at = VALUES(installed_at)', [
            $issuer, $d['client_id'], $d['client_secret'], $d['redirect_uri'], (string)($d['post_logout_uri'] ?? ''),
            self::scopes((string)($d['scopes'] ?? '')), mb_substr((string)($d['portal']['name'] ?? ''), 0, 190), mb_substr((string)($d['app_name'] ?? ''), 0, 100),
            mb_substr((string)($owner['sub'] ?? ''), 0, 64), mb_substr((string)($owner['login'] ?? ''), 0, 190), mb_substr((string)($owner['email'] ?? ''), 0, 190), App::now()]);
        self::reset();
        App::audit('sso.install', 'site', '', ['client_id' => $d['client_id']]);
        return $owner;
    }
    /** Сбросить запомненные реквизиты (после записи в sso_client). */
    public static function reset(): void { self::$client = null; }
    /** Реквизиты заданы в config.php (тогда установка по ссылке и смена секрета из админки их не меняют). */
    public static function fromConfig(): bool
    {
        $cfg = (array)(App::$config['sso'] ?? []);
        return ($cfg['client_id'] ?? '') !== '' && ($cfg['client_secret'] ?? '') !== '' && ($cfg['redirect_uri'] ?? '') !== '';
    }

    private static function scopes(string $s): string
    {
        $list = array_values(array_unique(array_filter(preg_split('/\s+/', $s) ?: [], fn($x) => preg_match('/^[a-z_:.]{2,40}$/', $x))));
        if (!in_array('openid', $list, true)) array_unshift($list, 'openid');
        return implode(' ', $list);
    }

    /* ---------- проверка JWT ---------- */
    public static function verifyJwt(string $jwt, array $c): array
    {
        $parts = explode('.', $jwt);
        if (count($parts) !== 3) throw new \RuntimeException('это не JWT');
        [$h64, $p64, $s64] = $parts;
        $header = json_decode(self::unb64u($h64), true);
        $claims = json_decode(self::unb64u($p64), true);
        if (!is_array($header) || !is_array($claims)) throw new \RuntimeException('JWT не разбирается');
        if (($header['alg'] ?? '') !== 'RS256') throw new \RuntimeException('ожидался RS256');
        $kid = (string)($header['kid'] ?? '');
        $sig = self::unb64u($s64);
        if (openssl_verify($h64 . '.' . $p64, $sig, self::keyPem($c['issuer'], $kid, false), OPENSSL_ALGO_SHA256) !== 1
            && openssl_verify($h64 . '.' . $p64, $sig, self::keyPem($c['issuer'], $kid, true), OPENSSL_ALGO_SHA256) !== 1)
            throw new \RuntimeException('подпись не сходится');
        if (rtrim((string)($claims['iss'] ?? ''), '/') !== $c['issuer']) throw new \RuntimeException('iss не совпал');
        $aud = $claims['aud'] ?? '';
        if (!(is_array($aud) ? in_array($c['client_id'], $aud, true) : hash_equals($c['client_id'], (string)$aud))) throw new \RuntimeException('aud не совпал');
        if (isset($claims['exp']) && time() > (int)$claims['exp'] + 60) throw new \RuntimeException('токен просрочен');
        return $claims;
    }

    private static function keyPem(string $issuer, string $kid, bool $refresh): string
    {
        if ($kid === '') throw new \RuntimeException('нет kid');
        $cache = rtrim((string)App::$config['storage_dir'], '/') . '/sso-jwks.json';
        $jwks = !$refresh && is_file($cache) && filemtime($cache) > time() - 86400 ? json_decode((string)file_get_contents($cache), true) : null;
        $find = fn($set) => is_array($set) ? (array_values(array_filter((array)($set['keys'] ?? []), fn($k) => is_array($k) && ($k['kid'] ?? '') === $kid && ($k['kty'] ?? '') === 'RSA'))[0] ?? null) : null;
        if (!$find($jwks)) {
            $res = self::http('GET', $issuer . '/jwks.json');
            $jwks = json_decode($res['body'], true);
            if ($res['code'] !== 200 || !is_array($jwks)) throw new \RuntimeException('JWKS недоступен');
            @file_put_contents($cache, json_encode($jwks), LOCK_EX);
        }
        $k = $find($jwks);
        if (!$k) throw new \RuntimeException('ключ ' . $kid . ' не найден в JWKS');
        $int = function (string $b): string { if ($b !== '' && (ord($b[0]) & 0x80)) $b = "\x00" . $b; return self::asn1(0x02, $b); };
        $rsa = self::asn1(0x30, $int(self::unb64u((string)$k['n'])) . $int(self::unb64u((string)$k['e'])));
        $spki = self::asn1(0x30, self::asn1(0x30, hex2bin('06092a864886f70d0101010500')) . self::asn1(0x03, "\x00" . $rsa));
        return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($spki), 64, "\n") . "-----END PUBLIC KEY-----\n";
    }
    private static function asn1(int $type, string $s): string
    {
        $n = strlen($s);
        $len = $n < 0x80 ? chr($n) : ($n < 0x100 ? "\x81" . chr($n) : "\x82" . chr($n >> 8) . chr($n & 0xFF));
        return chr($type) . $len . $s;
    }
    private static function b64u(string $bin): string { return rtrim(strtr(base64_encode($bin), '+/', '-_'), '='); }
    private static function unb64u(string $s): string
    {
        $d = base64_decode(strtr($s, '-_', '+/'), true);
        if ($d === false) throw new \RuntimeException('base64url');
        return $d;
    }

    /* ---------- HTTP и ответы ---------- */
    /** @return array{code:int, body:string, date:?string} */
    public static function http(string $method, string $url, ?array $form = null, bool $follow = false): array
    {
        if (!preg_match('~^https?://~', $url)) throw new \RuntimeException('адрес провайдера');
        $body = $form !== null ? http_build_query($form) : null;
        $headers = ['Accept: application/json', 'User-Agent: XSatsu-Studio'];
        if ($body !== null) $headers[] = 'Content-Type: application/x-www-form-urlencoded';
        if (function_exists('curl_init')) {
            $ch = curl_init($url);
            $date = null;
            curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_FOLLOWLOCATION => $follow,
                CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$date) { if (stripos($line, 'Date:') === 0) $date = trim(substr($line, 5)); return strlen($line); },
                CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS]);
            if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
            $out = curl_exec($ch);
            $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $err = curl_error($ch);
            if ($out === false) throw new \RuntimeException('провайдер недоступен: ' . $err);
            return ['code' => $code, 'body' => (string)$out, 'date' => $date];
        }
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers), 'content' => $body ?? '', 'timeout' => 15, 'follow_location' => $follow ? 1 : 0, 'ignore_errors' => true]]);
        $out = @file_get_contents($url, false, $ctx);
        if ($out === false) throw new \RuntimeException('провайдер недоступен');
        $code = preg_match('~^HTTP/\S+\s+(\d+)~', (string)($http_response_header[0] ?? ''), $m) ? (int)$m[1] : 0;
        $date = null;
        foreach ($http_response_header ?? [] as $hl) if (stripos($hl, 'Date:') === 0) $date = trim(substr($hl, 5));
        return ['code' => $code, 'body' => $out, 'date' => $date];
    }

    /** Ошибка входа: обратно в Студию, текст покажет она. */
    private static function fail(string $message, string $back = '/'): ?array
    {
        self::redirect(self::withParam($back, 'sso_error', $message));
        return null;
    }
    private static function withParam(string $url, string $key, string $value): string
    {
        $hash = '';
        if (($p = strpos($url, '#')) !== false) { $hash = substr($url, $p); $url = substr($url, 0, $p); }
        return $url . (str_contains($url, '?') ? '&' : '?') . $key . '=' . rawurlencode($value) . $hash;
    }
    /** Только свой путь: «/…», не «//host» и не «/\host». */
    public static function safeBack(string $back): string
    {
        return preg_match('~^/(?![/\\\\])[^\s]*$~', $back) && strlen($back) <= 500 ? $back : '/';
    }
    private static function redirect(string $url): void
    {
        if (PHP_SAPI === 'cli') return;
        http_response_code(302);
        header('Location: ' . $url);
        header('Cache-Control: no-store');
    }
    private static function plain(int $code, string $text): void
    {
        if (PHP_SAPI === 'cli') return;
        http_response_code($code);
        header('Content-Type: text/plain; charset=utf-8');
        echo $text;
    }
    private static function cookie(string $name, string $value, int $expires): void
    {
        if (PHP_SAPI === 'cli') return;
        setcookie($name, $value, ['expires' => $expires, 'path' => '/', 'secure' => (bool)App::$config['cookie_secure'], 'httponly' => true, 'samesite' => 'Lax']);
    }
}
