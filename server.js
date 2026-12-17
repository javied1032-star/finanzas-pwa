// Servidor local solo para probar en el computador (http://localhost:3000).
// La versión para el celular se usa desde GitHub Pages (HTTPS).
const http = require('http');
const fs   = require('fs');
const path = require('path');

const PORT = 3000;
const DIR  = __dirname;

const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css','.js':'application/javascript',
  '.json':'application/json','.png':'image/png','.ico':'image/x-icon',
  '.webmanifest':'application/manifest+json'
};

http.createServer((req, res) => {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  if (url === '/') url = '/index.html';
  const file = path.resolve(DIR, '.' + url);
  // Solo archivos dentro de esta carpeta (evita leer otros archivos del PC con "../")
  if (!file.startsWith(DIR + path.sep)) { res.writeHead(403); return res.end('Prohibido'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('No encontrado'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'text/plain' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`MisFinanzas en http://localhost:${PORT} (solo este computador)`);
});
