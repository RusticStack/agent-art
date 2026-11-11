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
const js = (v) => JSON.stringify(v);
/** A part label in prose: part 12 | "name". */
export const nm = (l) => (typeof l === 'number' ? `part ${l}` : JSON.stringify(l));
/** Rounding of the numbers a fix writes: 0.001 px, 0.00001 m. */
export const rnd = (ctx, v) => { const s = ctx.spec.unit === 'm' ? 1e5 : 1e3; return Math.round(v * s) / s || 0; };
export const vec = (ctx, v) => `[${v.map((x) => rnd(ctx, x)).join(',')}]`;

export const advice = (text) => ({ kind: 'advice', text });
/** Issue fields of a fix (pre / post: prose around the text; a command's call stays the first one). */
export const fields = (f, pre = '', post = '') => ({ fix: `${pre}${f.text}${post}`, fix_kind: f.kind, ...(f.apply ? { apply: f.apply } : {}) });
/** A candidate command for verification: f = the command, pre / post = prose, alias = {label: label} parts it merges. */
export const cand = (f, pre = '', post = '', alias = null) => (f && f.kind === 'command' ? { f, pre, post, ...(alias ? { alias } : {}) } : null);

const val = (v) => (Array.isArray(v) && v.every((x) => typeof x === 'number') ? `[${v.join(',')}]` : js(v));
/** `art_model update {name, set:{<part>:{..}, ..}}` as a command. set: {target: patch (null deletes the part)}. */
export function setCmd(ctx, set) {
  const body = Object.entries(set).map(([t, patch]) => `${js(String(t))}:${patch === null ? 'null' : `{${Object.entries(patch).map(([k, v]) => `${k}:${val(v)}`).join(', ')}}`}`).join(', ');
  const args = { action: 'update', name: ctx.def0.name, set: Object.fromEntries(Object.entries(set).map(([t, p]) => [String(t), p])) };
  return { kind: 'command', text: `art_model update {name:${js(ctx.def0.name)}, set:{${body}}}`, apply: { tool: 'art_model', args } };
}
/** One part, one patch. */
export const setFix = (ctx, target, patch) => setCmd(ctx, { [target]: patch });

/** The remesh text (advice: it writes another model, which a critique of this one cannot verify). */
export const remeshText = (ctx) => `art_model remesh {name:${js(ctx.def0.name)}, method:"cleanup", out:${js(`${ctx.def0.name}_closed`)}} (welds, fixes winding, fills holes up to 16 edges; writes a new baked model: critique that one)`;

/**
 * Move copies of expanded parts by world vectors: moves = [{i, k, d}] (k = copy index). Each maps to
 * the stored edit that moves it (ctx.moveSet: at through mirror / array / assembly frames, or an
 * on_hull lift); boolean cutters merged into a moved part move with it. A command, or null when a
 * move maps onto no stored edit or two moves of one stored part disagree.
 */
export function moveFix(ctx, moves, { cutters = true } = {}) {
  const all = moves.map(({ i, k, d }) => ({ i, k, d }));
  if (cutters) for (const m of moves) for (const c of ctx.parts[m.i]?.merged || []) if (!all.some((x) => x.i === c)) all.push({ i: c, k: 0, d: m.d });
  const set = {};
  for (const { i, k, d } of all) {
    const ms = ctx.moveSet(i, k, d);
    if (!ms) return null;
    const prev = set[ms.target];
    if (prev && js(prev) !== js(ms.patch)) return null;
    set[ms.target] = ms.patch;
  }
  return setCmd(ctx, set);
}

/** Parts a union must not swallow: rig nodes (parent links), socket / clip / pose targets. */
export function rigBound(ctx, q) {
  const name = q.p?.name ?? (q.src !== null && q.src !== undefined ? ctx.def0.parts[q.src]?.name : undefined);
  if (q.p?.parent !== undefined && q.p?.parent !== null) return 'it has a parent (rig node)';
  if (name === undefined || name === null) return null;
  const d = ctx.def0;
  if ((d.parts || []).some((p) => p && p.parent === name)) return 'it is a parent of other parts (rig node)';
  const mentions = (o) => o && JSON.stringify(o).includes(js(name));
  if (mentions(d.sockets)) return 'a socket refers to it';
  if (mentions(d.clips)) return 'a clip animates it';
  if (mentions(d.poses)) return 'a pose moves it';
  return null;
}
/** See-through: glass, opacity < 1, transmission, double-sided cards. */
export const seeThrough = (q) => !!(q.seeThrough || q.p?.transmission || (q.p?.material && typeof q.p.material === 'object' && (q.p.material.transmission || (q.p.material.opacity ?? 1) < 1)));

/**
 * Join B into A with a boolean union: null when not allowed (an assembly part, a see-through part:
 * the union strips the inner walls so you would see into the opaque one; a rig node, socket, clip or
 * pose target: it must stay a separate part), else {f, why}. The text says what it does to the model.
 */
export function unionFix(ctx, A, B) {
  if (B.target === null || B.target === undefined || A.target === null || A.target === undefined) return { f: null, why: 'one of them is generated by an assembly' };
  if (seeThrough(A) || seeThrough(B)) return { f: null, why: `${nm(seeThrough(A) ? A.label : B.label)} is see-through (a union strips the walls between them)` };
  for (const q of [A, B]) { const w = rigBound(ctx, q); if (w) return { f: null, why: `${nm(q.label)} must stay a separate part: ${w}` }; }
  return { f: setFix(ctx, B.target, { boolean: 'union', target: A.target }), why: null };
}

const BOXY = new Set(['box', 'wall', 'floor', 'slab', 'ledge']);
const ROUND = new Set(['cylinder', 'cone', 'prism', 'revolve']);
/** Largest profile turn a chamfer may leave (the sharp_edges rule allows 60 deg; revolve smooths <= 60). */
export const CHAMFER_TURN = 58;

/** Bevel width to suggest for a part: the class bevel, at least 6% of its smallest side, at most 14% (still a narrow strip). */
export function bevelFor(ctx, q) {
  const b = q.bounds, dim = b ? Math.min(...[0, 1, 2].map((k) => b.max[k] - b.min[k]).filter((v) => v > 1e-6)) : 1;
  const w = Math.min(Math.max(ctx.spec.bevel_width, 0.06 * dim), 0.14 * dim);
  const step = ctx.spec.unit === 'px' ? 0.25 : 0.001;
  return Math.max(step, Math.round(w / step) * step);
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
  if (t === 'model') return advice(`critique the placed model: art_asset {action:"critique", name:${js(p.model)}} and bevel its parts there`);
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
  if (t === 'shape' || t === 'loft' || t === 'wedge' || t === 'extrude') return advice(`${t} edges take no bevel yet: chamfer the outline corners (each corner -> two points ${w} ${ctx.spec.unit} apart) for the side edges; the cap edges stay sharp until bevel on every part type lands`);
  return advice(`${t} takes no bevel option yet (bevel on every part type is planned): accept the edge or cover it with a trim strip / tube`);
}
