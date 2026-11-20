// HTTP server: web UI, REST/op API, and Server-Sent Events for live updates.
import fs_v from 'node:fs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
export const VERSION = JSON.parse(fs_v.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
import { encodeGIF } from './gif.js';
import { encodePNG } from './png.js';
import { assetIndex } from './assets.js';
import { assembleGLB, modelDefs, modelThumbnail } from './modelops.js';
import { getAudio } from './audio/ops.js';
import { encodeWAV } from './audio/wav.js';
import { rigLayers, rigDebugRender } from './rigdebug.js';
import { storePath, validSlug, FLAT } from './project.js';

/**
 * The Engines of one server process: the flat home (the Engine the server was started with, used
 * when a request names no project) plus one Engine per project store, made on first use. A project
 * Engine with no call and no event listener for `idleMs` is flushed and dropped. The memory budget
 * (AGENT_ART_MEMORY_MB) is shared: each live Engine gets an equal part.
 */
export class EngineHub {
  constructor(engine, { idleMs = 10 * 60 * 1000 } = {}) {
    this.main = engine;
    engine.peerHook = (p) => this.get(p); // art_project import / adopt reach other stores through the live Engines
    this.top = engine.sharedHome ?? engine.home;
    this.idleMs = idleMs;
    this.projects = new Map(); // project -> { engine, last, listeners }
    this.sweeper = null;
    this.onEngine = null;
  }
  /** The Engine of a project name; null, '' and "(home)" are the flat home. Throws on a bad name. */
  get(project) {
    if (project == null || project === '' || project === FLAT) return this.main;
    let e = this.projects.get(project);
    if (!e) {
      const store = storePath(this.top, project); // checks the slug
      e = { engine: new this.main.constructor({ home: store, sharedHome: this.top }), last: Date.now(), listeners: 0 };
      e.engine.uiPage = `?project=${encodeURIComponent(project)}`; // reply links open this store's page
      e.engine.peerHook = (p) => this.get(p);
      this.projects.set(project, e);
      this.share();
      this.onEngine?.(project, e.engine);
      if (!this.sweeper) { this.sweeper = setInterval(() => this.sweep(), Math.min(60000, this.idleMs)); this.sweeper.unref(); }
    }
    e.last = Date.now();
    return e.engine;
  }
  /** Project stores on disk (folder names under <home>/spaces); no store is opened. */
  stores() {
    let list = [];
    try { list = fs.readdirSync(path.join(this.top, 'spaces'), { withFileTypes: true }); } catch { /* no spaces yet */ }
    return list.filter((d) => d.isDirectory() && validSlug(d.name)).map((d) => d.name).sort();
  }
  /** Live project names (the flat home is not listed). */
  names() { return [...this.projects.keys()]; }
  /** An SSE listener opens (+1) or closes (-1) on a project: a listened Engine is never dropped. */
  listen(project, delta) { const e = project ? this.projects.get(project) : null; if (e) { e.listeners += delta; e.last = Date.now(); } }
  share() {
    const n = 1 + this.projects.size;
    this.main.budgetShare = n > 1 ? n : undefined;
    for (const e of this.projects.values()) e.engine.budgetShare = n;
  }
  /** Flush and drop the project Engines idle longer than idleMs with no listener. */
  sweep(now = Date.now()) {
    for (const [name, e] of this.projects) {
      if (e.listeners > 0 || now - e.last < this.idleMs) continue;
      e.engine.flush();
      e.engine.removeAllListeners('event');
      this.projects.delete(name);
    }
    this.share();
    if (!this.projects.size && this.sweeper) { clearInterval(this.sweeper); this.sweeper = null; }
  }
  flush() { this.main.flush(); for (const e of this.projects.values()) e.engine.flush(); }
}

/**
 * The built web UI (npm run build:ui; the npm package ships it). Its sources in web/ need the
 * bundler (npm packages, and Svelte later), so without a build the server shows NOT_BUILT_PAGE.
 */
export const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'ui');
export const UI_NOT_BUILT = 'Agent Art web UI not built: run npm run build:ui';
let warnedNotBuilt = false;
export const UI_STALE = 'Agent Art web UI build is older than web/ sources: run npm run build:ui';

/**
 * Newest mtime (ms) of the UI sources of a source checkout (`<root>/web/src/**` and `<root>/web/index.html`),
 * or null when `<root>/web/src` does not exist (the npm package ships no sources). One walk; call it at
 * startup, never per request.
 */
export function uiSourcesMtime(root) {
  const src = path.join(root, 'web', 'src');
  let newest = 0;
  try { if (!fs.statSync(src).isDirectory()) return null; } catch { return null; }
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) { try { newest = Math.max(newest, fs.statSync(p).mtimeMs); } catch { /* removed meanwhile */ } }
    }
  };
  walk(src);
  try { newest = Math.max(newest, fs.statSync(path.join(root, 'web', 'index.html')).mtimeMs); } catch { /* no index.html */ }
  return newest;
}

/**
 * Is the built web UI there, and is it older than the sources? `built`: `index.html` exists. `stale` only
 * in a source checkout (a `web/src` folder next to `src/`, i.e. two levels above `uiDir`): `build.json`
 * missing or unreadable, its `version` is not VERSION, or a source file is newer than its `builtAt`.
 * `sourcesMtime` (from uiSourcesMtime) skips the walk; startServer walks once and passes it.
 */
export function uiBuildStatus(uiDir = UI_DIR, { root = path.resolve(uiDir, '..', '..'), sourcesMtime } = {}) {
  const dir = path.resolve(uiDir);
  const built = fs.existsSync(path.join(dir, 'index.html'));
  if (!built) return { built: false, stale: false, reason: `${dir} is missing` };
  const newest = sourcesMtime === undefined ? uiSourcesMtime(root) : sourcesMtime;
  if (newest === null) return { built: true, stale: false };
  let stamp;
  try { stamp = JSON.parse(fs.readFileSync(path.join(dir, 'build.json'), 'utf8')); } catch { return { built: true, stale: true, reason: 'build.json is missing' }; }
  if (stamp?.version !== VERSION) return { built: true, stale: true, reason: `built for version ${stamp?.version}, the package is ${VERSION}` };
  if (!(Number(stamp.builtAt) >= newest)) return { built: true, stale: true, reason: 'web/ sources changed after the build' };
  return { built: true, stale: false };
}

/** The note for art_open_ui's reply when the UI is not built or stale (null when it is fine). */
export function uiBuildNote(ui, root = path.resolve(UI_DIR, '..', '..')) {
  if (!ui) return null;
  if (!ui.built) return `web UI not built: run npm run build:ui in ${root}`;
  if (ui.stale) return `web UI build is older than the web/ sources: run npm run build:ui in ${root}`;
  return null;
}
const NOT_BUILT_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Agent Art: web UI not built</title>
</head>
<body style="font: 15px system-ui, sans-serif; margin: 3em; max-width: 44em">
<h1 style="font-size: 1.3em">Web UI not built</h1>
<p>This source checkout has no built web UI. Run <code>npm install</code>, then <code>npm run build:ui</code>, and reload this page. To work on the UI with hot reload, use <code>npm run dev:ui</code>.</p>
<p>The MCP tools and the <code>/api</code> endpoints work without it.</p>
</body>
</html>
`;
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.gif': 'image/gif', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.mcmeta': 'application/json; charset=utf-8', '.zip': 'application/zip',
};
export const APP_ID = 'agent-art';
/** Header the web UI sends with its op calls: the per-process token embedded in the served page. */
export const UI_TOKEN_HEADER = 'x-agent-art-ui';
const UI_TOKEN_META = 'agent-art-ui-token';
/**
 * Only the web UI may act as the user (source "user" unlocks user-only settings such as
 * art_cleanup config allow_paths). It proves it with the random token this process embeds in the
 * page it serves (a browser page of another origin cannot read it) plus a same-origin Origin
 * header; every other caller (MCP processes, scripts, a body that just says "user") is the agent.
 */
export function opSource(req, claimed, token, port) {
  if (claimed !== 'user') return 'agent';
  const got = String(req.headers[UI_TOKEN_HEADER] || '');
  if (!req.headers.origin || !isLocalOrigin(req.headers.origin, port) || got.length !== token.length) return 'agent';
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(token)) ? 'user' : 'agent';
}

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req, limit = 32 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', (c) => {
      n += c.length;
      if (n > limit) { reject(new Error('Body too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function isLocalOrigin(origin, port) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && Number(u.port || 80) === port;
  } catch {
    return false;
  }
}

/** Serialize an op result for JSON transport (Buffers -> base64). */
export function packResult(result) {
  if (result && Buffer.isBuffer(result.image)) return { ...result, image: result.image.toString('base64') };
  return result;
}

/** Per-workspace UI state (hidden / pinned assets) in <workspace>/ui-state.json. */
function uiStateFile(engine) { return path.join(engine.home, 'ui-state.json'); }
export function readUiState(engine) {
  try { return JSON.parse(fs.readFileSync(uiStateFile(engine), 'utf8')); } catch { return { hidden: [], pinned: [] }; }
}
export function writeUiState(engine, s) {
  const clean = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && x.length <= 200))].slice(0, 5000) : []);
  const out = { hidden: clean(s?.hidden), pinned: clean(s?.pinned), updated: Date.now() };
  fs.writeFileSync(uiStateFile(engine) + '.tmp', JSON.stringify(out));
  fs.renameSync(uiStateFile(engine) + '.tmp', uiStateFile(engine));
  return out;
}

function sendBin(res, type, buf, extra = {}) {
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(buf);
}

export function startServer(engine, { port, host = '127.0.0.1', uiDir = UI_DIR, hub = new EngineHub(engine) }) {
  // SSE clients per project ('' = the flat home): each Engine's events go to its own clients only
  const clientSets = new Map();
  const clientsOf = (project) => { const k = project || ''; let c = clientSets.get(k); if (!c) clientSets.set(k, c = new Set()); return c; };
  const clients = clientsOf('');
  const uiToken = crypto.randomBytes(24).toString('hex');
  const thumbsOf = new WeakMap(); // engine -> Map(`${model name}\n${size}` -> {key, png})
  // UI build status (step 21): the sources are walked once here; /api/health re-reads only build.json,
  // so a rebuild while the server runs clears the stale flag without a restart
  const sourcesMtime = uiSourcesMtime(path.resolve(uiDir, '..', '..'));
  const uiStatus = () => { const s = uiBuildStatus(uiDir, { sourcesMtime }); return { built: s.built, stale: s.stale }; };
  const relay = (set) => (ev) => {
    const msg = `data: ${JSON.stringify(ev)}\n\n`;
    for (const c of set) c.write(msg);
  };
  engine.on('event', relay(clients));
  hub.onEngine = (project, e) => { e.uiUrl = engine.uiUrl; e.on('event', relay(clientsOf(project))); };
  for (const name of hub.names()) hub.onEngine(name, hub.get(name));
  const heartbeat = setInterval(() => { for (const set of clientSets.values()) for (const c of set) c.write(': ping\n\n'); }, 20000);
  heartbeat.unref();

  const top = engine;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const p = url.pathname;
    // ?project=<name> (or "project" in an op / trace body) picks the store; absent = the flat home
    let project = url.searchParams.get('project') || null;
    try {
      let engine = hub.get(project);
      if (!thumbsOf.has(engine)) thumbsOf.set(engine, new Map());
      const modelThumbs = thumbsOf.get(engine);
      if (req.method === 'POST') {
        if (!isLocalOrigin(req.headers.origin, port)) return sendJSON(res, 403, { ok: false, error: 'Cross-origin request refused' });
        if (!String(req.headers['content-type'] || '').includes('application/json')) return sendJSON(res, 415, { ok: false, error: 'Use application/json' });
        if (p === '/api/op') {
          const { op, args, source, trace, project: bodyProject } = JSON.parse((await readBody(req)) || '{}');
          try {
            if (bodyProject != null) engine = hub.get(project = String(bodyProject));
            // trace (optional): {call, tool} of the MCP tool call this op belongs to (activity timeline)
            const ctx = trace && typeof trace === 'object' && trace.call ? { call: String(trace.call).slice(0, 64), tool: trace.tool ? String(trace.tool).slice(0, 64) : undefined } : null;
            const result = await engine.run(op, args || {}, opSource(req, source, uiToken, port), ctx);
            return sendJSON(res, 200, { ok: true, result: packResult(result) });
          } catch (e) {
            return sendJSON(res, 200, { ok: false, error: e.message });
          }
        }
        if (p === '/api/trace') {
          // MCP tool call start / end (sent by MCP processes that proxy to this server)
          const t = JSON.parse((await readBody(req, 1024 * 1024)) || '{}');
          if (!t.call) return sendJSON(res, 400, { ok: false, error: 'trace needs "call"' });
          if (t.project != null) { engine = hub.get(String(t.project)); delete t.project; }
          const entry = t.phase === 'end' ? engine.activity.toolEnd(t) : engine.activity.toolStart(t);
          return sendJSON(res, 200, { ok: true, id: entry?.id ?? null });
        }
        if (p === '/api/ui-state') {
          const body = JSON.parse((await readBody(req, 2 * 1024 * 1024)) || '{}');
          const st = writeUiState(engine, body);
          engine.emit('event', { type: 'ui-state', ts: Date.now() });
          return sendJSON(res, 200, { ok: true, state: st });
        }
        return sendJSON(res, 404, { ok: false, error: 'Not found' });
      }

      // home and canvases stay the flat home's; projects lists the live project Engines
      // the web UI's project picker: stores on disk and the live Engines (opens no store)
      if (p === '/api/projects') return sendJSON(res, 200, { stores: hub.stores(), live: hub.names() });
      if (p === '/api/health') return sendJSON(res, 200, { app: APP_ID, version: VERSION, pid: process.pid, home: top.home, canvases: top.docs.size, ui: uiStatus(), projects: hub.names() });
      if (p === '/api/canvases') return sendJSON(res, 200, engine.peek('list'));
      if (p === '/api/assets') return sendJSON(res, 200, assetIndex(engine));
      if (p === '/api/ui-state') return sendJSON(res, 200, readUiState(engine));
      if (p === '/api/activity') {
        const q = url.searchParams;
        return sendJSON(res, 200, { entries: engine.activity.list({ since: Number(q.get('since') || 0), limit: Math.max(1, Math.min(1500, Number(q.get('limit') || 400))) }), seq: engine.activity.seq });
      }
      if (p === '/api/graph') return sendJSON(res, 200, engine.graph.toJSON());
      if (p === '/api/reviews') return sendJSON(res, 200, engine.peek('review_all'));
      let ri = p.match(/^\/api\/review-image\/(r\d+-\d+\.png)$/);
      if (ri) {
        const file = path.join(engine.home, 'reviews', ri[1]);
        if (!fs.existsSync(file)) return sendJSON(res, 404, { ok: false, error: 'Not found' });
        return sendBin(res, 'image/png', fs.readFileSync(file), { 'cache-control': 'private, max-age=86400' });
      }
      if (p === '/api/graph/node') {
        const id = url.searchParams.get('id') || '';
        let rid;
        try { rid = engine.graph.resolveLoose(id); } catch { rid = id; }
        return sendJSON(res, 200, { ...engine.graph.nodeInfo(rid), text: engine.graph.query({ node: rid, depth: 1 }).text });
      }
      if (p === '/api/log') return sendJSON(res, 200, { log: engine.log.slice(-150) });
      let s = p.match(/^\/api\/snapshot\/(s\d+)(\.png)?$/);
      if (s) {
        const snap = engine.activity.snapshot(s[1]);
        if (!snap) return sendJSON(res, 404, { ok: false, error: 'snapshot expired (the timeline keeps a limited history)' });
        if (!s[2]) { const { png, def, ...meta } = snap; return sendJSON(res, 200, { ...meta, hasDef: !!def }); }
        if (!snap.png && snap.def) {
          // model snapshots render their thumbnail on first view (textures are the current canvases)
          try { engine.activity.setSnapPng(snap, modelThumbnail(engine, snap.def, 160)); } catch (e) { return sendJSON(res, 404, { ok: false, error: e.message }); }
        }
        return sendBin(res, 'image/png', snap.png, { 'cache-control': 'private, max-age=86400' });
      }
      s = p.match(/^\/api\/model\/([^/]+)\/(glb|thumb\.png|uv\.png|info)$/);
      if (s) {
        const name = decodeURIComponent(s[1]);
        let def = modelDefs(engine).get(name);
        const snapId = url.searchParams.get('snap');
        if (snapId) { const sn = engine.activity.snapshot(snapId); if (sn?.def) def = sn.def; }
        if (!def) return sendJSON(res, 404, { ok: false, error: `No model "${name}"` });
        if (s[2] === 'info') return sendJSON(res, 200, engine.peek('model_info', { name }));
        if (s[2] === 'uv.png') {
          // atlas of art_model unwrap: ?layer=texture (what the model uses, default) | base | cohesion | paint | masks | guide | ...
          const cname = (def.unwrap && typeof def.unwrap === 'object' && def.unwrap.canvas) || `${name}_uv`;
          const d = def.unwrap ? engine.docs.get(cname) : null;
          if (!d?.meta?.uv) return sendJSON(res, 404, { ok: false, error: `model "${name}" has no UV atlas (art_model unwrap {name:"${name}"})` });
          const ln = url.searchParams.get('layer') || 'texture';
          const l = ln === 'texture' ? null : d.layers.find((x) => x.name === ln);
          if (ln !== 'texture' && !l) return sendJSON(res, 404, { ok: false, error: `atlas ${cname} has no layer "${ln}" (layers: texture, ${d.layers.map((x) => x.name).join(', ')})` });
          const data = l ? l.data : d.composite({ exclude: ['emissive', 'height', 'metal', 'rough', 'masks', 'guide'] });
          return sendBin(res, 'image/png', encodePNG(d.width, d.height, data));
        }
        if (s[2] === 'thumb.png') {
          // cached per model and size (the 3D viewer's WebGL fallback asks for a large one)
          const size = Math.max(16, Math.min(1024, Math.round(Number(url.searchParams.get('size')) || 128)));
          const key = `${def.updated || 0}`, cacheKey = `${name}\n${size}`;
          let t = modelThumbs.get(cacheKey);
          if (!t || t.key !== key || snapId) { t = { key, png: modelThumbnail(engine, def, size) }; if (!snapId) modelThumbs.set(cacheKey, t); }
          return sendBin(res, 'image/png', t.png);
        }
        // materials v2 channel views (UI channel dropdown): ?profile=three (tangents, ORM, extensions,
        // height maps) and &bake=1 (quick lightmap + AO + bent normals on TEXCOORD_1, light parts)
        const prof = url.searchParams.get('profile'), bake = url.searchParams.get('bake') === '1';
        const args = prof === 'three' ? { profile: 'three', ...(bake ? { lightmap: { samples: 12, bounce: 1 }, bake_ao: { samples: 12, bent: true } } : {}) } : {};
        let glb;
        try { ({ glb } = assembleGLB(engine, def, { args })); } catch (e) { if (!prof) throw e; ({ glb } = assembleGLB(engine, def, { args: { profile: 'three' } })); }
        return sendBin(res, 'model/gltf-binary', glb);
      }
      s = p.match(/^\/api\/rig\/([^/]+)\/(layers|debug)$/);
      if (s) {
        // layer stack per frame / one frame as per-part layers (Layers view)
        const q = Object.fromEntries([...url.searchParams].filter(([k]) => ['view', 'canvas', 'tag', 'pose', 'frame'].includes(k)));
        const name = decodeURIComponent(s[1]);
        return sendJSON(res, 200, s[2] === 'layers' ? rigLayers(engine, name, q) : rigDebugRender(engine, name, q));
      }
      s = p.match(/^\/api\/rig\/([^/]+)\/weights\.png$/);
      if (s) {
        // 2D skin: the drawing + lattice | a bone's heat map (Skin view)
        const q = url.searchParams;
        const a = { name: decodeURIComponent(s[1]) };
        for (const k of ['mesh', 'view', 'bone']) if (q.get(k)) a[k] = q.get(k);
        if (q.get('scale')) a.scale = Math.max(1, Math.min(12, Number(q.get('scale')) || 4));
        const r = engine.peek('rig_weights', a);
        if (!r.image) return sendJSON(res, 404, { ok: false, error: 'no mesh drawing to show (pick a mesh / view)' });
        return sendBin(res, 'image/png', r.image);
      }
      s = p.match(/^\/api\/rig\/([^/]+)(\/preview\.png)?$/);
      if (s) {
        const name = decodeURIComponent(s[1]);
        if (!s[2]) return sendJSON(res, 200, engine.peek('rig_info', { name }));
        const q = url.searchParams;
        const a = { name };
        if (q.get('pose')) a.pose = q.get('pose');
        if (q.get('view')) a.view = q.get('view');
        if (q.get('scale')) a.scale = Math.max(1, Math.min(12, Number(q.get('scale'))));
        return sendBin(res, 'image/png', engine.peek('rig_preview', a).image);
      }
      s = p.match(/^\/api\/audio\/([^/]+?)(\.wav|\/analysis)?$/);
      if (s) {
        const name = decodeURIComponent(s[1]);
        if (!s[2]) return sendJSON(res, 200, engine.peek('audio_info', { name }));
        if (s[2] === '.wav') {
          const au = getAudio(engine, name);
          const extra = url.searchParams.has('download') ? { 'content-disposition': `attachment; filename="${name}.wav"` } : {};
          return sendBin(res, 'audio/wav', encodeWAV(au.chs, { bits: 16 }), extra);
        }
        const r = engine.peek('audio_analyze', { name, view: url.searchParams.get('view') || undefined });
        return sendJSON(res, 200, { name, stats: r.stats, report: r.report, image: Buffer.isBuffer(r.image) ? r.image.toString('base64') : r.image, views: r.views });
      }
      if (p === '/api/export-file') {
        const rel = url.searchParams.get('path') || '';
        const file = path.resolve(engine.exportDir, rel);
        const inside = path.relative(engine.exportDir, file);
        if (!rel || inside.startsWith('..') || path.isAbsolute(inside) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return sendJSON(res, 404, { ok: false, error: 'Not found' });
        const headers = { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' };
        if (url.searchParams.has('download')) headers['content-disposition'] = `attachment; filename="${path.basename(file)}"`;
        res.writeHead(200, headers);
        return fs.createReadStream(file).pipe(res);
      }
      if (p === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', ts: Date.now() })}\n\n`);
        const set = clientsOf(project);
        set.add(res);
        hub.listen(project, 1);
        req.on('close', () => { set.delete(res); hub.listen(project, -1); });
        return;
      }
      let m = p.match(/^\/api\/project\/([^/]+)$/);
      if (m) return sendJSON(res, 200, engine.peek('project_info', { name: decodeURIComponent(m[1]) }));
      m = p.match(/^\/api\/canvas\/([^/]+)\/png$/);
      if (m) {
        const d = engine.get(decodeURIComponent(m[1]));
        const q = url.searchParams;
        const opt = { scale: Number(q.get('scale') || 1) };
        if (q.has('layer')) opt.layer = q.get('layer');
        if (q.has('frame')) opt.frame = Number(q.get('frame'));
        if (q.has('tile')) opt.tile = Number(q.get('tile'));
        if (q.has('onion')) opt.onion = Number(q.get('onion'));
        if (q.has('tint')) opt.tint = q.get('tint');
        const png = d.toPNG(opt);
        // ?v=<version> URLs (asset browser thumbnails) are immutable: let the browser cache them
        const headers = { 'content-type': 'image/png', 'cache-control': q.has('v') ? 'private, max-age=3600' : 'no-store' };
        if (q.has('download')) headers['content-disposition'] = `attachment; filename="${d.name}.png"`;
        res.writeHead(200, headers);
        return res.end(png);
      }
      m = p.match(/^\/api\/canvas\/([^/]+)\/anim\.gif$/);
      if (m) {
        const d = engine.get(decodeURIComponent(m[1]));
        const q = url.searchParams;
        const anim = q.get('animation') || undefined;
        const scale = Math.max(1, Math.min(16, Number(q.get('scale') || 4)));
        const { frames, durations } = d.playback(anim);
        const imgs = frames.map((f, i) => ({ data: d.render({ scale, frame: d.frameHeight ? f : undefined }).data, delay: durations[i] }));
        const gif = encodeGIF(d.width * scale, (d.frameHeight || d.height) * scale, imgs);
        const headers = { 'content-type': 'image/gif', 'cache-control': 'no-store' };
        if (q.has('download')) headers['content-disposition'] = `attachment; filename="${d.name}${anim ? '_' + anim : ''}.gif"`;
        res.writeHead(200, headers);
        return res.end(gif);
      }
      m = p.match(/^\/api\/canvas\/([^/]+)$/);
      if (m) return sendJSON(res, 200, engine.peek('info', { canvas: decodeURIComponent(m[1]) }));

      // static UI: the built bundle (npm run build:ui)
      // every page carries this process's UI token (see opSource) and is never cached
      const withToken = (html) => html.replace(/<head>/i, (h) => `${h}\n  <meta name="${UI_TOKEN_META}" content="${uiToken}">`);
      const root = path.resolve(uiDir);
      if (!fs.existsSync(path.join(root, 'index.html'))) {
        if (!warnedNotBuilt) { warnedNotBuilt = true; process.stderr.write(`${UI_NOT_BUILT} (${root} is missing)\n`); }
        if (p !== '/' && p !== '/index.html') return sendJSON(res, 404, { ok: false, error: UI_NOT_BUILT });
        // the page still carries the token, so npm run dev:ui can borrow it from this server
        res.writeHead(503, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
        return res.end(withToken(NOT_BUILT_PAGE));
      }
      const rel = p === '/' ? 'index.html' : p.slice(1);
      const file = path.normalize(path.join(root, rel));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return sendJSON(res, 404, { ok: false, error: 'Not found' });
      }
      if (path.extname(file) === '.html') {
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
        return res.end(withToken(fs.readFileSync(file, 'utf8')));
      }
      // assets/ file names carry a content hash, so they never change
      const cache = rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': cache });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      sendJSON(res, 400, { ok: false, error: e.message });
    }
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      engine.uiUrl = `http://localhost:${port}`;
      for (const name of hub.names()) hub.get(name).uiUrl = engine.uiUrl;
      // one line at startup when the UI is missing or older than its sources (a source checkout)
      const st = uiBuildStatus(uiDir, { sourcesMtime });
      if (!st.built) { warnedNotBuilt = true; process.stderr.write(`${UI_NOT_BUILT} (${path.resolve(uiDir)} is missing)\n`); }
      else if (st.stale) process.stderr.write(`${UI_STALE}\n`);
      resolve(server);
    });
  });
}
