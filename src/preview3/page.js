// What the headless preview page is made of, and how the browser gets it: by Playwright request interception on a
// made-up origin (http://agent-art.preview/), answered from this process. No server, no port, no network: every other
// request is aborted. Two sources for the page code:
//   bundle  dist/preview/page.js, built by `npm run build:ui` (vite.preview.config.js) from web/preview/page.js with
//           three and packages/three bundled in. This is what a published install has (three is a dev dependency).
//   source  web/preview/page.js + packages/three/src + three from node_modules, through an import map. A source
//           checkout uses it (no build needed, never stale).
// AGENT_ART_PREVIEW_PAGE=bundle|source forces one.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const ORIGIN = 'http://agent-art.preview';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary' };

function threeDir() {
  // three's exports map has no ./package.json: resolve the main file and walk up to the package folder
  try {
    let d = path.dirname(createRequire(import.meta.url).resolve('three'));
    while (!fs.existsSync(path.join(d, 'package.json')) && path.dirname(d) !== d) d = path.dirname(d);
    return fs.existsSync(path.join(d, 'build', 'three.module.js')) ? d : null;
  } catch { return null; }
}

/** Where the page comes from: {mode, roots, html} or {error}. */
export function pageAssets(env = process.env) {
  const want = String(env.AGENT_ART_PREVIEW_PAGE || '').toLowerCase();
  const bundle = path.join(ROOT, 'dist', 'preview');
  const hasBundle = fs.existsSync(path.join(bundle, 'page.js'));
  const three = threeDir();
  const src = { app: path.join(ROOT, 'web', 'preview'), pkg: path.join(ROOT, 'packages', 'three', 'src') };
  const hasSource = !!three && fs.existsSync(path.join(src.app, 'page.js')) && fs.existsSync(path.join(src.pkg, 'index.js'));
  const useSource = want === 'source' || (want !== 'bundle' && hasSource);
  if (useSource) {
    if (!hasSource) return { error: 'preview page sources missing (web/preview, packages/three, node_modules/three)' };
    const map = { imports: { three: '/m/three/build/three.module.js', 'three/webgpu': '/m/three/build/three.webgpu.js', 'three/tsl': '/m/three/build/three.tsl.js', 'three/addons/': '/m/three/examples/jsm/', '@rusticstack/agent-art-three': '/pkg/index.js', '@rusticstack/agent-art-three/environment': '/pkg/environment.js', '@rusticstack/agent-art-three/envpresets': '/pkg/envpresets.js', '@rusticstack/agent-art-three/vista': '/pkg/vista.js', '@rusticstack/agent-art-three/vistapresets': '/pkg/vistapresets.js', '@rusticstack/agent-art-three/water': '/pkg/water.js', '@rusticstack/agent-art-three/paving': '/pkg/paving.js', '@rusticstack/agent-art-three/holo': '/pkg/holo.js', '@rusticstack/agent-art-three/leaves': '/pkg/leaves.js', '@rusticstack/agent-art-three/lamps': '/pkg/lamps.js', '@rusticstack/agent-art-three/glow': '/pkg/glow.js', '@rusticstack/agent-art-three/broadbox': '/pkg/broadbox.js', '@rusticstack/agent-art-three/skyfacets': '/pkg/skyfacets.js', '@rusticstack/agent-art-three/grade': '/pkg/grade.js', '@rusticstack/agent-art-three/stage': '/pkg/stage.js', '@rusticstack/agent-art-three/fx': '/pkg/fx.js', '@rusticstack/agent-art-three/particles': '/pkg/particles.js' } };
    return { mode: 'source', roots: { '/app/': src.app, '/pkg/': src.pkg, '/m/three/': three }, html: page(`<script type="importmap">${JSON.stringify(map)}</script>`, '/app/page.js') };
  }
  if (!hasBundle) return { error: 'preview bundle missing (npm run build:ui builds dist/preview)' };
  return { mode: 'bundle', roots: { '/dist/': bundle }, html: page('', '/dist/page.js') };
}

const page = (head, script) => `<!doctype html><html><head><meta charset="utf-8">${head}</head><body style="margin:0;background:transparent"><script type="module" src="${script}"></script></body></html>`;

/**
 * Answer one intercepted request: the page, a file under one of the roots, or a job's .glb from memory.
 * @returns {{ status: number, contentType?: string, body: Buffer | string }}
 */
export function answer(assets, glbs, url) {
  let u;
  try { u = new URL(url); } catch { return { status: 400, body: 'bad url' }; }
  if (u.origin !== ORIGIN) return { status: 403, body: 'blocked' };
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { return { status: 400, body: 'bad url encoding' }; }
  if (p === '/'|| p === '/index.html') return { status: 200, contentType: TYPES['.html'], body: assets.html };
  if (p.startsWith('/glb/')) {
    const b = glbs.get(p.slice(5));
    return b ? { status: 200, contentType: TYPES['.glb'], body: b } : { status: 404, body: 'no such glb' };
  }
  for (const [prefix, dir] of Object.entries(assets.roots)) {
    if (!p.startsWith(prefix)) continue;
    const file = path.resolve(dir, '.' + p.slice(prefix.length - 1));
    if (!file.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return { status: 404, body: 'not found' };
    return { status: 200, contentType: TYPES[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) };
  }
  return { status: 404, body: 'not found' };
}
