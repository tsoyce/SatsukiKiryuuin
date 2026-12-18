-- XSatsu Студия 4.4 · вход через TSOY ID (OIDC): связь пользователя с аккаунтом провайдера (sub),
-- откуда роль (своя или от провайдера), сессия провайдера (sid — для выхода по событию), одноразовые state входа,
-- реквизиты портала, полученные по ссылке установки.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS sso_sub VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS role_source ENUM('local','sso') NOT NULL DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS sso_blocked TINYINT(1) NOT NULL DEFAULT 0,
  ADD UNIQUE KEY IF NOT EXISTS uq_users_sso_sub (sso_sub);

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS sso_sid VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS id_token TEXT NULL,
  ADD KEY IF NOT EXISTS ix_sessions_sso_sid (sso_sid);

CREATE TABLE IF NOT EXISTS sso_states (
  state_hash CHAR(64) NOT NULL PRIMARY KEY,
  nonce VARCHAR(64) NOT NULL,
  verifier VARCHAR(128) NOT NULL,
  back VARCHAR(500) NOT NULL DEFAULT '/',
  created_at DATETIME NOT NULL,
  KEY ix_sso_states_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sso_client (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  issuer VARCHAR(190) NOT NULL,
  client_id VARCHAR(190) NOT NULL,
  client_secret VARCHAR(255) NOT NULL,
  redirect_uri VARCHAR(500) NOT NULL,
  post_logout_uri VARCHAR(500) NOT NULL DEFAULT '',
  scopes VARCHAR(500) NOT NULL DEFAULT 'openid profile email roles',
  portal_name VARCHAR(190) NOT NULL DEFAULT '',
  app_name VARCHAR(100) NOT NULL DEFAULT '',
  owner_sub VARCHAR(64) NOT NULL DEFAULT '',
  owner_login VARCHAR(190) NOT NULL DEFAULT '',
  owner_email VARCHAR(190) NOT NULL DEFAULT '',
  installed_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
