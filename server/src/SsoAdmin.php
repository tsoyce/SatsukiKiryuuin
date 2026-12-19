<?php
/* XSatsu Студия · админка → «Вход через TSOY ID»: что настроено, проверка связи, смена секрета, переустановка по ссылке,
 * отключение. Значение секрета не отдаётся никогда — только «есть» и длина (integration.md §12). */
declare(strict_types=1);

namespace XSatsu;

final class SsoAdmin
{
    public static function get(): array
    {
        Auth::admin();
        $c = Sso::client();
        $since = App::now(-30 * 86400);
        $n = fn(string $sql, array $a = []) => (int)(App::one($sql, $a)['n'] ?? 0);
        $events = App::all("SELECT at, action, target_id, detail FROM audit_log WHERE action IN ('sso.event','sso.install','sso.link','sso.role','sso.secret','sso.off','sso.only') ORDER BY id DESC LIMIT 8");
        return [
            'issuer' => Sso::issuer(),
            'name' => Sso::appName(),
            'enabled' => $c !== null,
            'source' => $c ? (Sso::fromConfig() ? 'config' : 'install') : null,
            'clientId' => $c['client_id'] ?? null,
            'redirectUri' => $c['redirect_uri'] ?? null,
            'postLogoutUri' => $c['post_logout_uri'] ?? null,
            'backchannelUri' => self::origin() !== '' ? self::origin() . '/sso/backchannel.php' : null,
            'scopes' => $c['scopes'] ?? null,
            'portalName' => $c['portal_name'] ?? null,
            'installedAt' => App::iso($c['installed_at'] ?? null),
            'owner' => $c && ($c['owner_login'] ?? '') !== '' ? ['login' => $c['owner_login'], 'email' => $c['owner_email']] : null,
            'only' => Sso::only(),
            'meLinked' => !empty(App::$user['sso_sub']),
            'localLogin' => !empty(App::$config['sso']['local_login']),
            'secret' => $c ? ['set' => $c['client_secret'] !== '', 'length' => strlen((string)$c['client_secret'])] : null,
            'stats' => [
                'linked' => $n('SELECT COUNT(*) n FROM users WHERE sso_sub IS NOT NULL'),
                'admins' => $n("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND role_source = 'sso'"),
                'blocked' => $n('SELECT COUNT(*) n FROM users WHERE sso_blocked = 1'),
                'logins30' => $n("SELECT COUNT(*) n FROM audit_log WHERE action = 'login' AND at > ? AND detail LIKE '%\"via\":\"sso\"%'", [$since]),
                'sessions' => $n('SELECT COUNT(*) n FROM sessions WHERE sso_sid IS NOT NULL AND expires_at > ?', [App::now()]),
            ],
            'events' => array_map(fn($e) => ['at' => App::iso($e['at']), 'action' => $e['action'], 'target' => $e['target_id'], 'detail' => $e['detail'] ? json_decode($e['detail'], true) : null], $events),
        ];
    }

    /** Проверка связи: ходит к провайдеру и к самому сайту, ничего не сохраняет. Строка — [что, ok|warn|fail, подробности]. */
    public static function check(): array
    {
        Auth::admin();
        $c = Sso::client();
        $issuer = Sso::issuer();
        $rows = [];
        $add = function (string $what, string $state, string $detail = '') use (&$rows) { $rows[] = ['what' => $what, 'state' => $state, 'detail' => $detail]; };
        $try = function (callable $fn) { try { return $fn(); } catch (\Throwable $e) { return ['code' => 0, 'body' => '', 'date' => null, 'error' => $e->getMessage()]; } };
        if ($issuer === '') { $add('Адрес провайдера', 'fail', 'не задан в config.php (sso.issuer)'); return ['rows' => $rows]; }
        $add('Адрес провайдера', 'ok', $issuer);
        if (!$c) { $add('Реквизиты портала', 'fail', 'нет: откройте ссылку установки из карточки портала'); }
        else {
            $add('Реквизиты портала', 'ok', $c['client_id'] . (Sso::fromConfig() ? ' · из config.php' : ' · получены по ссылке установки'));
            $add('Секрет клиента', $c['client_secret'] !== '' ? 'ok' : 'fail', $c['client_secret'] !== '' ? 'есть, ' . strlen((string)$c['client_secret']) . ' знаков' : 'нет');
            $r = $try(fn() => Sso::http('POST', $issuer . '/token', ['grant_type' => 'authorization_code', 'code' => 'xs-check-' . bin2hex(random_bytes(6)), 'redirect_uri' => $c['redirect_uri'], 'client_id' => $c['client_id'], 'client_secret' => $c['client_secret'], 'code_verifier' => str_repeat('a', 43)]));
            $err = (string)(json_decode($r['body'], true)['error'] ?? '');
            $add('Провайдер принимает секрет', $r['code'] === 0 ? 'fail' : ($err === 'invalid_client' ? 'fail' : 'ok'), $r['code'] === 0 ? ($r['error'] ?? 'нет связи') : ($err === 'invalid_client' ? 'секрет не принят — переустановите по ссылке или введите новый' : 'да (' . ($err ?: $r['code']) . ')'));
            $add('Права в токене (scope roles)', str_contains(' ' . $c['scopes'] . ' ', ' roles ') ? 'ok' : 'warn', $c['scopes']);
            $origin = self::origin();
            $add('Адрес возврата на этом сайте', $origin === '' || str_starts_with($c['redirect_uri'], $origin . '/') ? 'ok' : 'warn', $c['redirect_uri']);
            $q = http_build_query(['response_type' => 'code', 'client_id' => $c['client_id'], 'redirect_uri' => $c['redirect_uri'], 'scope' => 'openid', 'state' => 'xs-check', 'code_challenge' => str_repeat('A', 43), 'code_challenge_method' => 'S256']);
            $r = $try(fn() => Sso::http('GET', $issuer . '/authorize?' . $q));
            $add('Провайдер знает адрес возврата', in_array($r['code'], [302, 303], true) ? 'ok' : 'fail', $r['code'] === 0 ? ($r['error'] ?? 'нет связи') : ($r['code'] === 400 ? 'нет — добавьте ' . $c['redirect_uri'] . ' в карточку портала' : 'ответ ' . $r['code']));
        }
        $r = $try(fn() => Sso::http('GET', $issuer . '/.well-known/openid-configuration'));
        $disc = json_decode($r['body'], true);
        $add('Discovery провайдера', $r['code'] === 200 && rtrim((string)($disc['issuer'] ?? ''), '/') === $issuer ? 'ok' : 'fail', $r['code'] === 0 ? ($r['error'] ?? 'нет связи') : 'ответ ' . $r['code']);
        if ($r['date'] ?? null) {
            $skew = abs(time() - (int)strtotime((string)$r['date']));
            $add('Часы сходятся', $skew <= 60 ? 'ok' : 'fail', 'расхождение ' . $skew . ' с');
        }
        $r = $try(fn() => Sso::http('GET', $issuer . '/jwks.json'));
        $keys = count((array)(json_decode($r['body'], true)['keys'] ?? []));
        $add('Ключи подписи (JWKS)', $r['code'] === 200 && $keys > 0 ? 'ok' : 'fail', $r['code'] === 200 ? 'ключей: ' . $keys : ($r['error'] ?? 'ответ ' . $r['code']));
        $origin = self::origin();
        if ($origin !== '') {
            $r = $try(fn() => Sso::http('GET', $origin . '/.well-known/sso-portal.json'));
            $man = json_decode($r['body'], true);
            $add('Манифест портала', $r['code'] === 200 && ($man['sso_portal'] ?? null) === 1 ? 'ok' : 'warn', $r['code'] === 200 ? 'ролей: ' . count((array)($man['roles'] ?? [])) : 'ответ ' . ($r['code'] ?: ($r['error'] ?? 'нет связи')));
            $r = $try(fn() => Sso::http('POST', $origin . '/sso/backchannel.php', []));
            $add('Приёмник событий', $r['code'] === 400 && str_contains($r['body'], 'event_token') ? 'ok' : 'warn', $r['code'] ? 'ответ ' . $r['code'] : ($r['error'] ?? 'нет связи'));
        }
        return ['rows' => $rows];
    }

    /** Новый секрет вручную: сначала проверяем у провайдера, неверный не сохраняем — вход продолжит работать на старом. */
    public static function secret(): array
    {
        Auth::admin();
        $c = Sso::client();
        if (!$c) throw new HttpError(409, 'Вход через ' . Sso::appName() . ' ещё не установлен: откройте ссылку установки.');
        if (Sso::fromConfig()) throw new HttpError(409, 'Реквизиты заданы в config.php на сервере — меняйте секрет там.');
        $secret = trim((string)(App::body()['secret'] ?? ''));
        if ($secret === '' || strlen($secret) > 255 || preg_match('/\s/', $secret)) throw new HttpError(422, 'Вставьте секрет клиента целиком, без пробелов.');
        $r = Sso::http('POST', $c['issuer'] . '/token', ['grant_type' => 'authorization_code', 'code' => 'xs-check-' . bin2hex(random_bytes(6)), 'redirect_uri' => $c['redirect_uri'], 'client_id' => $c['client_id'], 'client_secret' => $secret, 'code_verifier' => str_repeat('a', 43)]);
        if ($r['code'] === 0) throw new HttpError(502, 'Провайдер не отвечает — секрет не сохранён.');
        if ((json_decode($r['body'], true)['error'] ?? '') === 'invalid_client') throw new HttpError(422, 'Провайдер не принял этот секрет — он не сохранён, вход работает на прежнем.');
        App::q('UPDATE sso_client SET client_secret = ? WHERE id = 1', [$secret]);
        Sso::reset();
        App::audit('sso.secret', 'site');
        return self::get();
    }

    /** Переустановка по ссылке установки из карточки портала (то же, что /sso/install.php). */
    public static function install(): array
    {
        Auth::admin();
        if (Sso::fromConfig()) throw new HttpError(409, 'Реквизиты заданы в config.php на сервере — установка по ссылке их не меняет.');
        try { Sso::redeem(App::str(App::body(), 'link', 1000, true)); }
        catch (HttpError $e) { throw $e; }
        catch (\Throwable $e) { throw new HttpError(422, 'Реквизиты забрать не удалось: ' . $e->getMessage()); }
        return self::get();
    }

    /** Тумблер «Вход только через TSOY ID». Включить можно, только войдя через провайдера сами: так видно, что вход
     *  работает и что у включающего есть дорога обратно. Запасной вход паролем у администраторов остаётся. */
    public static function only(): array
    {
        $me = Auth::admin();
        if (!Sso::ready()) throw new HttpError(409, 'Сначала установите вход через ' . Sso::appName() . '.');
        if (Sso::fromConfig()) throw new HttpError(409, 'Реквизиты заданы в config.php — тумблер там же: sso.only.');
        $on = (bool)(App::body()['on'] ?? false);
        if ($on && empty($me['sso_sub'])) throw new HttpError(422, 'Сначала войдите в Студию через ' . Sso::appName() . ' сами — так видно, что вход работает.');
        App::q('UPDATE sso_client SET sso_only = ? WHERE id = 1', [$on ? 1 : 0]);
        Sso::reset();
        App::audit('sso.only', 'site', '', ['on' => $on]);
        return self::get();
    }

    /** Отключить: реквизиты стираются, кнопка входа пропадает. Связи людей (sub) остаются — после переустановки вход их узнает. */
    public static function disable(): array
    {
        Auth::admin();
        if (Sso::fromConfig()) throw new HttpError(409, 'Реквизиты заданы в config.php на сервере — уберите их там.');
        App::q('DELETE FROM sso_client WHERE id = 1');
        Sso::reset();
        App::audit('sso.off', 'site');
        return self::get();
    }

    private static function origin(): string { return rtrim((string)App::$config['public_origin'], '/'); }
}
