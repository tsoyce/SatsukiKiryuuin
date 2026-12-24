<?php
/* XSatsu Студия · чат поддержки (4.13): «Помощь» в меню аккаунта. Чат живёт на Tajelo, здесь — только его адрес
 * (настройка сайта supportChat) и билет: сервер подписывает, кто пишет, чтобы отвечающий видел человека, а не гостя.
 * Секрет подписи хранится отдельным ключом и в ответы API не попадает. */
declare(strict_types=1);

namespace XSatsu;

final class Support
{
    /* Только этот сайт: его же пускает frame-src в app/index.html. */
    public const CHAT = '~^https://tajelo\.ru/c/([0-9a-f]{18})$~D';
    private const KEY = 'supportSecret';

    private static function secret(): string
    {
        $row = App::one("SELECT v FROM settings WHERE scope = 'system' AND scope_id = 0 AND k = ?", [self::KEY]);
        $v = $row ? json_decode($row['v'], true) : '';
        return is_string($v) ? $v : '';
    }

    /* PUT v1/admin/support {chat, secret?}: пустой адрес убирает и секрет; секрет без изменений не присылают. */
    public static function put(): array
    {
        Auth::admin();
        $b = App::body();
        $chat = trim((string)($b['chat'] ?? ''));
        $secret = trim((string)($b['secret'] ?? ''));
        if ($chat !== '' && !preg_match(self::CHAT, $chat)) throw new HttpError(422, 'Вставьте код чата из Tajelo: «Чаты для сайтов → Код».');
        if ($secret !== '' && !preg_match('/^[\x21-\x7e]{32,255}$/D', $secret)) throw new HttpError(422, 'Вставьте секрет чата целиком, без пробелов.');
        // Другой чат — другой секрет: старым подписывать нельзя.
        if ($chat === '' || $chat !== Settings::system('supportChat')) App::q("DELETE FROM settings WHERE scope = 'system' AND scope_id = 0 AND k = ?", [self::KEY]);
        Settings::putOne('supportChat', $chat);
        if ($chat !== '' && $secret !== '') Settings::putOne(self::KEY, $secret);
        App::audit('settings', 'system', '', ['supportChat']);
        return self::get();
    }
    public static function get(): array
    {
        Auth::admin();
        return ['chat' => Settings::system('supportChat'), 'signed' => self::secret() !== ''];
    }

    /* GET v1/support/ticket → {ticket}. Пусто — гость: не вошёл, секрета нет или аккаунт не из TSOY ID. Последнее важно:
     * чат группы верит номеру как номеру TSOY ID, местный логин выдал бы себя за чужого человека. */
    public static function ticket(): array
    {
        $u = Auth::current();
        $secret = $u && !empty($u['sso_sub']) ? self::secret() : '';
        if ($secret === '' || !preg_match(self::CHAT, Settings::system('supportChat'), $m)) return ['ticket' => ''];
        $part = static fn(string $s): string => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
        $head = $part('{"alg":"HS256","typ":"JWT"}') . '.' . $part(json_encode([
            'aud' => $m[1], 'sub' => (string)$u['sso_sub'], 'name' => (string)($u['name'] ?: $u['login']),
            'email' => (string)($u['email'] ?? ''), 'exp' => time() + 300,
        ], JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR));
        return ['ticket' => $head . '.' . $part(hash_hmac('sha256', $head, $secret, true))];
    }
}
