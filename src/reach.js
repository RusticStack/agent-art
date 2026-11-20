// Reaching outside the session's store (project per folder, OPT18 A5). Every tool acts on one
// store; these three are the explicit ways out, and each is a copy, never a live link:
//   art_list {scope:"all"}          store names with counts, from folder listings only (no canvas,
//                                   model or audio file is opened)
//   art_project import {from,names} copy named assets of another store (or "(home)") and what they
//                                   depend on (graph closure) into this store
//   art_project use {adopt:true}    plan, then apply: move a flat-home project into this store;
//                                   an asset the flat home still uses is copied, not moved; the
//                                   moved originals go to the flat home's trash (restore undoes it)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FLAT, storePath, validSlug } from './project.js';
import { assetType } from './assettypes.js';

const kindOf = (id) => id.slice(0, id.indexOf(':'));
const nameOf = (id) => id.slice(id.indexOf(':') + 1);
/** Relations that never make one asset depend on another (as cleanup.js). */
const NEUTRAL = new Set(['exports_to', 'replaces', 'layer_of']);
const LIST_MAX = 20;

/** The store name of an Engine: "(home)" for the flat home, else its project. */
export function storeName(e) {
  return path.resolve(e.home) === path.resolve(e.sharedHome) ? FLAT : path.basename(e.home);
}

/**
 * The Engine of another store of the same top home. A server's hub hands out its live Engines
 * (engine.peerHook); elsewhere (CLI, broker worker) a fresh Engine is made for the call.
 */
export function peerOf(e, project) {
  const want = project == null || project === '' ? FLAT : project;
  if (want !== FLAT && !validSlug(want)) throw new Error(`project ${JSON.stringify(project)} is not a valid name ([a-z0-9][a-z0-9._-]{0,63}) or (home)`);
  if (want === storeName(e)) return e;
  const dir = want === FLAT ? e.sharedHome : storePath(e.sharedHome, want);
  if (want !== FLAT && !fs.existsSync(dir)) throw new Error(`no store "${want}" (art_list {scope:"all"} lists them)`);
  if (e.peerHook) return e.peerHook(want);
  // no server: a fresh Engine for this call, flushed when the op ends (flushPeers)
  e.peerCache ??= new Map();
  if (!e.peerCache.has(want)) e.peerCache.set(want, new e.constructor({ home: dir, sharedHome: e.sharedHome, cwd: e.cwd }));
  return e.peerCache.get(want);
}
/** Save what the fresh peer Engines of a call wrote (none in a server: its live Engines save themselves). */
export function flushPeers(e) {
  for (const p of e.peerCache?.values() || []) p.flush();
}

// ---------- scope: "all" ----------
const dirCount = (dir, ext) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith(ext) && !f.endsWith(`.meta${ext}`)).length; } catch { return 0; } };
/**
 * Counts of one store from folder listings (no asset file is opened). The index files are not
 * counted: an entry stays until the store's next scan, so a moved canvas would still count.
 */
export function storeCounts(dir) {
  return { canvases: dirCount(path.join(dir, 'canvases'), '.json'), models: dirCount(path.join(dir, 'models'), '.json'), audio: dirCount(path.join(dir, 'audio'), '.json'), projects: dirCount(path.join(dir, 'projects'), '.json') };
}export function listAll(e) {
  let names = [];
  try { names = fs.readdirSync(path.join(e.sharedHome, 'spaces'), { withFileTypes: true }).filter((d) => d.isDirectory() && validSlug(d.name)).map((d) => d.name).sort(); } catch { /* no spaces yet */ }
  const stores = [{ store: FLAT, ...storeCounts(e.sharedHome) }, ...names.map((n) => ({ store: n, ...storeCounts(storePath(e.sharedHome, n)) }))];
  return { stores, bound: storeName(e), next: 'art_project import {from:"<store>", names:[..]} copies assets (and what they need) into this store' };
}

// ---------- the graph closure ----------
/** Forward (asset -> assets it needs) and backward maps over every non-neutral edge, by owning asset. */
function depMaps(S) {
  const fwd = new Map(), back = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, new Set()); m.get(k).add(v); };
  for (const ed of S.graph.all().edges) {
    if (NEUTRAL.has(ed.rel)) continue;
    const f = S.cleanup.assetOf(ed.from), t = S.cleanup.assetOf(ed.to);
    if (!f || !t || f === t || kindOf(t) === 'export' || kindOf(f) === 'export') continue;
    push(fwd, f, t);
    push(back, t, f);
  }
  return { fwd, back };
}
/** The named assets and everything they need, transitively. */
function closure(fwd, ids) {
  const out = new Set(ids), queue = [...ids];
  while (queue.length) for (const t of fwd.get(queue.shift()) || []) if (!out.has(t)) { out.add(t); queue.push(t); }
  return out;
}
/** Store-relative files of an asset in S (files outside the store are not carried). */
function relFiles(S, id) {
  return S.cleanup.files(id).map((f) => path.relative(S.home, f)).filter((r) => r && !r.startsWith('..') && !path.isAbsolute(r));
}
const short = (list) => (list.length > LIST_MAX ? [...list.slice(0, LIST_MAX), `+${list.length - LIST_MAX} more`] : list);

/**
 * Copy assets of S into T: files, then the stored graph edges between them, their node data and
 * review notes (with pictures). Assets already in T are kept as they are (listed in kept).
 */
function copyInto(S, T, ids, source) {
  const kept = [], copied = [];
  const order = [...ids].sort((x, y) => (kindOf(x) === 'project' ? 0 : 1) - (kindOf(y) === 'project' ? 0 : 1) || x.localeCompare(y, 'en'));
  for (const id of order) {
    try { assetType(kindOf(id))?.flush?.(S, nameOf(id)); } catch { /* best effort */ }
  }
  for (const id of order) {
    if (T.cleanup.exists(id)) { kept.push(id); continue; }
    const files = relFiles(S, id);
    if (!files.length) continue;
    for (const r of files) { const to = path.join(T.home, r); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(S.home, r), to); }
    try { assetType(kindOf(id)).reload(T, nameOf(id), source); } catch (err) { throw new Error(`${id}: copied but could not load it here (${err.message})`); }
    copied.push(id);
  }
  // graph data that belongs to the carried assets
  const own = (x) => (typeof x === 'string' && x.includes(':') ? S.cleanup.assetOf(x) : null);
  const carried = new Set(copied);
  const sg = S.graph.data, tg = T.graph.data;
  const key = (ed) => `${ed.from}\u0000${ed.rel}\u0000${ed.to}`;
  const have = new Set(tg.edges.map(key));
  let edges = 0, notes = 0;
  for (const ed of sg.edges) {
    const f = own(ed.from), t = own(ed.to);
    if (!f || !t || !(carried.has(f) || carried.has(t)) || !ids.has(f) || !ids.has(t) || have.has(key(ed))) continue;
    tg.edges.push({ ...ed });
    have.add(key(ed));
    edges++;
  }
  for (const [nid, data] of Object.entries(sg.nodes)) if (carried.has(own(nid)) && !tg.nodes[nid]) tg.nodes[nid] = structuredClone(data);
  tg.reviews ||= [];
  for (const r of sg.reviews || []) {
    if (!carried.has(own(r.asset))) continue;
    const rec = structuredClone(r);
    if (tg.reviews.some((x) => x.id === rec.id)) rec.id = `r${++tg.reviewSeq}`;
    else tg.reviewSeq = Math.max(tg.reviewSeq || 0, Number(String(rec.id).slice(1)) || 0);
    for (const h of rec.history || []) if (h.img) {
      const from = path.join(S.reviews.dir, h.img), to = path.join(T.reviews.dir, h.img);
      if (fs.existsSync(from) && !fs.existsSync(to)) { fs.mkdirSync(T.reviews.dir, { recursive: true }); fs.copyFileSync(from, to); }
    }
    tg.reviews.push(rec);
    notes++;
  }
  // group membership (asset part_of group:g) of carried assets; the group is made here when missing
  for (const ed of sg.edges) {
    if (ed.rel !== 'part_of' || !ed.to?.startsWith?.('group:')) continue;
    const f = own(ed.from);
    if (!f || !carried.has(f) || have.has(key(ed))) continue;
    const gname = nameOf(ed.to);
    if (!tg.groups[gname]) { const sgrp = sg.groups[gname] || {}; tg.groups[gname] = { created: sgrp.created ?? Date.now(), ...(sgrp.note ? { note: sgrp.note } : {}) }; }
    tg.edges.push({ ...ed });
    have.add(key(ed));
    edges++;
  }
  if (copied.length) T.graph.save({ action: 'imported', from: storeName(S), count: copied.length });
  return { copied, kept, edges, notes };
}

// ---------- import ----------
function project_import(a = {}, source = 'agent') {
  if (a.from === undefined) throw new Error('import needs from: a store name or "(home)" (art_list {scope:"all"} lists them)');
  const names = [].concat(a.names ?? []);
  if (!names.length) throw new Error('import needs names: [assets to copy, e.g. "hero", "model:ship"]');
  const S = peerOf(this, a.from);
  if (S === this) throw new Error(`"${a.from}" is this session's own store`);
  const picked = names.map((n) => { const id = S.cleanup.assetOf(S.graph.resolve(String(n), { mustExist: true })); if (!id) throw new Error(`"${n}" is not an asset that can be copied`); return id; });
  const clash = picked.filter((id) => this.cleanup.exists(id));
  if (clash.length) throw new Error(`refused, nothing copied: ${short(clash).join(', ')} already in this store (rename or remove it here first)`);
  const { fwd } = depMaps(S);
  const set = closure(fwd, picked);
  let r;
  try { r = copyInto(S, this, set, source); } finally { flushPeers(this); }
  const named = new Set(picked);
  return {
    imported: r.copied.length, from: storeName(S),
    items: short(r.copied.map((id) => (named.has(id) ? id : `${id} (needed)`))),
    ...(r.kept.length ? { kept: short(r.kept.map((id) => `${id} (already here)`)) } : {}),
    ...(r.edges || r.notes ? { also: `${r.edges} graph edge(s), ${r.notes} review note(s)` } : {}),
  };
}

// ---------- adopt ----------
/** The adopt plan: which flat-home assets move into this store and which are only copied. */
function adoptPlan(T, S, name) {
  const members = S.cleanup.allAssets().filter((id) => (kindOf(id) === 'project' ? nameOf(id) === name : S.cleanup.info(id).project === name));
  if (!members.length) throw new Error(`the flat home has no project "${name}" (nothing to adopt; art_project use without adopt starts empty)`);
  const { fwd, back } = depMaps(S);
  const set = closure(fwd, members);
  const memberSet = new Set(members);
  // stays in the flat home (copied): not a member, used by an asset outside the set, or needed by one that stays
  const stays = new Set([...set].filter((id) => !memberSet.has(id) || [...(back.get(id) || [])].some((u) => !set.has(u))));
  const why = new Map();
  for (const id of stays) if (memberSet.has(id)) why.set(id, `used by ${[...back.get(id)].filter((u) => !set.has(u)).slice(0, 2).join(', ')}`);
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of stays) for (const t of fwd.get(id) || []) if (!stays.has(t) && set.has(t)) { stays.add(t); why.set(t, `needed by ${id}`); grew = true; }
  }
  const move = [...set].filter((id) => !stays.has(id)).sort();
  const copy = [...stays].sort();
  const clash = [...set].filter((id) => T.cleanup.exists(id) && !stays.has(id));
  const id = 'a' + crypto.createHash('sha1').update(JSON.stringify({ name, move, copy })).digest('hex').slice(0, 10);
  return { id, move, copy, why, clash, set };
}
function project_adopt(a = {}, source = 'agent') {
  const name = a.name;
  if (storeName(this) === FLAT) throw new Error('adopt runs in a bound session: art_project use {name, adopt:true}');
  if (name !== storeName(this)) throw new Error(`adopt brings the flat-home project "${name}" into its own store; this session is bound to ${storeName(this)}`);
  const S = peerOf(this, FLAT);
  const p = adoptPlan(this, S, name);
  const lines = (list) => short(list.map((id) => (p.why.has(id) ? `${id} (${p.why.get(id)})` : id)));
  const report = { plan_id: p.id, move: p.move.length, copy: p.copy.length, moves: short(p.move), ...(p.copy.length ? { copies: lines(p.copy) } : {}), ...(p.clash.length ? { clash: short(p.clash) } : {}) };
  if (a.confirm !== true) {
    return { ...report, next: p.clash.length ? `blocked: ${p.clash.length} asset(s) already in this store (remove them here first)` : `art_project use {name:"${name}", adopt:true, plan_id:"${p.id}", confirm:true} moves them (the originals go to the flat home's trash; art_cleanup restore in the flat home undoes it)` };
  }
  if (a.plan_id !== p.id) throw new Error(`refused, nothing moved: ${a.plan_id ? `plan ${a.plan_id} is out of date (the flat home changed; this plan is ${p.id})` : 'apply needs the plan_id of the plan'}; run the plan again`);
  if (p.clash.length) throw new Error(`refused, nothing moved: ${short(p.clash).join(', ')} already in this store`);
  let r, batch;
  try {
    r = copyInto(S, this, p.set, source);
    batch = p.move.length ? S.cleanup.removeAssets(p.move.map((id) => ({ id })), { source, via: 'project adopt', full: true }) : null;
  } finally { flushPeers(this); }
  return {
    adopted: name, moved: p.move.length, copied: p.copy.length, ...(r.kept.length ? { kept: short(r.kept) } : {}),
    ...(r.edges || r.notes ? { also: `${r.edges} graph edge(s), ${r.notes} review note(s)` } : {}),
    ...(batch ? { trash: batch.id, next: `in the flat home: art_cleanup restore {ids:["${batch.id}"]} puts the originals back` } : {}),
  };
}

export const REACH_OPS = { project_import, project_adopt };

/**
 * The other store a reach call writes or reads besides its own (broker lock: both stores' slots
 * are held for the whole call). Null for every other call.
 */
export function reachStore(home, call) {
  const a = call.args || {};
  const op = call.kind === 'op' ? call.name : call.kind === 'tool' && call.name === 'art_project' ? `project_${a.action}` : null;
  if (call.kind === 'batch') { for (const it of call.items || []) { const s = reachStore(home, { kind: 'op', name: it.op, args: it.args }); if (s) return s; } return null; }
  if (op === 'project_adopt') return home;
  if (op === 'project_import' && typeof a.from === 'string') return a.from === FLAT ? home : validSlug(a.from) ? storePath(home, a.from) : null;
  return null;
}
