// Shared helpers of the 3D benchmark harness (scripts/bench3d). Plain Node ESM, no dependencies.
// Nothing in src/ imports from here: the harness only imports from src/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tokens as nameTokens } from './names.mjs';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, '..', '..');
export const BIN = path.join(REPO, 'bin', 'agent-art.js');
export const BRIEF_DIR = path.join(HERE, 'briefs');
/** Where published history lives (report.mjs --publish). */
export const PUBLISH_DIR = path.join(REPO, 'docs', 'plans', 'bench3d');

/** Parse `--flag value`, `--flag=value` and bare `--flag`; positionals are returned in `_`. */
export function parseArgs(argv, { bools = [] } = {}) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2));
      if (eq > 0) out[key] = a.slice(eq + 1);
      else if (bools.includes(key) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) out[key] = true;
      else out[key] = argv[++i];
    } else out._.push(a);
  }
  return out;
}

/** Base folder for run directories: AGENT_ART_BENCH_DIR, else C:/dev-overflow/claude-tmp/bench3d (Windows) or <tmp>/agent-art-bench3d. */
export function benchBase(env = process.env) {
  if (env.AGENT_ART_BENCH_DIR) return path.resolve(env.AGENT_ART_BENCH_DIR);
  return process.platform === 'win32' ? path.resolve('C:/dev-overflow/claude-tmp/bench3d') : path.join(os.tmpdir(), 'agent-art-bench3d');
}

const norm = (p) => { const r = path.resolve(String(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };
export const isInside = (child, parent) => { const c = norm(child), p = norm(parent); return c === p || c.startsWith(p + path.sep); };

/** Runs never go inside the repository or the user's real workspace (~/.agent-art). */
export function assertSafeRunDir(dir) {
  if (isInside(dir, REPO)) throw new Error(`run directory ${dir} is inside the repository; pick a folder outside it (AGENT_ART_BENCH_DIR or --out)`);
  if (isInside(dir, path.join(os.homedir(), '.agent-art'))) throw new Error(`run directory ${dir} is inside the real workspace (~/.agent-art)`);
  if (process.env.AGENT_ART_HOME && isInside(dir, process.env.AGENT_ART_HOME)) throw new Error(`run directory ${dir} is inside AGENT_ART_HOME`);
}

/** True when the module at `metaUrl` is the script node was started with (so a file can also be imported). */
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  try { return norm(fs.realpathSync(process.argv[1])) === norm(fs.realpathSync(fileURLToPath(metaUrl))); } catch { return false; }
}

export const slug =(s) => String(s).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'x';
export const readJSON = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
/** Forward slashes (the tools want them in JSON paths, and shells do not mangle them). */
export const fwd = (p) => String(p).replace(/\\/g, '/');

export function loadBrief(id) {
  const file = path.join(BRIEF_DIR, `${id}.json`);
  if (!fs.existsSync(file)) throw new Error(`no brief "${id}" (briefs: ${listBriefs().join(', ')})`);
  const b = readJSON(file);
  validateBrief(b, id);
  return b;
}
export function listBriefs() {
  return fs.readdirSync(BRIEF_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
}

export const REQ_TYPES = ['size_longest_m', 'size_axis_m', 'triangles', 'components_min', 'rig_nodes_min', 'clips_min', 'part', 'blobs', 'markings', 'transparent_part', 'socket', 'modules', 'walkable', 'instances', 'walkable_area', 'footprint_fill', 'overhead_cover', 'coverage', 'depth_layers'];
/** Structural check of a brief file; throws with the first problem. */
export function validateBrief(b, id) {
  const bad = (m) => { throw new Error(`brief ${id}: ${m}`); };
  for (const k of ['id', 'title', 'class', 'prompt']) if (typeof b[k] !== 'string' || !b[k].trim()) bad(`"${k}" must be a non-empty string`);
  if (b.id !== id) bad(`id "${b.id}" does not match the file name`);
  const models = b.deliverables?.models;
  if (!Array.isArray(models) || !models.length) bad('deliverables.models must list at least one model');
  if (!models.some((m) => m.role === 'primary')) bad('one deliverable model needs role "primary"');
  if (!Array.isArray(b.requirements)) bad('"requirements" must be an array');
  const seen = new Set();
  for (const r of b.requirements) {
    if (!r.id || seen.has(r.id)) bad(`requirement ids must be unique (got "${r.id}")`);
    seen.add(r.id);
    if (!REQ_TYPES.includes(r.type)) bad(`requirement ${r.id}: unknown type "${r.type}" (types: ${REQ_TYPES.join(', ')})`);
    if ((r.type === 'part' || r.type === 'socket' || r.type === 'modules') && !r.names?.length) bad(`requirement ${r.id}: a ${r.type} needs the exact names the prompt dictates`);
    if (r.tokens !== undefined || r.open_tokens !== undefined) bad(`requirement ${r.id}: name synonyms are not allowed; use dictated names (with aliases) or measure the geometry`);
    if (['blobs', 'markings', 'transparent_part', 'instances', 'walkable_area', 'footprint_fill', 'overhead_cover', 'coverage', 'depth_layers'].includes(r.type) && r.names) bad(`requirement ${r.id}: a ${r.type} is found by geometry, not by name`);
    if (typeof r.say !== 'string' || !r.say.trim()) bad(`requirement ${r.id}: "say" (the plain sentence the subject is shown) is required`);
  }
  if (!Array.isArray(b.soft)) bad('"soft" must be an array of reviewer criteria');
  if (!b.budget?.max_calls) bad('budget.max_calls is required');
  return b;
}

export const primaryOf = (brief) => brief.deliverables.models.find((m) => m.role === 'primary');

/**
 * The names the prompt dictates, per model, with the word hints the wrapper uses to say "`mag` looks like
 * `magazine`" when `done` runs: {model: {parts:[{name, hints}], sockets:[{name, hints}]}}.
 */
export function dictatedOf(brief) {
  const model = primaryOf(brief).name;
  const out = { parts: [], sockets: [] };
  for (const r of brief.requirements) {
    if (!r.names?.length || !['part', 'socket', 'modules'].includes(r.type)) continue;
    const list = r.type === 'socket' ? out.sockets : out.parts;
    for (const name of r.names) {
      if (list.some((x) => x.name === name)) continue;
      const hints = [...new Set([...nameTokens(name), ...(r.aliases || []).flatMap(nameTokens), ...(r.aliases || []).map((a) => String(a).toLowerCase())])];
      list.push({ name, hints });
    }
  }
  return { [model]: out };
}

/** The measured-rules section of the subject prompt: what the checker looks at, in plain words (no hidden rules). */
export function measuredNote(brief) {
  const lines = brief.requirements.map((r) => `- ${r.say}`);
  return `## What is measured on the exported .glb

A program measures the file you export (not your description). Exact names are asked for only where this brief says so (a name that is close but not exact still counts, with a small deduction); everything else is measured on the geometry. The pieces it counts must be separate pieces of the model, visible from outside, attached to the main body (touching it, directly or through other pieces), and each piece counts for one thing only.

${lines.join('\n')}
`;
}

/** Tool version and git state of the checkout the harness runs from. */
export function toolVersion() {
  let version = null;
  try { version = readJSON(path.join(REPO, 'package.json')).version; } catch { /* keep null */ }
  const git = (args) => { try { const r = spawnSync('git', ['--no-pager', ...args], { cwd: REPO, encoding: 'utf8', timeout: 15000 }); return r.status === 0 ? r.stdout.trim() : null; } catch { return null; } };
  const commit = git(['rev-parse', 'HEAD']);
  const dirty = commit ? (git(['status', '--porcelain', '-uno']) || '').length > 0 : null;
  return { version, commit: commit ? commit.slice(0, 12) : null, branch: git(['rev-parse', '--abbrev-ref', 'HEAD']), dirty };
}

/** JSON with sorted object keys: the same value always serialises to the same text. */
export function stableStringify(v, indent = 2) {
  const sort = (x) => {
    if (Array.isArray(x)) return x.map(sort);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort(x[k])]));
    return x;
  };
  return JSON.stringify(sort(v), null, indent) + '\n';
}

export const r2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
export const r3 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v);
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Short stable hash of any JSON value (sorted keys). */
export const hashOf = (v) => crypto.createHash('sha1').update(stableStringify(v)).digest('hex').slice(0, 12);

/** A free TCP port on 127.0.0.1 (unique per run: never the default server port). */
export function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}
/** --port must be a usable unprivileged port that is not the default server port (7420). */
export function validatePort(p) {
  const n = Number(p);
  if (!Number.isInteger(n) || n < 1024 || n > 65535) throw new Error('--port must be an integer from 1024 to 65535 (got ' + JSON.stringify(p) + ')');
  if (n === 7420) throw new Error('--port 7420 is the default Agent Art server port: a benchmark run must not share it (omit --port to get a free one)');
  return n;
}
