-- XSatsu Студия 4.6 · «Вход только через TSOY ID»: тумблер живёт рядом с реквизитами моста — отключили мост, выключился и он.
ALTER TABLE sso_client
  ADD COLUMN IF NOT EXISTS sso_only TINYINT(1) NOT NULL DEFAULT 0;
