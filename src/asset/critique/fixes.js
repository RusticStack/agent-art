// Fixes in the tool's vocabulary, shared by checks. A fix is {kind, text, apply?}:
//   kind "command": text holds the exact call, apply = {tool, args} is the same call, structured
//                   (art_model update {name, set:{<part>:{..}}}).
//   kind "advice":  what to do when no single verified call does it.
// Checks do not decide which command is right: an issue carries CANDIDATES (_cands: [{f, pre, post,
// alias?}], preferred first) and an honest fallback (_advice). The critique (index.js) applies each
// candidate to a copy of the definition in memory, rebuilds, re-runs every check and emits the first
// one that is strictly better (the issue gone, nothing new, the score not lower) as the command, with
// verified:{score_after, issues_after}; when none verifies, the advice; when the time budget runs out
// first, the advice marked unverified. Issues carry the result as {fix, fix_kind, apply?, verified?}.
import { HOOKS } from './hooks.js';
import { setLengths } from '../../model/style.js';

const js = (v) => JSON.stringify(v);
/** A part label in prose: part 12 | "name". */
export const nm = (l) => (typeof l === 'number' ? `part ${l}` : JSON.stringify(l));
/** Rounding of geometry numbers a fix computes (geometry units: px, or 1/32 m in smooth): 0.001. */
export const rnd = (ctx, v) => Math.round(v * 1e3) / 1e3 || 0; // eslint-disable-line no-unused-vars
export const vec = (ctx, v) => `[${v.map((x) => rnd(ctx, x)).join(',')}]`;

// ---- what the agent reads: the model's own unit (px for pixel, metres for smooth: spec.out) ----
const outOf = (ctx) => ctx.spec.out ?? 1;
/** A geometry length as a number in the model's unit (pixel: rnd as before; smooth: metres, 1e-6). */
export const lenN = (ctx, v) => { const o = outOf(ctx); return o === 1 ? rnd(ctx, v) : Math.round(v * o * 1e6) / 1e6 || 0; };
/** A geometry length as text with d decimals in px (smooth: metres, d + 2 decimals, trailing zeros dropped). */
export const lenF = (ctx, v, d = 2) => { const o = outOf(ctx); return o === 1 ? Number(v).toFixed(d) : String(+(v * o).toFixed(d + 2)); };
/** An area (power 2) or volume (power 3) as text, same rule. */
export const powF = (ctx, v, p, d = 2) => { const o = outOf(ctx); return o === 1 ? Number(v).toFixed(d) : String(+(v * o ** p).toPrecision(4)); };
/** "1.5 px" / "0.047 m": a geometry length with its unit. */
export const lenU = (ctx, v) => `${lenN(ctx, v)} ${ctx.spec.unit}`;

export const advice = (text) => ({ kind: 'advice', text });
/** Issue fields of a fix (pre / post: prose around the text; a command's call stays the first one). */
export const fields = (f, pre = '', post = '') => ({ fix: `${pre}${f.text}${post}`, fix_kind: f.kind, ...(f.apply ? { apply: f.apply } : {}) });
/** A candidate command for verification: f = the command, pre / post = prose, alias = {label: label} parts it merges. */
export const cand = (f, pre = '', post = '', alias = null) => (f && f.kind === 'command' ? { f, pre, post, ...(alias ? { alias } : {}) } : null);

const val = (v) => (Array.isArray(v) && v.every((x) => typeof x === 'number') ? `[${v.join(',')}]` : js(v));
/**
 * `art_model update {name, set:{<part>:{..}, ..}}` as a command. set: {target: patch (null deletes the
 * part)} in geometry units. The call is in the model's own unit (smooth: metres, through P0.1's
 * setLengths, rounded to 1e-6 m); `iset` keeps the geometry-unit patch the critique verifies with.
 */
export function setCmd(ctx, set) {
  const iset = Object.fromEntries(Object.entries(set).map(([t, p]) => [String(t), p]));
  const o = outOf(ctx);
  const r6 = (v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 || 0 : Array.isArray(v) ? v.map(r6) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r6(x)])) : v);
  const shown = o === 1 ? iset : Object.fromEntries(Object.entries(setLengths(ctx.def0.parts || [], iset, o)).map(([t, p]) => [t, p === null ? null : r6(p)]));
  const body = Object.entries(shown).map(([t, patch]) => `${js(String(t))}:${patch === null ? 'null' : `{${Object.entries(patch).map(([k, v]) => `${k}:${val(v)}`).join(', ')}}`}`).join(', ');
  const args = { action: 'update', name: ctx.def0.name, set: shown };
  return { kind: 'command', text: `art_model update {name:${js(ctx.def0.name)}, set:{${body}}}`, apply: { tool: 'art_model', args }, iset };
}
/** One part, one patch. */
export const setFix = (ctx, target, patch) => setCmd(ctx, { [target]: patch });

/** The remesh, in words (advice: it writes another model, which a critique of this one cannot verify; never a runnable call). */
export const remeshText = (ctx) => `remesh a cleaned copy (art_model remesh, method cleanup, into a new model ${js(`${ctx.def0.name}_closed`)}: welds, fixes winding, fills holes up to 16 edges; it writes a new baked model, so critique that one)`;

/**
 * Move copies of expanded parts by world vectors: moves = [{i, k, d}] (k = copy index). Each maps to
 * the stored edit that moves it (ctx.moveSet: at through mirror / array / assembly frames, or an
 * on_hull lift); boolean cutters merged into a moved part move with it. A command, or null when a
 * move maps onto no stored edit or two moves of one stored part disagree.
 */
export function moveFix(ctx, moves, { cutters = true } = {}) {
  const sc = HOOKS.mutant === 'short_moves' ? 0.8 : 1;
  const all = moves.map(({ i, k, d }) => ({ i, k, d: d.map((v) => v * sc) }));
  if (cutters) for (const m of moves) for (const c of ctx.parts[m.i]?.merged || []) if (!all.some((x) => x.i === c)) all.push({ i: c, k: 0, d: m.d });
  const set = {};
  // many copies of one part moved alike: the first, second and last copy decide (an array's frames
  // differ by a translation or a turn, and a turn shows up between any two of them)
  const byPart = new Map();
  for (const m of all) { const l = byPart.get(m.i) || []; l.push(m); byPart.set(m.i, l); }
  const same = (a, b) => a.d.every((v, c) => Math.abs(v - b.d[c]) < 1e-12);
  const pick = [];
  for (const l of byPart.values()) {
    if (l.length > 3 && l.every((m) => same(m, l[0]))) pick.push(l[0], l[1], l[l.length - 1]); else pick.push(...l);
  }
  all.length = 0; all.push(...pick);
  for (const [j, { i, k, d }] of all.entries()) {
    // (thousands of shells: the time budget holds here too)
    if ((j & 31) === 0 && ctx.due) ctx.due();
    const ms = ctx.moveSet(i, k, d);
    if (!ms) return null;
    const prev = set[ms.target];
    if (prev && js(prev) !== js(ms.patch)) return null;
    set[ms.target] = ms.patch;
  }
  // a stored part centred on the model's x = 0 / z = 0 plane stays centred: its own at, and the whole
  // set of parts and copies it makes (a radial ring, a joined pair) must not shift off the plane
  for (const [t, patch] of Object.entries(set)) {
    const s = /^\d+$/.test(t) ? Number(t) : ctx.def0.parts.findIndex((p) => p && p.name === t);
    const sp = ctx.def0.parts[s];
    if (!sp) continue;
    const at0 = sp.transform?.translate ?? sp.transform?.at ?? sp.at ?? [0, 0, 0], at1 = patch.transform?.translate ?? patch.transform?.at ?? patch.at;
    if (at1) for (const k of [0, 2]) if (Math.abs(Number(at0[k] ?? 0)) < 1e-9 && Math.abs(at1[k]) > 1e-9) return null;
    const qs = ctx.parts.filter((q) => q.src === s && q.bounds);
    if (!qs.length) continue;
    const mn = [0, 1, 2].map((k) => Math.min(...qs.map((q) => q.bounds.min[k]))), mx = [0, 1, 2].map((k) => Math.max(...qs.map((q) => q.bounds.max[k])));
    const shift = ctx.built.shift || [0, 0, 0], size = Math.max(...[0, 1, 2].map((k) => mx[k] - mn[k]));
    const centred = [0, 2].filter((k) => Math.abs((mn[k] + mx[k]) / 2 - shift[k]) <= Math.max(ctx.spec.contact, 1e-3 * size));
    if (!centred.length) continue;
    const m = ctx.placementShift(s, patch);
    if (m && centred.some((k) => Math.abs(m[k]) > Math.max(1e-6, 1e-5 * size))) return null;
  }
  return setCmd(ctx, set);
}

const AXIS_WORDS = [['right', 'left'], ['up', 'down'], ['forward', 'back']];
/** A move in plain words: "0.4 px up (+y)", "1.2 px along [0.71,0.71,0]". */
export function moveWords(ctx, d) {
  const L = Math.hypot(...d);
  if (L < 1e-12) return `0 ${ctx.spec.unit}`;
  const u = d.map((v) => v / L);
  let k = 0;
  for (let j = 1; j < 3; j++) if (Math.abs(u[j]) > Math.abs(u[k])) k = j;
  if (Math.abs(u[k]) > 0.9995) return `${lenU(ctx, L)} ${AXIS_WORDS[k][u[k] > 0 ? 0 : 1]} (${u[k] > 0 ? '+' : '-'}${'xyz'[k]})`;
  return `${lenU(ctx, L)} along [${u.map((v) => Math.round(v * 100) / 100 || 0).join(',')}]`;
}
/** A unit direction in words: "+y", "-x", "[0.17,0.98,0]". */
export function dirName(u) {
  let k = 0;
  for (let j = 1; j < 3; j++) if (Math.abs(u[j]) > Math.abs(u[k])) k = j;
  return Math.abs(u[k]) > 0.9995 ? `${u[k] > 0 ? '+' : '-'}${'xyz'[k]}` : `[${u.map((v) => Math.round(v * 100) / 100 || 0).join(',')}]`;
}
/** Where a move command puts a stored part, in words: "to at [16,0,0]" / "to lift 0.5". */
export function landing(f, target) {
  const p = f?.apply?.args?.set?.[String(target)];
  if (!p) return '';
  if (p.at) return ` to at [${p.at.join(',')}]`;
  if (p.transform) { const t = p.transform.translate ?? p.transform.at; if (t) return ` to ${p.transform.translate ? 'translate' : 'at'} [${t.join(',')}]`; }
  if (p.on_hull) return ` to lift ${p.on_hull.lift}`;
  return '';
}

const centre = (b) => [0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2);
/** Which face of box ob the point c is outside of most: axis * 2 + (positive side ? 1 : 0). */
const sideOf = (c, ob) => {
  let best = -1, out = 0;
  for (let k = 0; k < 3; k++) {
    const h = Math.max(1e-9, (ob.max[k] - ob.min[k]) / 2), r = (c[k] - (ob.max[k] + ob.min[k]) / 2) / h;
    if (Math.abs(r) > best + 1e-9) { best = Math.abs(r); out = k * 2 + (r > 0 ? 1 : 0); }
  }
  return out;
};
/** Share of a piece's own size a design-keeping move may take (interpenetration; floating: 1 = its size). */
export const MOVE_FRACTION = 0.25;
/**
 * Does a move of piece pc by d keep the design? null when it does, else why not (in words): longer
 * than frac of the piece's extent along the move, taking a centred part off its centre plane (x = 0 /
 * z = 0 of the model, or the centre of the part it meets), changing which face of `other` it sits on,
 * moving a rig node / socket / clip / pose target (rig:true), or moving every copy of an array /
 * mirror when only some are in the issue (copies: {n in the issue, of all}).
 */
export function moveCheck(ctx, pc, d, { other = null, frac = MOVE_FRACTION, rig = true, size = null, copies = null, joints = true } = {}) {
  const L = Math.hypot(...d);
  if (L < 1e-12) return null;
  // a move of an arrayed / mirrored part moves every copy: not when only some of them are in the issue
  // (the others would leave the places they were designed for)
  if (copies && copies.of > 1 && copies.n < copies.of) return `it would move all ${copies.of} copies of ${nm(pc.q.label)}, and only ${copies.n} ${copies.n === 1 ? 'is' : 'are'} in this overlap`;
  // the part's own size: its largest extent (a thin plate may slide off its thickness)
  const b = pc.bounds, ext = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
  const own = size ?? Math.max(...ext);
  if (L > frac * own + 1e-9) return `the move (${lenU(ctx, L)}) is more than ${Math.round(frac * 100)}% of its size (${lenU(ctx, own)})`;
  // centred: within the contact distance of the plane; any drift off it (beyond rounding) breaks it
  const tol = Math.max(ctx.spec.contact, 1e-3 * Math.max(...ext)), drift = Math.max(1e-6, 1e-5 * Math.max(...ext));
  const c = centre(b), shift = ctx.built.shift || [0, 0, 0];
  for (const k of [0, 2]) if (Math.abs(c[k] - shift[k]) <= tol && Math.abs(d[k]) > drift) return `it is centred on the model's ${'xyz'[k]} = 0 plane and the move takes it off`;
  if (other && other.bounds) {
    // centred on the other part across the move: a sideways drift breaks it (along the move it cannot stay)
    const oc = centre(other.bounds);
    let main = 0;
    for (let k = 1; k < 3; k++) if (Math.abs(d[k]) > Math.abs(d[main])) main = k;
    for (let k = 0; k < 3; k++) if (k !== main && Math.abs(c[k] - oc[k]) <= tol && Math.abs(d[k]) > drift) return `it is centred on ${nm(other.label)} along ${'xyz'[k]} and the move takes it off`;
    if (sideOf(c, other.bounds) !== sideOf(c.map((v, k) => v + d[k]), other.bounds)) return `it would end up on another face of ${nm(other.label)}`;
  }
  if (rig) {
    const w = rigBound(ctx, pc.q);
    if (w) return `${nm(pc.q.label)} is kept where it is: ${w}`;
    const dw = rigDescendant(ctx, pc.q);
    if (dw) return `${nm(pc.q.label)} is kept where it is: ${dw}`;
    // (other: a part {q, bounds} or a critique part itself)
    const oq = other ? other.q ?? other : null;
    if (joints && oq && (oq.p || (oq.src !== null && oq.src !== undefined))) { const pj = pairJoint(ctx, pc.q, oq); if (pj) return `${nm(pc.q.label)} is kept where it is: ${pj}`; }
  }
  return null;
}

/**
 * THE RIG RULE (every check and the critique's candidate gate use it). A part is RIG-BOUND when it
 * articulates (rigKind): it or an ancestor is a clip / pose / constraint / mechanism target, it is a
 * socket target or carries a socket, or it is a skeleton / skin node or has a pivot / joint of its own.
 * A bare parent link is grouping: such a part is static (normal checks, penalties and fixes; a move of
 * a static parent carries its children, refused when one of them is rig-bound). Two parts whose
 * relative transform changes in a clip or pose, or that hang on each other through a pivot, form a
 * joint (pairJoint): within that issue both count as rig-bound. The critique never emits a command
 * that moves, resizes, retypes or unions a rig-bound part; a fix changes a non-rig-bound partner
 * instead, and an issue whose parts are all rig-bound is info (no penalty, no command, a sentence
 * saying why it was left). Looks-only edits (RIG_SAFE) stay allowed. -> why (in words) | null.
 */
/**
 * The animated parent every part in the list rides on, when none of them moves by itself (no pivot,
 * joint, skeleton node, clip or pose channel of its own) and they share one direct parent that is
 * animated -> its name | null (review 6 M2: a rider's gap to its parent never closes).
 */
export function riderParentOf(ctx, qs) {
  let parent = null;
  for (const q of qs) {
    const p = storedOf(ctx, q), k = p ? rigKind(ctx, q) : null;
    if (!p || k?.kind !== 'animated_parent' || p.parent === undefined || p.parent === null) return null;
    if (parent !== null && String(p.parent) !== parent) return null;
    parent = String(p.parent);
  }
  const pp = parent !== null ? byName(ctx, parent) : null;
  return pp && animatedBy(ctx, parent) ? parent : null;
}
export function rigBound(ctx, q) { return q ? rigKind(ctx, q)?.why ?? null : null; }
/** Every part in the list rig-bound (or the two form a joint)? -> the sentence saying why the issue is left | null. */
export function allRigBound(ctx, qs, { joints = true } = {}) {
  // (joints: an overlap or gap at a joint is by design; z-fighting passes false: a flicker is a
  // defect even there, and the free partner may change)
  if (joints && qs.length === 2) {
    const pj = pairJoint(ctx, qs[0], qs[1]);
    if (pj) return `left as it is: ${pj}, and the critique never moves, resizes, retypes or joins the parts of a joint`;
  }
  const ws = qs.map((q) => [q, rigBound(ctx, q)]);
  if (!ws.length || ws.some(([, w]) => !w)) return null;
  return `left as it is: every part in it is rig-bound (${ws.map(([q, w]) => `${nm(q.label)}: ${w.replace(/^it /, '')}`).join('; ')}), and the critique never moves, resizes, retypes or joins a rig-bound part`;
}
/** Patch fields a command may change on a rig-bound part (looks only: no move, size, type or union). */
const RIG_SAFE = new Set(['bevel', 'caps', 'color', 'material', 'texture', 'emissive', 'smooth']);
/** How many copies (array / mirror) the stored part `target` makes (1 = none). */
export function copiesOf(ctx, target) {
  const s = /^\d+$/.test(String(target)) ? Number(target) : (ctx.def0.parts || []).findIndex((p) => p && p.name === target);
  let n = 1;
  for (const q of ctx.parts) if (q.src === s || (q.src === null && q.i === s)) n = Math.max(n, (ctx.built.parts || []).find((x) => x.i === q.i)?.copies || 1);
  // (an assembly expands into parts of its own: count the stored part's array and mirror too)
  const sp = (ctx.def0.parts || [])[s];
  if (sp) {
    const mir = [].concat(sp.mirror ?? []).filter((v) => v !== false && v !== null && v !== undefined).length;
    n = Math.max(n, Math.max(1, Number(sp.array?.count) || 1) * 2 ** mir);
  }
  return n;
}
/**
 * A move by d of part q's at moves every copy alike: all its copies are in the issue (nIn of them; a
 * mirror copy moves mirrored, alike) and the array is not a turned one (radial: moving its at changes
 * the radius, a resize of the ring). Marks the candidate (allCopies, the text
 * "all N copies") and returns it; a candidate that does not qualify is returned unmarked (the gate
 * refuses it).
 */
export function copiesAlike(ctx, c, q, d, nIn) {
  const n = copiesOf(ctx, q.target);
  if (!c || n <= 1) return c;
  const sp = q.src !== null && q.src !== undefined ? ctx.def0.parts[q.src] : q.p;
  // (a mirror copy moves mirrored: alike, when it is in the issue too)
  const turned = !!(sp?.array && (sp.array.rotate || sp.array.about || sp.array.radius));
  if (nIn < n || turned) return c;
  c.allCopies = true;
  c.pre = c.pre.replace(/: $/, ` (all ${n} copies): `);
  return c;
}

/**
 * The gate every candidate command passes before it is verified (index.js): null when it may be
 * offered, else why not (in words). Refused: a patch beyond RIG_SAFE on a rig-bound part; a placement
 * patch (at, transform, lift) on an arrayed / mirrored part unless the check made sure every copy
 * moves alike (cand.allCopies). Any edit of such a part says "all N copies" (added when missing).
 */
export function gateCandidate(ctx, c) {
  for (const [t, patch] of Object.entries(c.f.apply?.args?.set || {})) {
    if (!patch) continue;
    const qs = ctx.parts.filter((q) => String(q.target) === String(t));
    const changes = Object.keys(patch).filter((k) => !RIG_SAFE.has(k));
    // a rider (on an animated parent, not moving by itself) may move within its parent: it keeps riding
    const riderMove = c.rider && changes.every((k) => k === 'at') && qs.every((q) => rigKind(ctx, q)?.kind === 'animated_parent');
    for (const q of qs) { const w = rigBound(ctx, q); if (w && changes.length && !riderMove) return `${nm(q.label)} is rig-bound (${w.replace(/^it /, '')}): the critique does not change its ${changes.join(', ')}`; }
    const placement = Object.keys(patch).some((k) => ['at', 'transform', 'on_hull', 'array', 'pivot', 'rotate'].includes(k));
    // a static parent carries its children: not when one of them is rig-bound
    if (placement || patch.boolean) for (const q of qs) { const w = rigDescendant(ctx, q); if (w) return `${nm(q.label)}: ${w}`; }
    if (patch.boolean) for (const q of qs) if (hasChildren(ctx, q)) return `other parts hang on ${nm(q.label)}: it stays a part of its own`;
    // a looks-only edit of a rig-bound part says so (decision B: allowed, and explicit)
    if (!changes.length && qs.some((q) => rigBound(ctx, q)) && !/looks only/.test(c.post)) c.post = `${c.post} (looks only: its position, size and pivot do not change)`;
    const n = copiesOf(ctx, t);
    if (n <= 1) continue;
    // a placement (at, transform, lift) moves each copy through its own frame: only when the check
    // made sure all copies move alike (allCopies); any other field changes every copy the same way
    if (placement && !c.allCopies) return `${nm(qs[0]?.label ?? t)} has ${n} copies (array / mirror) and this edit does not move all of them alike`;
    if (!new RegExp(`all ${n} copies`).test(`${c.pre}${c.post}`)) c.post = `${c.post} (all ${n} copies of ${nm(qs[0]?.label ?? t)})`;
  }
  return null;
}
/** The stored part a critique part comes from (its name may be undefined). */
const storedOf = (ctx, q) => q.p ?? (q.src !== null && q.src !== undefined ? ctx.def0.parts[q.src] : null);
const nameOf = (ctx, q) => storedOf(ctx, q)?.name;
/** Stored part by name (the model's parts). */
const byName = (ctx, n) => (ctx.def0.parts || []).find((p) => p && p.name !== undefined && String(p.name) === String(n)) || null;
/** Every name a structure refers to: its string values and its object keys, matched exactly (review 6 L1: a part named "keys" is not a clip target). */
function namesIn(o, out = new Set()) {
  if (typeof o === 'string') out.add(o);
  else if (Array.isArray(o)) for (const x of o) namesIn(x, out);
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { out.add(k); namesIn(v, out); }
  return out;
}
const mentionsIn = (o, name) => !!o && namesIn(o).has(String(name));
/** The nodes the clips / poses move: the part names of every key's parts (and of the pose a key names), parsed, not searched. */
function channelTargets(ctx) {
  if (ctx._channels) return ctx._channels;
  const d = ctx.def0, poses = d.poses && typeof d.poses === 'object' ? d.poses : {};
  const partsOf = (x) => (x && typeof x === 'object' && x.parts && typeof x.parts === 'object' && !Array.isArray(x.parts) ? Object.keys(x.parts) : []);
  const clip = new Set(), pose = new Set();
  for (const c of Object.values(d.clips && typeof d.clips === 'object' ? d.clips : {})) for (const k of Array.isArray(c?.keys) ? c.keys : []) {
    for (const n of partsOf(k)) clip.add(n);
    if (k && typeof k.pose === 'string') for (const n of partsOf(poses[k.pose])) clip.add(n);
  }
  for (const p of Object.values(poses)) for (const n of partsOf(p)) pose.add(n);
  return (ctx._channels = { clip, pose });
}
/** What animates the named part itself (an exact channel target): clip | pose | constraint | mechanism | null. */
function animatedBy(ctx, name) {
  const d = ctx.def0, ch = channelTargets(ctx);
  if (ch.clip.has(String(name))) return { kind: 'clip', why: 'a clip animates it' };
  if (ch.pose.has(String(name))) return { kind: 'pose', why: 'a pose moves it' };
  if (mentionsIn(d.constraints, name)) return { kind: 'constraint', why: 'a constraint drives it' };
  if (mentionsIn(d.mechanisms ?? d.mechanism, name)) return { kind: 'mechanism', why: 'a mechanism drives it' };
  return null;
}
/** A joint of its own: a skeleton / skin node, or an explicit pivot / joint (a rig before its clips). */
function ownJoint(ctx, p) {
  if (!p) return null;
  if (p.name !== undefined && (mentionsIn(ctx.def0.skeleton, p.name) || mentionsIn(ctx.def0.skin, p.name))) return { kind: 'skeleton', why: 'it is a skeleton / skin node' };
  if (p.bone) return { kind: 'skeleton', why: 'it is a bone' };
  if (p.pivot !== undefined && p.pivot !== null) return { kind: 'pivot', why: 'it has a pivot of its own (a joint)' };
  if (p.joint !== undefined && p.joint !== null) return { kind: 'pivot', why: 'it has a joint of its own' };
  return null;
}
/** The parent chain of a stored part, nearest first (cycle-safe). */
function ancestors(ctx, p) {
  const out = [], seen = new Set();
  for (let a = p?.parent !== undefined && p?.parent !== null ? byName(ctx, p.parent) : null; a && !seen.has(a); a = a.parent !== undefined && a.parent !== null ? byName(ctx, a.parent) : null) { seen.add(a); out.push(a); }
  return out;
}
/**
 * How a part is bound to the rig (the definition the help states): {kind, why} | null. A part is
 * rig-bound when it (or an ancestor up to the model root) is a clip / pose / constraint / mechanism
 * target, it is a socket target or carries a socket, or it is a skeleton / skin node or has a pivot /
 * joint of its own. A bare parent link is grouping, not rigging: such a part is static.
 */
export function rigKind(ctx, q) {
  const p = storedOf(ctx, q), name = nameOf(ctx, q);
  if (name !== undefined && name !== null) {
    const a = animatedBy(ctx, name);
    if (a) return a;
    if (mentionsIn(ctx.def0.sockets, name)) return { kind: 'socket', why: 'a socket refers to it' };
  }
  const j = ownJoint(ctx, p);
  if (j) return j;
  for (const an of ancestors(ctx, p)) {
    const a = an.name !== undefined ? animatedBy(ctx, an.name) : null;
    if (a) return { kind: 'animated_parent', why: `it hangs on ${nm(an.name)}, which is animated (${a.why.replace(/ it$/, ' that part')})` };
  }
  return null;
}
/**
 * A joint between two parts: their relative transform changes in a clip or pose, or a pivot / joint
 * / skeleton node lies between them in the parent tree (one hangs on the other through it). -> why | null.
 */
export function pairJoint(ctx, qa, qb) {
  const pa = storedOf(ctx, qa), pb = storedOf(ctx, qb);
  if (!pa || !pb || pa === pb) return null;
  const ca = [pa, ...ancestors(ctx, pa)], cb = [pb, ...ancestors(ctx, pb)];
  const common = ca.find((x) => cb.includes(x)) ?? null;
  // the nodes that move one relative to the other: each chain below the lowest common ancestor
  const path = [...ca.slice(0, common ? ca.indexOf(common) : ca.length), ...cb.slice(0, common ? cb.indexOf(common) : cb.length)];
  const both = `${nm(pa.name ?? qa.label)} and ${nm(pb.name ?? qb.label)} form a joint`;
  for (const x of path) {
    // animated: the two move apart in a clip / pose (related in the tree or not)
    const a = x.name !== undefined ? animatedBy(ctx, x.name) : null;
    if (a) return `${both} (${nm(x.name)}: ${a.why})`;
    // a pivot / joint turns one relative to the other only when they hang in the same tree
    const j = common ? ownJoint(ctx, x) : null;
    if (j) return `${both} (${nm(x.name ?? '?')}: ${j.why})`;
  }
  return null;
}
/**
 * A static part whose move carries rig-bound children: the first rig-bound descendant -> why | null
 * (a fix that moves a parent moves its children with it).
 */
export function rigDescendant(ctx, q) {
  const p = storedOf(ctx, q);
  if (!p || p.name === undefined) return null;
  const parts = (ctx.def0.parts || []).filter(Boolean);
  const seen = new Set([p]);
  for (let front = [p]; front.length;) {
    const next = [];
    for (const f of front) for (const c of parts) if (!seen.has(c) && c.parent !== undefined && c.parent !== null && String(c.parent) === String(f.name)) {
      seen.add(c); next.push(c);
      const k = rigKind(ctx, { p: c, src: null });
      if (k) return `moving it moves its child ${nm(c.name ?? '?')} too, and that part is rig-bound (${k.why.replace(/^it /, '')})`;
    }
    front = next;
  }
  return null;
}
/** Other parts hang on it (a bare parent link): it must stay a part of its own. */
const hasChildren = (ctx, q) => { const n = nameOf(ctx, q); return n !== undefined && n !== null && (ctx.def0.parts || []).some((p) => p && p.parent !== undefined && p.parent !== null && String(p.parent) === String(n)); };
/** See-through: glass, opacity < 1, transmission, double-sided cards. */
export const seeThrough = (q) => !!(q.seeThrough || q.p?.transmission || (q.p?.material && typeof q.p.material === 'object' && (q.p.material.transmission || (q.p.material.opacity ?? 1) < 1)));

/**
 * Join B into A with a boolean union: null when not allowed (an assembly part, a see-through part:
 * the union strips the inner walls so you would see into the opaque one; B a rig node, socket, clip
 * or pose target: it must stay a separate part; A animated (a parent link, a clip or pose): B would
 * start moving with it), else {f, why, rig?}. The text says what it does to the model.
 */
export function unionFix(ctx, A, B) {
  if (B.target === null || B.target === undefined || A.target === null || A.target === undefined) return { f: null, why: 'one of them is generated by an assembly' };
  if (seeThrough(A) || seeThrough(B)) return { f: null, why: `${nm(seeThrough(A) ? A.label : B.label)} is see-through (a union strips the walls between them)` };
  // the rig rule: neither side of a union may be rig-bound
  const rb = rigKind(ctx, B);
  if (rb) return { f: null, rig: true, why: `${nm(B.label)} must stay a separate part: ${rb.why}` };
  const ra = rigKind(ctx, A);
  if (ra) return { f: null, rig: true, why: `${nm(A.label)} is rig-bound (${ra.why.replace(/^it /, '')}): nothing is joined into it` };
  const pj = pairJoint(ctx, A, B);
  if (pj) return { f: null, rig: true, why: `${pj}: they stay separate parts` };
  if (hasChildren(ctx, B)) return { f: null, why: `other parts hang on ${nm(B.label)}: it stays a part of its own` };
  return { f: setFix(ctx, B.target, { boolean: 'union', target: A.target }), why: null };
}
/**
 * A union candidate: an arrayed / mirrored B merges all its copies; the text says how many, and how
 * many of them overlap A (n = copies in the overlap).
 */
export function unionCand(ctx, f, pre, post, alias, B, n) {
  const c = cand(f, pre, post, alias);
  const all = copiesOf(ctx, B.target);
  if (c && all > 1) { c.allCopies = true; c.post = `${c.post} (all ${all} copies of ${nm(B.label)} are merged; ${Math.min(n, all)} of them overlap)`; }
  return c;
}

const BOXY = new Set(['box', 'wall', 'floor', 'slab', 'ledge']);
const ROUND = new Set(['cylinder', 'cone', 'prism', 'revolve']);
/** Largest profile turn a chamfer may leave (the sharp_edges rule allows 60 deg; revolve smooths <= 60). */
export const CHAMFER_TURN = 58;

/** Bevel width to suggest for a part: the class bevel, at least 6% of its smallest side, at most 14% (still a narrow strip). */
export function bevelFor(ctx, q) {
  const b = q.bounds, dim = b ? Math.min(...[0, 1, 2].map((k) => b.max[k] - b.min[k]).filter((v) => v > 1e-6)) : 1;
  const cap = 0.14 * dim, w = Math.min(Math.max(ctx.spec.bevel_width, 0.06 * dim), cap);
  // (0.25 px and 0.001 px at 32 px per metre, scaled with the geometry units: the same metres in every style)
  const px = ctx.spec.px ?? 1, step = 0.25 * px, fine = 0.001 * px;
  // the step never overrides the cap: a part thinner than ~2 steps gets a finer bevel (rounded down)
  if (cap >= step) return Math.max(step, Math.min(Math.floor(cap / step) * step, Math.round(w / step) * step));
  return Math.max(fine, Number((Math.floor(w / fine + 1e-9) * fine).toFixed(5)));
}

/**
 * Chamfer the corners of a revolve profile [[r, y], ..]: every corner off the axis that turns more than
 * CHAMFER_TURN degrees becomes an arc of chords cut c along both edges (one chord up to 2 x
 * CHAMFER_TURN, more for sharper corners), so no turn is left above CHAMFER_TURN and every chord is a
 * narrow strip (at most maxChord long).
 */
export function chamferProfile(P, c0, maxChord) {
  const out = [P[0]];
  for (let i = 1; i < P.length - 1; i++) {
    const a = P[i - 1], b = P[i], c = P[i + 1];
    const ui = [b[0] - a[0], b[1] - a[1]], uo = [c[0] - b[0], c[1] - b[1]];
    const li = Math.hypot(...ui), lo = Math.hypot(...uo);
    if (li < 1e-9 || lo < 1e-9) { out.push(b); continue; }
    ui[0] /= li; ui[1] /= li; uo[0] /= lo; uo[1] /= lo;
    const th = Math.acos(Math.max(-1, Math.min(1, ui[0] * uo[0] + ui[1] * uo[1]))) * 180 / Math.PI;
    if (th <= CHAMFER_TURN || b[0] < 1e-6) { out.push(b); continue; }
    const n = th <= 2 * CHAMFER_TURN ? 1 : Math.ceil(th / CHAMFER_TURN);
    const half = (th * Math.PI) / 360;
    // chord length of the arc through the two tangent points: 2 rho sin(th / 2n), rho = c / tan(th / 2)
    let cut = Math.min(c0, 0.45 * li, 0.45 * lo);
    const chord = (x) => 2 * (x / Math.tan(half)) * Math.sin((th * Math.PI) / 180 / (2 * n));
    if (chord(cut) > maxChord) cut *= maxChord / chord(cut);
    const p1 = [b[0] - ui[0] * cut, b[1] - ui[1] * cut], p3 = [b[0] + uo[0] * cut, b[1] + uo[1] * cut];
    if (n === 1) { out.push(p1, p3); continue; }
    const rho = cut / Math.tan(half), side = ui[0] * uo[1] - ui[1] * uo[0] > 0 ? 1 : -1;
    const ctr = [p1[0] - side * ui[1] * rho, p1[1] + side * ui[0] * rho];
    const a0 = Math.atan2(p1[1] - ctr[1], p1[0] - ctr[0]), sweep = side * (th * Math.PI) / 180;
    for (let k = 0; k <= n; k++) { const t = a0 + (sweep * k) / n; out.push(k === 0 ? p1 : k === n ? p3 : [ctr[0] + rho * Math.cos(t), ctr[1] + rho * Math.sin(t)]); }
  }
  out.push(P[P.length - 1]);
  return out;
}

/**
 * How to soften the sharp edges of a part, today. Box-like parts take bevel; cylinders, cones and
 * revolves become a revolve with a chamfered profile (smooth shading, every turn <= CHAMFER_TURN);
 * other types have no bevel option yet (bevel on every part type is planned): advice.
 */
export function bevelFix(ctx, q) {
  const p = q.p, t = q.type, w = bevelFor(ctx, q);
  if (q.assembly) return advice(`${nm(q.label)} is generated by ${q.assembly.type} assembly ${js(q.assembly.part)}: assemblies take no bevel option yet; accept it or replace the assembly part with your own bevelled boxes`);
  if (t === 'model') return advice(`critique the placed model ${js(p.model)} on its own (art_asset critique with that name) and bevel its parts there`);
  if (BOXY.has(t) || t === 'inset') {
    if (p.broken || p.holes) return advice(`ruined ${t} (broken / holes) takes no bevel: keep the broken edges, or bevel an intact copy`);
    // already bevelled: what stays sharp comes from booleans (hole rims, joined parts), which bevel does not reach
    if (Number(p.bevel) > 0 && q.merged.length) return advice(`${nm(q.label)} is bevelled already; its sharp edges are the rims its booleans leave (${q.merged.map((i) => nm(ctx.parts[i]?.label ?? i)).join(', ')}): chamfer the cutter (a revolve with a chamfered profile for round holes) or accept them`);
    if (p.taper !== undefined || p.insets || t === 'inset') return advice(`bevel cannot be combined with ${p.taper !== undefined ? 'taper' : 'insets'} on one box today: move the ${p.taper !== undefined ? 'tapered nose' : 'panel'} to its own part, then bevel it ({bevel:${w}})`);
    return setFix(ctx, q.target, { bevel: w });
  }
  if (ROUND.has(t)) {
    if (t === 'prism' || p.flat || (t === 'revolve' && p.smooth === false)) return advice(`${t === 'prism' ? 'a prism' : 'a faceted part'} keeps its flat sides on purpose: a revolve with a chamfered profile would smooth them; accept the edges or chamfer the outline of a shape / extrude part`);
    let prof;
    if (t === 'revolve') {
      if (!Array.isArray(p.profile) || p.profile.length < 2) return advice('revolve without a profile: give it a profile with chamfered corners');
      prof = p.profile.map((v) => [Number(v[0]), Number(v[1])]);
    } else {
      const r = Number(p.r_bottom ?? p.r ?? 8), rt = t === 'cone' ? 0 : Number(p.r_top ?? p.r ?? 8), h = Number(p.h ?? 16);
      prof = rt > 0 ? [[0, 0], [r, 0], [rt, h], [0, h]] : [[0, 0], [r, 0], [0, h]];
    }
    const narrow = Math.max(4 * ctx.spec.bevel_width, 0.2 * (q.bounds ? Math.min(...[0, 1, 2].map((k) => q.bounds.max[k] - q.bounds.min[k]).filter((v) => v > 1e-6)) : 1));
    const ch = chamferProfile(prof, w, 0.8 * narrow).map((v) => v.map((x) => rnd(ctx, x)));
    const segs = Number(p.segments ?? (t === 'revolve' ? 16 : 12));
    const patch = t === 'revolve' ? { profile: ch } : { type: 'revolve', profile: ch, segments: segs };
    const f = setFix(ctx, q.target, patch);
    if (t !== 'revolve') f.text += ` (rims of ${t} take no bevel yet: a revolve with this chamfered profile has the same size${p.side || p.cap || p.top || p.bottom ? '; revolve takes one texture: move side / cap to texture' : ''})`;
    return f;
  }
  if (t === 'hull') return advice('hull: chamfer the section outlines (sections:[[t, {points, chamfer:0.05}]]); panel-line grooves stay sharp until bevel on every part type lands');
  if (t === 'shape' || t === 'loft' || t === 'wedge' || t === 'extrude') return advice(`${t} edges take no bevel yet: chamfer the outline corners (each corner -> two points ${lenU(ctx, w)} apart) for the side edges; the cap edges stay sharp until bevel on every part type lands`);
  return advice(`${t} takes no bevel option yet (bevel on every part type is planned): accept the edge or cover it with a trim strip / tube`);
}
