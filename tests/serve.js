// Tiny static file server for tests. The folder it serves can be switched while it runs
// (used by upgrade.js to swap the live version under an open page, like a real deploy).
const http = require('http'), fs = require('fs'), path = require('path');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json' };
function serve(root, port) {
  const s = { root };
  s.server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(s.root, path.normalize(p));
    if (!file.startsWith(path.resolve(s.root))) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  });
  return new Promise((ok) => s.server.listen(port, () => ok(s)));
}
module.exports = serve;
if (require.main === module) {
  const [root = '_site', port = '8765'] = process.argv.slice(2);
  serve(path.resolve(root), +port).then(() => console.log(`serving ${root} on http://localhost:${port}/`));
}
