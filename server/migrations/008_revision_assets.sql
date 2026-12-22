-- XSatsu Студия 4.7 · файлы прошлых версий: какие картинки, PDF и шрифты нужны версиям из истории.
-- Без этого обслуживание удаляло файл, как только его убирали из текущей версии, и вернуться к прошлой было нельзя.
-- Старые версии (assets_known = 0) разбирают bin/migrate.php и обслуживание — см. Assets::indexRevisions().
CREATE TABLE IF NOT EXISTS project_revision_assets (
  project_id VARCHAR(64) NOT NULL,
  revision INT UNSIGNED NOT NULL,
  sha256 CHAR(64) NOT NULL,
  PRIMARY KEY (project_id, revision, sha256),
  KEY ix_pra_sha (sha256),
  CONSTRAINT fk_pra_revision FOREIGN KEY (project_id, revision) REFERENCES project_revisions(project_id, revision) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
ALTER TABLE project_revisions
  ADD COLUMN IF NOT EXISTS assets_known TINYINT(1) NOT NULL DEFAULT 0;
