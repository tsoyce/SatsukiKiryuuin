<?php
/* Заглушка для web-root: сайт/sso/<имя>.php (login, callback, backchannel, install) → маршрут v1/sso/<имя> сервера,
 * который лежит вне web-root. Путь XS_SERVER_DIR подставляет скрипт выкладки. Адреса /sso/… — те, что TSOY ID
 * по умолчанию записывает в карточку портала. */
$_GET['r'] = '/v1/sso/' . basename(__FILE__, '.php');
require '__XS_SERVER_DIR__/public/index.php';
