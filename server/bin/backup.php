<?php
/* Резервная копия: база + файлы проектов → storage/backups/xsatsu-*.tar.gz, хранится 14 дней (см. src/Backup.php).
 * Пример cron: 15 3 * * * /opt/brainycp/php84/bin/php /home/tsoy/xsatsu/server/bin/backup.php */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit(1);
require dirname(__DIR__) . '/src/bootstrap.php';
use XSatsu\Backup;
try { echo gmdate('Y-m-d H:i') . ' Готово: ' . Backup::describe(Backup::run()) . "\n"; }
catch (\Throwable $e) { fwrite(STDERR, gmdate('Y-m-d H:i') . ' Ошибка резервной копии: ' . $e->getMessage() . "\n"); exit(1); }
