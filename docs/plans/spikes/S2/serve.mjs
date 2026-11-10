// Minimal static server for the S2 page, rooted at the repo root (for /node_modules/three).
// Usage: node docs/plans/spikes/S2/serve.mjs [port]   (run.mjs starts and stops it itself)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json' };

export function serve(port = 0) {
  const server = http.createServer((req, res) => {
    if (req.url === '/__probe') { res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>probe</title>'); return; }
    const p = path.normalize(path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!p.startsWith(root)) { res.writeHead(403).end(); return; }
    fs.readFile(p, (err, buf) => {
      if (err) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(buf);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const s = await serve(+(process.argv[2] || 7471));
  console.log(`http://127.0.0.1:${s.address().port}/docs/plans/spikes/S2/index.html`);
}
