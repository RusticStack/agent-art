// Project per folder: the start folder, the `.agent-art.json` walk-up, the slug rule, the store
// path and the change check. Pure helpers with no state of their own: the MCP process and the
// CLI bind once with them (package A3 / A2) and carry the result with every call.
//
//   <home>/                        the flat workspace (no config anywhere: this is the store)
//   <home>/spaces/<project>/       the store of a bound project
//
// Nothing here is called while no config file exists and no project is named, so an unbound
// session stays byte-identical to the flat home.
import fs from 'node:fs';
import path from 'node:path';

export const CONFIG_NAME = '.agent-art.json';
export const CONFIG_VERSION = 1;
export const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const FLAT = '(home)';

/** True for a valid project name: [a-z0-9][a-z0-9._-]{0,63}. */
export function validSlug(s) { return typeof s === 'string' && SLUG_RE.test(s); }

/**
 * The start folder and the rule that gave it.
 * MCP:  --project <name> / AGENT_ART_PROJECT (names the project, no file), else --dir, else
 *       CLAUDE_PROJECT_DIR, else cwd. No roots/list in version 1.
 * CLI:  --project / AGENT_ART_PROJECT, else --dir, else cwd.
 * @returns {{ dir: string, rule: string, project?: string }}
 */
export function startFolder({ project, dir, env = process.env, cwd = process.cwd(), client = 'mcp' } = {}) {
  const named = project ?? env.AGENT_ART_PROJECT;
  const base = path.resolve(cwd);
  if (named != null && named !== '') return { dir: base, rule: project != null ? '--project' : 'AGENT_ART_PROJECT', project: String(named) };
  if (dir) return { dir: path.resolve(base, String(dir)), rule: '--dir' };
  if (client === 'mcp' && env.CLAUDE_PROJECT_DIR) return { dir: path.resolve(String(env.CLAUDE_PROJECT_DIR)), rule: 'CLAUDE_PROJECT_DIR' };
  return { dir: base, rule: 'cwd' };
}

/** The nearest `.agent-art.json` from dir up to the filesystem root, or null. */
export function findConfig(dir, { exists = (f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() === true } = {}) {
  let d = path.resolve(dir);
  for (;;) {
    const f = path.join(d, CONFIG_NAME);
    if (exists(f)) return f;
    const up = path.dirname(d);
    if (up === d) return null;
    d = up;
  }
}

/**
 * Read and check one config file. Throws (never falls back to the flat home) when it does not
 * parse, has another version or a bad slug.
 */
export function readConfig(file) {
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { throw new Error(`project config ${file} does not parse (${err.message}); fix it or delete it, or rebind with art_project use`); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(`project config ${file} is not a JSON object like {"version":1,"project":"<name>"}`);
  if (j.version !== CONFIG_VERSION) throw new Error(`project config ${file}: version must be ${CONFIG_VERSION}, got ${JSON.stringify(j.version)}`);
  if (!validSlug(j.project)) throw new Error(`project config ${file}: project ${JSON.stringify(j.project)} is not a valid name ([a-z0-9][a-z0-9._-]{0,63})`);
  return { version: j.version, project: j.project };
}

/** The store folder of a project under the top home; the flat home for null / "(home)". */
export function storePath(home, project) {
  const top = path.resolve(home);
  if (project == null || project === FLAT) return top;
  if (!validSlug(project)) throw new Error(`project ${JSON.stringify(project)} is not a valid name ([a-z0-9][a-z0-9._-]{0,63})`);
  return path.join(top, 'spaces', project);
}

/** Stat signature of a file (null when it is gone), for the cheap per-call change check. */
export function statSig(file) {
  const st = file ? fs.statSync(file, { throwIfNoEntry: false }) : null;
  return st ? `${st.size}:${st.mtimeMs}:${st.ino}` : null;
}

/**
 * Resolve the binding once. Returns { project, store, config, start, rule, sig, error? }.
 * project null = the flat home. A bad config gives `error` (callers refuse every tool but
 * `where` / `use` with it) and never the flat home.
 */
export function resolveBinding({ home, project, dir, env = process.env, cwd = process.cwd(), client = 'mcp' } = {}) {
  const s = startFolder({ project, dir, env, cwd, client });
  const base = { start: s.dir, rule: s.rule, config: null, sig: null };
  if (s.project != null) {
    if (!validSlug(s.project)) return { ...base, project: null, store: null, error: `project ${JSON.stringify(s.project)} (${s.rule}) is not a valid name ([a-z0-9][a-z0-9._-]{0,63})` };
    return { ...base, project: s.project, store: storePath(home, s.project) };
  }
  const config = findConfig(s.dir);
  if (!config) return { ...base, project: null, store: path.resolve(home) };
  const sig = statSig(config);
  try {
    const c = readConfig(config);
    return { ...base, config, sig, rule: `${s.rule} + ${CONFIG_NAME}`, project: c.project, store: storePath(home, c.project) };
  } catch (err) {
    return { ...base, config, sig, project: null, store: null, error: err.message };
  }
}

/** `art_project where`: a binding as text. */
export function whereText(b, home) {
  const store = b.error ? null : b.project ? storePath(home, b.project) : path.resolve(home);
  return [`project: ${b.project ?? FLAT}`, `store: ${store ?? '(none)'}`, `start: ${b.start} (rule: ${b.rule})`, `config: ${b.config ?? '(none)'}`, ...(b.error ? [`error: ${b.error}`] : [])].join('\n');
}

/**
 * `art_project where` / `use`, for every client (MCP, CLI tool in-process or through the broker):
 * they work while the config is bad. `binding` is the client's current binding; `rebind(b)` stores
 * the new one after `use` and returns it; `adopt(args)` runs the project_adopt op on the new store.
 */
export async function projectAction(a, { home, binding, rebind, adopt, client = 'mcp' }) {
  if (a.action === 'where') return { text: whereText(binding, home) };
  const name = a.name;
  if (typeof name !== 'string' || (name !== FLAT && !validSlug(name))) throw new Error(`project ${JSON.stringify(name)} is not a valid name ([a-z0-9][a-z0-9._-]{0,63}) or (home)`);
  const file = path.join(binding.start, CONFIG_NAME);
  if (name === FLAT) fs.rmSync(file, { force: true });
  else fs.writeFileSync(file, JSON.stringify({ version: CONFIG_VERSION, project: name }) + '\n');
  const nb = rebind(resolveBinding({ home, dir: binding.start, env: {}, cwd: binding.start, client }));
  const where = whereText(nb, home);
  if (!a.adopt) return { text: where };
  // adopt: plan (nothing moves), then plan_id + confirm:true moves the flat-home project here
  if (name === FLAT || nb.error) throw new Error(`adopt needs a project name (bound now: ${where.split('\n')[0]})`);
  const r = await adopt({ name, plan_id: a.plan_id, confirm: a.confirm });
  return { text: `${where}\nadopt: ${JSON.stringify(r)}` };
}

/**
 * The per-call change check: one stat of the bound config. Returns null when nothing changed or
 * the file names the same project, else the one reply line (once per change). The binding never
 * moves here.
 */
export function changeNote(binding) {
  if (!binding?.config) return null;
  const sig = statSig(binding.config);
  if (sig === binding.sig) return null;
  const bound = binding.project ?? FLAT;
  let now;
  if (sig == null) now = null;
  else { try { now = readConfig(binding.config).project; } catch { now = undefined; } }
  binding.sig = sig; // once per change: the next call is quiet until the file changes again
  if (now === binding.project) return null;
  if (now === null) return `project: config ${binding.config} is gone; still bound to ${bound}; art_project use <name> to switch`;
  if (now === undefined) return `project: config ${binding.config} no longer parses; still bound to ${bound}; art_project use <name> to switch`;
  return `project: config now names ${now}; still bound to ${bound}; art_project use ${now} to switch`;
}
