/* Превью готовых шаблонов для главной → app/presets/thumbs/<id>.webp. Запускать после правки шаблонов (js/core/presets.js):
 *   node tools/build-preset-thumbs.cjs      (нужен playwright с Chromium) */
'use strict';
const {chromium} = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const app = path.join(__dirname, '..', 'app'), out = path.join(app, 'presets', 'thumbs');
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf'};
const srv = http.createServer((q, r) => {
  const f = path.join(app, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html'));
  if (!f.startsWith(app + path.sep) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, {'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream'}); fs.createReadStream(f).pipe(r);
});
srv.listen(0, '127.0.0.1', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:' + srv.address().port + '/'); await page.waitForFunction(() => window.XS?.UI?.presetThumb);
    fs.mkdirSync(out, {recursive: true});
    for (const id of await page.evaluate(() => XS.Presets.LIST.map(p => p.id))) {
      const url = await page.evaluate(i => XS.UI.presetThumb(XS.Presets.LIST.find(p => p.id === i).make, 288, 'image/webp'), id);
      const bytes = Buffer.from(url.split(',')[1], 'base64');
      fs.writeFileSync(path.join(out, id + '.webp'), bytes); console.log(id, Math.round(bytes.length / 1024) + ' КБ');
    }
  } finally { await browser.close(); srv.close(); }
});
