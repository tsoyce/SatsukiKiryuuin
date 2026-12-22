<?php
/* XSatsu Студия · резервная копия средствами самого PHP: дамп базы + файлы storage/assets → storage/backups/xsatsu-*.tar.gz.
 * v4.7: раньше копию делали mysqldump и tar через exec. Cron пользователя на сервере работает в закрытом окружении, где
 * этих программ нет, и ночная копия не получалась ни разу. Теперь внешние программы не нужны вовсе.
 * Архив — обычный: tar -xzf, внутри xsatsu-<время>.sql (восстановление: mysql xsatsu < файл.sql) и assets/. */
declare(strict_types=1);

namespace XSatsu;

use PDO;

final class Backup
{
    public const KEEP_DAYS = 14;
    public const KEEP_MIN = 3;        // столько последних копий не удаляем, даже если они старые
    private const BATCH = 1 << 20;    // INSERT не длиннее ~1 МБ (плюс одна запись): влезает в max_allowed_packet

    public static function dir(): string { return rtrim((string)App::$config['storage_dir'], '/') . '/backups'; }

    /** Готовые копии, новые сверху. @return string[] пути */
    public static function files(): array
    {
        $list = glob(self::dir() . '/xsatsu-*.tar.gz') ?: [];
        usort($list, fn($a, $b) => [filemtime($b), $b] <=> [filemtime($a), $a]);
        return $list;
    }

    /** Сделать копию и записать итог в «Фоновые задачи». @return array{name:string,bytes:int,tables:int,rows:int,files:int,damaged:int} */
    public static function run(): array
    {
        Jobs::start('backup');
        try { $r = self::make(); }
        catch (\Throwable $e) { Jobs::finish('backup', false, $e->getMessage()); throw $e; }
        Jobs::finish('backup', true, self::describe($r));
        return $r;
    }
    public static function describe(array $r): string
    {
        return "{$r['name']} · " . round($r['bytes'] / 1048576, 1) . " МБ · таблиц: {$r['tables']}, записей: {$r['rows']}, файлов: {$r['files']}" . ($r['damaged'] ? " · повреждены в хранилище: {$r['damaged']}" : '');
    }

    private static function make(): array
    {
        $dir = self::dir();
        if (!is_dir($dir) && !@mkdir($dir, 0750, true) && !is_dir($dir)) throw new \RuntimeException('Не создаётся папка копий: ' . $dir);
        if (!function_exists('gzopen')) throw new \RuntimeException('В PHP нет расширения zlib.');
        // Отдельное соединение: снимок базы держится всю копию, а статус задачи пишется рядом.
        $db = App::connect([PDO::MYSQL_ATTR_USE_BUFFERED_QUERY => false]);
        $locked = $db->query("SELECT GET_LOCK(CONCAT('xsatsu-backup-', DATABASE()), 0)")->fetchAll(PDO::FETCH_COLUMN)[0];
        if ((int)$locked !== 1) throw new HttpError(409, 'Копия уже делается.');
        self::sweep($dir);
        $base = 'xsatsu-' . gmdate('Ymd-His');
        $sql = "$dir/$base.sql"; $part = "$dir/$base.tar.gz.part"; $tar = "$dir/$base.tar.gz";
        try {
            [$assets, $need] = self::assets();
            $free = @disk_free_space($dir);
            if ($free !== false && $free < $need + 200 * 1048576) throw new \RuntimeException('Не хватает места для копии: свободно ' . round($free / 1048576) . ' МБ, нужно около ' . round($need / 1048576 + 200) . ' МБ.');
            [$tables, $rows] = self::dump($db, $sql);
            $files = self::pack($part, $sql, $base . '.sql', $assets);
            $bad = self::verify($part, $base . '.sql', (int)filesize($sql), $files);
            chmod($part, 0600); // внутри хэши паролей и секрет входа через TSOY ID
            if (!rename($part, $tar)) throw new \RuntimeException('Не удалось сохранить архив.');
        } finally { @unlink($sql); @unlink($part); }
        self::prune();
        clearstatcache();
        return ['name' => basename($tar), 'bytes' => (int)filesize($tar), 'tables' => $tables, 'rows' => $rows, 'files' => $files, 'damaged' => $bad];
    }

    /* Остатки прерванных копий. */
    private static function sweep(string $dir): void
    {
        foreach (array_merge(glob("$dir/xsatsu-*.sql") ?: [], glob("$dir/xsatsu-*.part") ?: []) as $f) if (filemtime($f) < time() - 3600) @unlink($f);
    }
    private static function prune(): void
    {
        foreach (array_slice(self::files(), self::KEEP_MIN) as $f) if (filemtime($f) < time() - self::KEEP_DAYS * 86400) @unlink($f);
    }

    /* ---------- база ---------- */
    private static function dump(PDO $db, string $file): array
    {
        $out = fopen($file, 'wb');
        if (!$out) throw new \RuntimeException('Не удалось создать ' . basename($file));
        chmod($file, 0600);
        $w = function (string $s) use ($out): void { if (fwrite($out, $s) !== strlen($s)) throw new \RuntimeException('Запись копии прервалась: место на диске?'); };
        $id = fn(string $n): string => '`' . str_replace('`', '``', $n) . '`';
        $db->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        $db->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT'); // все таблицы — на один момент, сайт при этом работает
        $w("-- XSatsu Студия " . App::VERSION . ' · ' . gmdate('Y-m-d H:i:s') . " UTC\nSET NAMES utf8mb4;\nSET time_zone = '+00:00';\nSET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';\nSET FOREIGN_KEY_CHECKS = 0;\nSET UNIQUE_CHECKS = 0;\n");
        $tables = $db->query("SELECT table_name FROM information_schema.TABLES WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' ORDER BY table_name")->fetchAll(PDO::FETCH_COLUMN);
        if (!$tables) throw new \RuntimeException('В базе нет таблиц.');
        $total = 0;
        foreach ($tables as $t) {
            $create = $db->query('SHOW CREATE TABLE ' . $id($t))->fetchAll(PDO::FETCH_NUM)[0][1];
            $w("\nDROP TABLE IF EXISTS " . $id($t) . ";\n$create;\n");
            $st = $db->prepare("SELECT column_name, data_type FROM information_schema.COLUMNS WHERE table_schema = DATABASE() AND table_name = ? AND extra NOT LIKE '%GENERATED%' ORDER BY ordinal_position");
            $st->execute([$t]);
            $types = $st->fetchAll(PDO::FETCH_KEY_PAIR);
            $binary = array_map(fn($x) => (bool)preg_match('/blob|binary|bit/i', (string)$x), array_values($types));
            $cols = implode(', ', array_map($id, array_keys($types)));
            $buf = '';
            foreach ($db->query("SELECT $cols FROM " . $id($t), PDO::FETCH_NUM) as $row) {
                $vals = [];
                foreach ($row as $i => $v) $vals[] = $v === null ? 'NULL' : (is_int($v) ? (string)$v : (is_float($v) ? json_encode($v) : ($binary[$i] ? ($v === '' ? "''" : '0x' . bin2hex((string)$v)) : $db->quote((string)$v))));
                $line = '(' . implode(',', $vals) . ')';
                if ($buf !== '' && strlen($buf) + strlen($line) > self::BATCH) { $w($buf . ";\n"); $buf = ''; }
                $buf .= ($buf === '' ? 'INSERT INTO ' . $id($t) . " ($cols) VALUES\n" : ",\n") . $line;
                $total++;
            }
            if ($buf !== '') $w($buf . ";\n");
        }
        $db->exec('COMMIT');
        $w("\nSET FOREIGN_KEY_CHECKS = 1;\nSET UNIQUE_CHECKS = 1;\n-- Копия полная\n");
        fclose($out);
        return [count($tables), $total];
    }

    /* ---------- файлы ---------- */
    /** @return array{0: array<string,string>, 1: int} имя в архиве → путь; всего байт */
    private static function assets(): array
    {
        $list = []; $bytes = 0;
        foreach (glob(Assets::dir() . '/[0-9a-f][0-9a-f]', GLOB_ONLYDIR) ?: [] as $d)
            foreach (scandir($d) ?: [] as $f) if (Assets::validSha($f)) { $list['assets/' . basename($d) . '/' . $f] = "$d/$f"; $bytes += (int)@filesize("$d/$f"); }
        return [$list, $bytes];
    }

    private static function pack(string $part, string $sql, string $sqlName, array $assets): int
    {
        $gz = gzopen($part, 'wb5');
        if (!$gz) throw new \RuntimeException('Не удалось создать архив.');
        self::entry($gz, $sqlName, $sql);
        $n = 0;
        foreach ($assets as $name => $path) if (self::entry($gz, $name, $path)) $n++;
        self::write($gz, str_repeat("\0", 1024));
        if (!gzclose($gz)) throw new \RuntimeException('Архив не дописался: место на диске?');
        return $n;
    }
    /** @param resource $gz */
    private static function write($gz, string $s): void
    {
        if (gzwrite($gz, $s) !== strlen($s)) throw new \RuntimeException('Запись архива прервалась: место на диске?');
    }
    /** Одна запись tar (ustar). Файл, который успели удалить, пропускаем. @param resource $gz */
    private static function entry($gz, string $name, string $path): bool
    {
        $in = @fopen($path, 'rb');
        if (!$in) { if (is_file($path)) throw new \RuntimeException('Не читается файл ' . $name); return false; }
        $st = fstat($in);
        $size = (int)$st['size'];
        if ($size >= 8 ** 11) throw new \RuntimeException('Файл больше 8 ГБ: ' . $name);
        $h = str_pad($name, 100, "\0") . sprintf("%07o\0%07o\0%07o\0%011o\0%011o\0", 0600, 0, 0, $size, $st['mtime']) . '        0' . str_repeat("\0", 100) . "ustar\x0000" . str_repeat("\0", 247);
        self::write($gz, substr_replace($h, sprintf("%06o\0 ", array_sum(unpack('C*', $h))), 148, 8));
        $left = $size;
        while ($left > 0 && ($b = fread($in, min($left, 1 << 18))) !== false && $b !== '') { self::write($gz, $b); $left -= strlen($b); }
        fclose($in);
        if ($left > 0) throw new \RuntimeException('Файл изменился во время копирования: ' . $name);
        if ($size % 512) self::write($gz, str_repeat("\0", 512 - $size % 512));
        return true;
    }

    /* Готовый архив перечитываем целиком: дамп на месте и дописан, все файлы внутри. Имя файла — его хэш: испорченные
       в самом хранилище считаем и называем в итоге, но копию из-за них не бросаем. */
    private static function verify(string $part, string $sqlName, int $sqlSize, int $files): int
    {
        $gz = gzopen($part, 'rb');
        $read = function (int $n) use ($gz): string { $s = ''; while (strlen($s) < $n && ($b = gzread($gz, $n - strlen($s))) !== false && $b !== '') $s .= $b; if (strlen($s) !== $n) throw new \RuntimeException('Архив повреждён.'); return $s; };
        $n = 0; $bad = 0; $sqlOk = false;
        while (true) {
            $h = $read(512);
            if (trim($h, "\0") === '') break;
            $name = rtrim(substr($h, 0, 100), "\0"); $size = (int)octdec(substr($h, 124, 11));
            $ctx = hash_init('sha256'); $tail = ''; $left = $size;
            while ($left > 0) { $b = $read(min($left, 1 << 18)); hash_update($ctx, $b); $tail = substr($tail . $b, -64); $left -= strlen($b); }
            if ($size % 512) $read(512 - $size % 512);
            if ($name === $sqlName) $sqlOk = $size === $sqlSize && str_contains($tail, '-- Копия полная');
            else { if (hash_final($ctx) !== basename($name)) $bad++; $n++; }
        }
        gzclose($gz);
        if (!$sqlOk || $n !== $files) throw new \RuntimeException('Проверка архива не прошла.');
        return $bad;
    }
}
