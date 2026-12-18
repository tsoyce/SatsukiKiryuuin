<?php
/* Поддельный провайдер входа для tests/sso.test.cjs: php -S 127.0.0.1:8098 tests/fake-idp.php
 * Ключ RS256 — в каталоге FAKE_IDP_DIR. Код авторизации — base64url(JSON) с claims и code_challenge: тест
 * собирает его сам, а /token проверяет PKCE, секрет и адрес возврата и подписывает id_token. */
declare(strict_types=1);

$dir = getenv('FAKE_IDP_DIR') ?: sys_get_temp_dir();
$issuer = 'http://' . $_SERVER['HTTP_HOST'];
$keyFile = $dir . '/idp-key.pem';
if (!is_file($keyFile)) {
    $k = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
    openssl_pkey_export($k, $pem);
    file_put_contents($keyFile, $pem);
}
$key = openssl_pkey_get_private((string)file_get_contents($keyFile));
$b64 = fn(string $s) => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
$unb64 = fn(string $s) => (string)base64_decode(strtr($s, '-_', '+/'));
$sign = function (array $claims) use ($key, $b64): string {
    $h = $b64(json_encode(['alg' => 'RS256', 'typ' => 'JWT', 'kid' => 'k1']));
    $p = $b64(json_encode($claims, JSON_UNESCAPED_UNICODE));
    openssl_sign("$h.$p", $sig, $key, OPENSSL_ALGO_SHA256);
    return "$h.$p." . $b64($sig);
};
$json = function (array $data, int $code = 200): void {
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
};
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
const CLIENT_ID = 'xsatsu-test';
const SECRET = 's3cret';
$rp = getenv('FAKE_RP') ?: 'http://127.0.0.1:8099';

if ($path === '/jwks.json') {
    $d = openssl_pkey_get_details($key);
    $json(['keys' => [['kty' => 'RSA', 'kid' => 'k1', 'alg' => 'RS256', 'use' => 'sig', 'n' => $b64($d['rsa']['n']), 'e' => $b64($d['rsa']['e'])]]]);
} elseif ($path === '/portal/bootstrap') {
    if (($_POST['ticket'] ?? '') !== 'good-ticket') { $json(['ok' => false, 'error' => 'Ссылка установки недействительна или уже использована.'], 403); return; }
    $json(['ok' => true, 'app_name' => 'TSOY ID', 'issuer' => getenv('FAKE_ISSUER_LIE') ?: $issuer, 'client_id' => CLIENT_ID, 'client_secret' => SECRET, 'users_secret' => '',
        'redirect_uri' => $rp . '/sso/callback.php', 'post_logout_uri' => $rp . '/', 'backchannel_uri' => $rp . '/sso/backchannel.php',
        'scopes' => 'openid profile email roles', 'portal' => ['name' => 'XSatsu', 'slug' => 'xsatsu', 'base_url' => $rp],
        'owner' => ['sub' => 'owner-sub', 'login' => 'admin', 'email' => '', 'name' => 'Артём']]);
} elseif ($path === '/token') {
    if (($_POST['client_id'] ?? '') !== CLIENT_ID || ($_POST['client_secret'] ?? '') !== SECRET) { $json(['error' => 'invalid_client'], 401); return; }
    $code = json_decode($unb64((string)($_POST['code'] ?? '')), true);
    if (!is_array($code)) { $json(['error' => 'invalid_grant'], 400); return; }
    if (($_POST['redirect_uri'] ?? '') !== $rp . '/sso/callback.php') { $json(['error' => 'invalid_grant', 'error_description' => 'redirect_uri'], 400); return; }
    if ($b64(hash('sha256', (string)($_POST['code_verifier'] ?? ''), true)) !== ($code['challenge'] ?? '')) { $json(['error' => 'invalid_grant', 'error_description' => 'pkce'], 400); return; }
    $claims = $code['claims'] + ['iss' => $issuer, 'aud' => CLIENT_ID, 'iat' => time(), 'exp' => time() + 300];
    $json(['access_token' => 'at', 'token_type' => 'Bearer', 'expires_in' => 300, 'id_token' => $sign($claims)]);
} elseif ($path === '/.well-known/openid-configuration') {
    $json(['issuer' => $issuer, 'authorization_endpoint' => $issuer . '/authorize', 'token_endpoint' => $issuer . '/token', 'jwks_uri' => $issuer . '/jwks.json']);
} elseif ($path === '/authorize') {
    /* Только для проверки связи: знает ли провайдер адрес возврата. */
    if (($_GET['client_id'] ?? '') === CLIENT_ID && ($_GET['redirect_uri'] ?? '') === $rp . '/sso/callback.php') { http_response_code(302); header('Location: ' . $issuer . '/login'); }
    else $json(['error' => 'invalid_request'], 400);
} elseif ($path === '/sign') {
    /* Только для теста: подписать событие (backchannel) этим ключом. */
    $claims = json_decode((string)file_get_contents('php://input'), true) + ['iss' => $issuer, 'aud' => CLIENT_ID, 'iat' => time(), 'exp' => time() + 120];
    $json(['token' => $sign($claims)]);
} else {
    $json(['error' => 'not_found'], 404);
}
