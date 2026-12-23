/* XSatsu Студия · сборка выпуска: node tools/build.cjs <куда>
 * Берёт app/ и кладёт рядом готовый сайт: скрипты и стили склеены в файлы build/имя.<отпечаток>.js|css,
 * index.html ссылается на них, sw.js знает их список. Без зависимостей и без сжатия кода: сжимает веб-сервер.
 * В разработке сборка не нужна — app/ работает как есть, и выложить можно тоже как есть.
 *
 * Что куда попадает, решает index.html:
 *   <script defer src="…">                              → build/studio.<…>.js (по порядку);
 *   <script defer data-separate … >                     → остаётся отдельным файлом;
 *   <script type="text/xs-lib" data-lib="имя" src="…">  → build/имя.<…>.js, грузится по надобности (XS.lib);
 *   <link rel="stylesheet" href="…">                    → build/studio.<…>.css. */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');

function build(appDir, outDir) {
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error('Папка сборки не пустая: ' + outDir);
  fs.cpSync(appDir, outDir, {recursive: true});
  const read = url => fs.readFileSync(path.join(appDir, url.split('?')[0]), 'utf8');
  fs.mkdirSync(path.join(outDir, 'build'));
  const emit = (name, ext, text) => {
    const file = 'build/' + name + '.' + crypto.createHash('sha256').update(text).digest('hex').slice(0, 12) + '.' + ext;
    fs.writeFileSync(path.join(outDir, file), text);
    return file;
  };
  // «;» между файлами: последний без точки с запятой не склеится со скобкой следующего, а чужой 'use strict' не станет общим.
  const joinJs = urls => urls.map(u => ';/* ' + u.split('?')[0] + ' */\n' + read(u).replace(/^\uFEFF/, '').replace(/\n\/\/# sourceMappingURL=.*\s*$/, '\n') + '\n').join('');

  let html = fs.readFileSync(path.join(appDir, 'index.html'), 'utf8');
  const main = [], css = [], libs = new Map();
  const drop = '\u0000';
  html = html.replace(/[ \t]*<script\b([^>]*)><\/script>\r?\n/g, (tag, attrs) => {
    const src = /\bsrc="([^"]+)"/.exec(attrs)?.[1], lib = /\bdata-lib="([^"]+)"/.exec(attrs)?.[1];
    if (!src || /^https?:/.test(src)) throw new Error('Непонятный скрипт в index.html: ' + tag.trim());
    if (lib) { const first = !libs.has(lib); if (first) libs.set(lib, []); libs.get(lib).push(src); return first ? drop + 'lib:' + lib + drop : ''; }
    if (/\bdata-separate\b/.test(attrs)) return tag;
    main.push(src); return main.length === 1 ? drop + 'main' + drop : '';
  });
  html = html.replace(/[ \t]*<link rel="stylesheet" href="([^"]+)">\r?\n/g, (tag, href) => { css.push(href); return css.length === 1 ? drop + 'css' + drop : ''; });
  if (!main.length || !css.length) throw new Error('В index.html не нашлись скрипты или стили.');
  for (const u of css) if (/url\(\s*["']?(?!data:|["']?data:)/.test(read(u))) throw new Error('В ' + u + ' есть относительный url(): после склейки он сломается.');

  const js = emit('studio', 'js', joinJs(main)), style = emit('studio', 'css', css.map(read).join('\n')), lazy = [];
  html = html.replace(drop + 'main' + drop, '  <script defer src="' + js + '"></script>\n').replace(drop + 'css' + drop, '  <link rel="stylesheet" href="' + style + '">\n');
  for (const [name, urls] of libs) {
    const file = emit(name, 'js', joinJs(urls)); lazy.push(file);
    html = html.replace(drop + 'lib:' + name + drop, '  <script type="text/xs-lib" data-lib="' + name + '" src="' + file + '"></script>\n');
  }
  if (html.includes(drop)) throw new Error('Не все места в index.html заполнены.');
  fs.writeFileSync(path.join(outDir, 'index.html'), html);

  const swFile = path.join(outDir, 'sw.js'), sw = fs.readFileSync(swFile, 'utf8');
  const stamp = crypto.createHash('sha256').update(html).digest('hex').slice(0, 8);
  const sw2 = sw.replace(/const CACHE = '([^']+)';/, (m, v) => "const CACHE = '" + v + '-' + stamp + "';")
    .replace('const CORE = [], LAZY = [];', 'const CORE = ' + JSON.stringify([js, style]) + ', LAZY = ' + JSON.stringify(lazy) + ';');
  if (!sw2.includes(stamp) || !sw2.includes(js)) throw new Error('В sw.js не нашлись строки CACHE и CORE/LAZY.');
  fs.writeFileSync(swFile, sw2);
  return {js, css: style, lazy};
}

module.exports = {build};
if (require.main === module) {
  const out = process.argv[2];
  if (!out) { console.error('Куда собирать: node tools/build.cjs <папка>'); process.exit(2); }
  const r = build(path.join(__dirname, '..', 'app'), path.resolve(out));
  for (const f of [r.js, r.css, ...r.lazy]) console.log(f.padEnd(40), Math.round(fs.statSync(path.join(path.resolve(out), f)).size / 1024) + ' КБ');
}
