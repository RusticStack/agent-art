// FM2 form generators: closed solids from named points (box / prism / wedge / tub), close (cap open loops), designed
// faceting (facet: a coarse face split into a mix of large and small triangles, interior points nudged along the
// normal; ridges and the boundary stay exact), and sub-forms (defs + use with transform, mirror, params, repeat).
import { subst } from './stamps.js';
import { planarLoop } from './formsafe.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const newell = (Q) => { const n = [0, 0, 0]; for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); } return n; };
const cen = (Q) => mul(Q.reduce(add, [0, 0, 0]), 1 / Q.length);
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

function ptOf(v, P, where) {
  if (typeof v === 'string') { if (!P.has(v)) throw new Error(`${where}: no point "${v}"; add it to form.points`); return P.get(v); }
  if (Array.isArray(v) && v.length === 3 && v.every(fin)) return v;
  throw new Error(`${where} must be a point id or [x, y, z] metres`);
}
function loopIds(v, P, where, min = 3) {
  if (!Array.isArray(v) || v.length < min) throw new Error(`${where} must be a loop of ${min}+ point ids`);
  for (const id of v) if (typeof id !== 'string' || !P.has(id)) throw new Error(`${where} uses ${JSON.stringify(id)}: no such point; add it to form.points (metres)`);
  return v.slice();
}
/** A loop pulled in by w in its own plane (bisector offset, like the inset op). */
function insetLoop(Q, n, w) {
  const N = Q.length;
  return Q.map((b, k) => {
    const a = Q[(k + N - 1) % N], c = Q[(k + 1) % N];
    const in1 = unit(cross(n, unit(sub(b, a)))), in2 = unit(cross(n, unit(sub(c, b))));
    const bis = unit(add(in1, in2)), s = Math.max(0.2, dot(bis, in1));
    return add(b, mul(bis, w / s));
  });
}

/** Y3: extrusion directions by name. */
export const DIR_NAMES = { up: [0, 1, 0], down: [0, -1, 0], '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };
const dirWord = (n) => (n[1] > 0.9 ? ' (up)' : n[1] < -0.9 ? ' (down)' : Math.abs(n[1]) < 0.15 ? ' (sideways)' : n[1] > 0 ? ' (up, tilted)' : ' (down, tilted)');

/**
 * box:{at:[x,y,z]|"<pt>", size:[w,h,d]} | [..]; prism:{loop:[ids], depth, dir?:[x,y,z]|"up"|"down"|"+x".."-z", both?, scale?:1, shift?:[x,y,z]} (wedge = prism
 * with scale < 1 or a shift; scale 0 = a pyramid); wedge:{loop, depth, scale?:0.4}; tub:{rim:[ids], floor?:[ids] | depth, wall:m,
 * lip?:true}. Each adds closed faces with ids <mass>.<kind><i>_<part>.
 */
export function genSolids(M, P, mid, where, addPoly) {
  const notes = [];
  notes.extruded = [];
  const many = (v) => (v === undefined || v === null ? [] : Array.isArray(v) && (v.length === 0 || typeof v[0] === 'object') ? v : [v]);
  const newPt = (id, p) => { let q = id, k = 0; while (P.has(q)) q = `${id}_${++k}`; P.set(q, p); return q; };
  many(M.box).forEach((B, i) => {
    const w = `${where} box[${i}]`;
    if (!B || !Array.isArray(B.size) || B.size.length !== 3 || !B.size.every((x) => fin(x) && x > 0)) throw new Error(`${w} needs size:[w, h, d] metres (> 0) and at:[x,y,z] | "<point id>" (the centre)`);
    const c = ptOf(B.at ?? [0, 0, 0], P, `${w}.at`), [hx, hy, hz] = B.size.map((x) => x / 2);
    const id = (s) => newPt(`${mid}_box${i}_${s}`, [c[0] + (s[0] === 'r' ? hx : -hx), c[1] + (s[1] === 't' ? hy : -hy), c[2] + (s[2] === 'f' ? hz : -hz)]);
    const v = Object.fromEntries(['lbk', 'rbk', 'rtk', 'ltk', 'lbf', 'rbf', 'rtf', 'ltf'].map((s) => [s, id(s)]));
    const F = { front: ['lbf', 'rbf', 'rtf', 'ltf'], back: ['rbk', 'lbk', 'ltk', 'rtk'], left: ['lbk', 'lbf', 'ltf', 'ltk'], right: ['rbf', 'rbk', 'rtk', 'rtf'], top: ['ltf', 'rtf', 'rtk', 'ltk'], bottom: ['lbk', 'rbk', 'rbf', 'lbf'] };
    for (const [nm, f] of Object.entries(F)) addPoly(f.map((s) => v[s]), { id: `${mid}.box${i}_${nm}`, material: B.material, shade: B.shade }, `box[${i}]`);
  });
  const prisms = [...many(M.prism).map((x) => ['prism', x]), ...many(M.wedge).map((x) => ['wedge', x])];
  prisms.forEach(([kind, B], i) => {
    const w = `${where} ${kind}[${i}]`;
    let L = loopIds(B && B.loop, P, `${w}.loop`), Q = L.map((id) => P.get(id));
    const d = Number(B.depth);
    if (!fin(d) || d === 0) throw new Error(`${w} needs depth (metres along the loop's normal; negative = the other way) and loop:[point ids]`);
    // Y3: dir by name ("up", "down", "+x" .. "-z") or as a vector; both:true = half the depth to each side of the loop
    const named = typeof B.dir === 'string' ? DIR_NAMES[B.dir.toLowerCase()] : undefined;
    if (typeof B.dir === 'string' && !named) throw new Error(`${w}.dir must be [x,y,z] or one of ${Object.keys(DIR_NAMES).join(', ')} (got "${B.dir}")`);
    const n = named ? named.slice() : B.dir ? unit(B.dir) : unit(newell(Q));
    if (len(n) < 0.5) throw new Error(`${w}: the loop has no area (its points are in a line); give dir:[x,y,z]`);
    // X8: a loop with points at different depths would build a base and cap that pass through each other: it is built
    // on the loop's best plane instead (new base points; the loop's own points stay where they are)
    const pl = planarLoop(Q, n, d);
    if (pl.moved) {
      Q = pl.Q; L = Q.map((q, k) => newPt(`${L[k]}_${kind}${i}b`, q));
      notes.push(`${kind}[${i}]: the loop is not flat (its points are ${pl.spread} m apart along its normal, depth ${d} m): built on its best plane, points moved up to ${pl.moved} m. Give the loop one depth (or a depth larger than ${pl.spread} m) to keep the points`);
    }
    if (B.both === true) { Q = Q.map((q) => add(q, mul(n, -d / 2))); L = Q.map((q, k) => newPt(`${L[k]}_${kind}${i}h`, q)); }
    // Y3: which way the depth went, in the reply (a depth with no dir follows the loop's winding, which nobody can see)
    notes.extruded.push(`${kind}${i}: ${Math.abs(d)} m ${B.both === true ? 'half to each side along' : 'along'} [${mul(n, Math.sign(d)).map((v) => Math.round(v * 100) / 100 + 0).join(', ')}]${dirWord(mul(n, Math.sign(d)))}`);
    const s = Number(B.scale ?? (kind === 'wedge' ? 0.4 : 1)), sh = B.shift ?? [0, 0, 0], c = cen(Q);
    if (!(s >= 0)) throw new Error(`${w}.scale must be >= 0 (1 = straight prism, 0 = pyramid)`);
    const far = s === 0 ? [newPt(`${mid}_${kind}${i}_apex`, add(add(c, mul(n, d)), sh))] : Q.map((q, k) => newPt(`${L[k]}_${kind}${i}`, add(add(add(c, mul(sub(q, c), s)), mul(n, d)), sh)));
    const o = { material: B.material, shade: B.shade };
    addPoly(L.slice().reverse(), { ...o, id: `${mid}.${kind}${i}_base` }, `${kind}[${i}]`);
    if (far.length === 1) L.forEach((a, k) => addPoly([a, L[(k + 1) % L.length], far[0]], { ...o, id: `${mid}.${kind}${i}_s${k}` }, `${kind}[${i}]`));
    else {
      addPoly(far.slice(), { ...o, id: `${mid}.${kind}${i}_cap` }, `${kind}[${i}]`);
      L.forEach((a, k) => addPoly([a, L[(k + 1) % L.length], far[(k + 1) % L.length], far[k]], { ...o, id: `${mid}.${kind}${i}_s${k}` }, `${kind}[${i}]`));
    }
  });
  many(M.tub).forEach((T, i) => {
    const w = `${where} tub[${i}]`;
    const R = loopIds(T && T.rim, P, `${w}.rim`), RQ = R.map((id) => P.get(id));
    const wall = Number(T.wall ?? 0.03);
    if (!(wall > 0)) throw new Error(`${w}.wall must be > 0 metres (the wall thickness)`);
    let FQ;
    if (T.floor) { const F = loopIds(T.floor, P, `${w}.floor`); if (F.length !== R.length) throw new Error(`${w}: floor needs as many points as rim (${F.length} / ${R.length})`); FQ = F.map((id) => P.get(id)); }
    else { const d = Number(T.depth); if (!(d > 0)) throw new Error(`${w} needs floor:[point ids] (same count as rim) or depth:m (straight down)`); FQ = RQ.map((q) => [q[0], q[1] - d, q[2]]); }
    const up = unit(sub(cen(RQ), cen(FQ)));
    const ri = insetLoop(RQ, unit(newell(RQ)), wall); // the loop's own winding: inward
    const fi = insetLoop(FQ, unit(newell(FQ)), wall).map((q) => add(q, mul(up, wall)));
    const mk = (pre, Q) => Q.map((q, k) => newPt(`${mid}_tub${i}_${pre}${k}`, q));
    const ro = R, fo = T.floor ? T.floor.slice() : mk('f', FQ), rin = mk('ri', ri), fin2 = mk('fi', fi), n = R.length;
    const o = { material: T.material, shade: T.shade }, io = { material: T.inner_material ?? T.material, shade: T.shade };
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      addPoly([fo[k], fo[k1], ro[k1], ro[k]], { ...o, id: `${mid}.tub${i}_out${k}` }, `tub[${i}]`);
      addPoly([rin[k], rin[k1], fin2[k1], fin2[k]], { ...io, id: `${mid}.tub${i}_in${k}` }, `tub[${i}]`);
      addPoly([ro[k], ro[k1], rin[k1], rin[k]], { ...o, id: `${mid}.tub${i}_lip${k}` }, `tub[${i}]`);
    }
    addPoly(fo.slice().reverse(), { ...o, id: `${mid}.tub${i}_bottom` }, `tub[${i}]`);
    addPoly(fin2.slice(), { ...io, id: `${mid}.tub${i}_floor` }, `tub[${i}]`);
  });
  return notes;   // X8: what was changed to keep the solids from crossing themselves
}

/** close:true: every open boundary loop of the mass gets a cap (planar loops one face, others a fan from the centre). */
export function closeMass(m, P, edgeMap) {
  const E = edgeMap(m.polys), next = new Map();
  for (const L of E.values()) if (L.length === 1) next.set(L[0].b, L[0].a); // the cap runs against the open face's edge
  let caps = 0;
  const seen = new Set();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop = [];
    let v = s, guard = 0;
    while (!seen.has(v) && next.has(v) && guard++ < 10000) { seen.add(v); loop.push(v); v = next.get(v); }
    if (loop.length < 3 || v !== s) continue;
    const Q = loop.map((id) => P.get(id)), n = unit(newell(Q)), c = cen(Q);
    const dev = Math.max(...Q.map((q) => Math.abs(dot(sub(q, c), n))));
    const span = Math.max(...Q.map((q) => len(sub(q, c))));
    if (dev <= Math.max(1e-4, span * 0.01)) m.polys.push({ ids: loop, id: `${m.id}.cap${caps}`, mat: m.material, group: m.group });
    else {
      let cid = `${m.id}_cap${caps}_c`; while (P.has(cid)) cid += '_';
      P.set(cid, c);
      loop.forEach((a, k) => m.polys.push({ ids: [a, loop[(k + 1) % loop.length], cid], id: `${m.id}.cap${caps}_${k}`, mat: m.material, group: m.group }));
    }
    caps++;
  }
  return caps;
}

// ---------- facet: designed faceting ----------
/** Distance from p to the segment a-b. */
function segD(p, a, b) { const e = sub(b, a), l = dot(e, e), t = l > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), e) / l)) : 0; return len(sub(p, add(a, mul(e, t)))); }
/**
 * X5: the designed hierarchy of a facet spec. guides:[[ids], ..] = chains that become facet edges (a chord between two
 * corners of one face splits it; a point lying on an edge is inserted there first); they join the ridges, so faceting
 * keeps them exact. size:[min, max] with fine_near:{ridges?:true|[ids], points?:[ids], box?:[[x,y,z],[x,y,z]], radius?:m}
 * = small facets near those features, large far away; large:0..1 = the share of mid-size faces kept whole; along:[x,y,z]
 * (stretch?:3) = long facets along that direction. -> {local?(p) -> size, squash?(v), large, max, guides}.
 */
function designOf(o, m, P, where, ek, ridge) {
  const D = { large: Math.max(0, Math.min(0.95, Number(o.large ?? 0))) };
  if (o.large !== undefined && !(Number(o.large) >= 0 && Number(o.large) <= 1)) throw new Error(`${where} facet.large must be 0..1 (the share of mid-size faces kept whole; 0.5 = half)`);
  if (Array.isArray(o.guides) && o.guides.length) {
    D.guides = 0;
    const onEdge = (x) => {
      const X = P.get(x);
      for (const p of m.polys) for (let k = 0; k < p.ids.length; k++) {
        const u = p.ids[k], v = p.ids[(k + 1) % p.ids.length];
        if (u === x || v === x) return true;
        const U = P.get(u), V = P.get(v);
        if (segD(X, U, V) < 1e-6 * (1 + len(sub(V, U)))) {
          for (const q of m.polys) for (let j = 0; j < q.ids.length; j++) { const a = q.ids[j], b = q.ids[(j + 1) % q.ids.length]; if ((a === u && b === v) || (a === v && b === u)) { q.ids.splice(j + 1, 0, x); break; } }
          return true;
        }
      }
      return false;
    };
    o.guides.forEach((G, gi) => {
      if (!Array.isArray(G) || G.length < 2) throw new Error(`${where} facet.guides[${gi}] must be a chain of 2+ point ids`);
      for (const id of G) if (typeof id !== 'string' || !P.has(id)) throw new Error(`${where} facet.guides[${gi}]: no point ${JSON.stringify(id)}; add it to form.points (on a face's corner or edge)`);
      for (let s = 0; s + 1 < G.length; s++) {
        const a = G[s], b = G[s + 1];
        for (const x of [a, b]) if (!m.polys.some((p) => p.ids.includes(x)) && !onEdge(x)) throw new Error(`${where} facet.guides[${gi}]: point "${x}" is not on a face of "${m.id}" (put guide points on a face's corners or edges)`);
        ridge.add(ek(a, b));
        if (m.polys.some((p) => p.ids.some((u, k) => ek(u, p.ids[(k + 1) % p.ids.length]) === ek(a, b)))) continue;
        const i = m.polys.findIndex((p) => p.ids.includes(a) && p.ids.includes(b));
        if (i < 0) throw new Error(`${where} facet.guides[${gi}]: "${a}" and "${b}" are not on one face (a guide runs across one face at a time: add the corner between them)`);
        const p = m.polys[i], ia = p.ids.indexOf(a), ib = p.ids.indexOf(b), n = p.ids.length;
        const ring = (x, y) => { const r = [p.ids[x]]; for (let k = (x + 1) % n; k !== y; k = (k + 1) % n) r.push(p.ids[k]); r.push(p.ids[y]); return r; };
        const of = p.of ?? p.id, ofIds = p.ofIds ?? p.ids;
        m.polys.splice(i, 1, { ...p, ids: ring(ia, ib), id: `${p.id}~g${D.guides}`, of, ofIds }, { ...p, ids: ring(ib, ia), id: `${p.id}~g${D.guides + 1}`, of, ofIds });
        D.guides += 2;
      }
      m.ridges.push({ ids: G.slice(), crease: 'hard', id: `${m.id}.guide${gi}` });
    });
  }
  if (Array.isArray(o.size)) {
    const [lo, hi] = o.size.map(Number);
    if (!(lo > 0 && hi >= lo)) throw new Error(`${where} facet.size must be metres or [min, max] (small near fine_near, large far away), got ${JSON.stringify(o.size)}`);
    D.max = hi;
    const F = o.fine_near || {}, segs = [], pts = [];
    const rid = F.ridges === true ? m.ridges : Array.isArray(F.ridges) ? m.ridges.filter((r) => F.ridges.includes(r.id) || F.ridges.includes(`${r.id}`.replace(/^.*\./, ''))) : [];
    if (Array.isArray(F.ridges) && F.ridges.length && !rid.length) throw new Error(`${where} facet.fine_near.ridges: none of ${JSON.stringify(F.ridges)} is a ridge of "${m.id}" (ridges: ${m.ridges.map((r) => r.id).slice(0, 8).join(', ')})`);
    for (const r of rid) for (let k = 0; k + 1 < r.ids.length; k++) segs.push([P.get(r.ids[k]), P.get(r.ids[k + 1])]);
    for (const id of F.points || []) { if (!P.has(id)) throw new Error(`${where} facet.fine_near.points: no point "${id}"`); pts.push(P.get(id)); }
    const box = Array.isArray(F.box) && F.box.length === 2 ? F.box : null;
    const R = Number(F.radius ?? hi * 2);
    if (!(R > 0)) throw new Error(`${where} facet.fine_near.radius must be > 0 metres`);
    if (!segs.length && !pts.length && !box) D.local = () => hi;
    else D.local = (p) => {
      let d = Infinity;
      for (const [a, b] of segs) d = Math.min(d, segD(p, a, b));
      for (const q of pts) d = Math.min(d, len(sub(p, q)));
      if (box) d = Math.min(d, Math.hypot(...[0, 1, 2].map((k) => Math.max(0, Math.min(box[0][k], box[1][k]) - p[k], p[k] - Math.max(box[0][k], box[1][k])))));
      const t = Math.max(0, Math.min(1, d / R));
      return lo + (hi - lo) * t * t * (3 - 2 * t);
    };
  } else if (o.fine_near !== undefined) throw new Error(`${where} facet.fine_near needs size:[min, max] metres (min near the features, max far away)`);
  if (o.along !== undefined) {
    const a = Array.isArray(o.along) && o.along.length === 3 ? unit(o.along.map(Number)) : null;
    if (!a || len(a) < 0.5) throw new Error(`${where} facet.along must be a direction [x, y, z] (facets run long that way)`);
    const st = Math.max(1, Math.min(10, Number(o.stretch ?? 3)));
    D.squash = (v) => sub(v, mul(a, dot(v, a) * (1 - 1 / st)));
  }
  return D;
}
function rng(seed) { let s = (Math.imul(seed | 0, 2654435761) >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
/**
 * facet:{size?:m, vary?:0.5, seed?:1, bump?:m, faces?:[ids], levels?:3} on a mass: faces larger than size are split, level by
 * level, into a mix of large and small triangles (each face fans round one jittered inside point, nudged along its normal by
 * up to bump metres so neighbouring facets catch light differently). A split point is put on an edge only when two
 * selected faces share it and it is not a ridge, so ridges and the outline stay exact and no crack opens. Deterministic.
 */
export function facetMass(m, P, spec, where, check = null) {
  const o = spec === true ? {} : spec;
  if (!o || typeof o !== 'object') throw new Error(`${where} facet must be true or {size?:m, vary?:0..1, seed?, bump?:m, faces?:[ids], levels?:3}`);
  const vary = Math.max(0, Math.min(1, Number(o.vary ?? 0.5))), bump = Number(o.bump ?? 0), rnd = rng(Number(o.seed ?? 1) * 7919 + 13);
  if (!Number.isFinite(bump) || bump < 0) throw new Error(`${where} facet.bump must be >= 0 metres`);
  const levels = Math.max(1, Math.min(Array.isArray(o.size) ? 8 : 4, Math.round(Number(o.levels ?? (Array.isArray(o.size) ? 8 : 3)))));   // X5: a size range splits until its sizes are met (up to 8 levels)
  const ek = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const ridge = new Set();
  for (const r of m.ridges) for (let k = 0; k + 1 < r.ids.length; k++) ridge.add(ek(r.ids[k], r.ids[k + 1]));
  const area = (Q) => len(newell(Q)) / 2;
  const base = new Set(o.faces ? o.faces.flatMap((f) => [f, `${f}_m`]) : m.polys.map((p) => p.id));
  let sel = new Set(m.polys.filter((p) => base.has(p.id)).map((p) => p.id));
  if (!sel.size) throw new Error(`${where} facet.faces: none of ${JSON.stringify(o.faces)} is a face of "${m.id}"`);
  const D = designOf(o, m, P, where, ek, ridge);   // X5: designed hierarchy (guides, size range near features, large share, along)
  if (D.guides) sel = new Set(m.polys.filter((p) => sel.has(p.of ?? p.id) || sel.has(p.id)).map((p) => p.id));
  const size = Array.isArray(o.size) ? D.max : Number(o.size ?? 0) > 0 ? Number(o.size) : Math.sqrt([...sel].reduce((s, id) => s + area(m.polys.find((p) => p.id === id).ids.map((q) => P.get(q))), 0) / sel.size) / 2;
  const sAt = (p) => (D.local ? D.local(p) : size), mArea = (Q) => (D.squash ? area(Q.map(D.squash)) : area(Q)), mLen = (v) => (D.squash ? len(D.squash(v)) : len(v));
  // X8: a size range reads the size at the face's point nearest the features (its corners, edge middles and centre), not
  // only at its centre: with a small fine_near.radius a big face touching a ridge has its centre outside the radius
  const sFace = (Q) => {
    if (!D.local) return size;
    let s = D.local(cen(Q));
    Q.forEach((q, i) => { s = Math.min(s, D.local(q), D.local(mul(add(q, Q[(i + 1) % Q.length]), 0.5))); });
    return s;
  };
  const before = m.polys.length, maxA = Math.max(0, ...m.polys.filter((p) => sel.has(p.id)).map((p) => mArea(p.ids.map((q) => P.get(q)))));
  let made = 0;
  const bumped = new Map();   // X5: centre id -> {q (bumped), flat (the same point on the face plane)}
  for (let lv = 0; lv < levels; lv++) {
    const use = new Map(), cnt = new Map();
    for (const p of m.polys) p.ids.forEach((a, k) => { const key = ek(a, p.ids[(k + 1) % p.ids.length]); cnt.set(key, (cnt.get(key) ?? 0) + 1); if (sel.has(p.id)) use.set(key, (use.get(key) ?? 0) + 1); });
    // which faces split this level: big ones always, mid ones by chance (the mix of large and small)
    const goes = new Set();
    for (const p of m.polys) if (sel.has(p.id)) { const Q = p.ids.map((q) => P.get(q)), A = mArea(Q), s = sFace(Q); if (A > s * s * 4 || (A > s * s * 0.8 && rnd() < (0.35 + 0.5 * vary) * (1 - D.large))) goes.add(p.id); }
    if (!goes.size) break;
    const mids = new Map();
    const midOf = (a, b, both) => {
      const key = ek(a, b);
      if (mids.has(key)) return mids.get(key);
      let id = null;
      const A = P.get(a), B = P.get(b);
      if (both && use.get(key) === 2 && cnt.get(key) === 2 && !ridge.has(key) && mLen(sub(B, A)) > sAt(mul(add(A, B), 0.5)) * 1.1) {
        const t = 0.5 + (rnd() - 0.5) * 0.5 * vary, lo = a < b ? a : b, hi = a < b ? b : a;
        id = `${lo}~${hi}`; while (P.has(id)) id += '~';
        P.set(id, add(P.get(lo), mul(sub(P.get(hi), P.get(lo)), t)));
      }
      mids.set(key, id);
      return id;
    };
    // an edge takes a split point only when both faces on it split this level
    const goesEdge = new Map();
    for (const p of m.polys) if (goes.has(p.id)) p.ids.forEach((a, k) => { const key = ek(a, p.ids[(k + 1) % p.ids.length]); goesEdge.set(key, (goesEdge.get(key) ?? 0) + 1); });
    const out = [], next = new Set();
    for (const p of m.polys) {
      if (!goes.has(p.id)) { out.push(p); if (sel.has(p.id)) next.add(p.id); continue; }
      const ring = [];
      p.ids.forEach((a, k) => { const b = p.ids[(k + 1) % p.ids.length]; ring.push(a); const md = midOf(a, b, goesEdge.get(ek(a, b)) === 2); if (md) ring.push(md); });
      const Q = p.ids.map((id) => P.get(id)), n = unit(newell(Q)), c = cen(Q);
      const r = P.get(ring[Math.floor(rnd() * ring.length)]);
      const q = add(add(c, mul(sub(r, c), rnd() * 0.35 * vary)), mul(n, bump * (rnd() * 2 - 1)));
      let cid = `${p.id}~c`; while (P.has(cid)) cid += '~';
      P.set(cid, q);
      if (bump) bumped.set(cid, { q, flat: sub(q, mul(n, dot(sub(q, c), n))) });
      for (let k = 0; k < ring.length; k++) { const id = `${p.id.replace(/~\d+$/, '')}~${made++}`; out.push({ ...p, ids: [ring[k], ring[(k + 1) % ring.length], cid], id, of: p.of ?? p.id, ofIds: p.ofIds ?? p.ids }); next.add(id); }
    }
    m.polys = out; sel = next;
  }
  // X5: bump never makes faces cross: centres of crossing facets are eased back toward their face plane (halved, then flat)
  let eased = 0, left = 0;
  if (bumped.size && check) {
    const cidOf = new Map(m.polys.map((p) => [p.id, p.ids.filter((id) => bumped.has(id))]));
    const k = new Map();
    for (let it = 0; it < 7; it++) {
      const hits = check(m.polys);
      if (!hits.length) break;
      const cs = new Set(hits.flatMap((h) => [...(cidOf.get(h.a) ?? []), ...(cidOf.get(h.b) ?? [])]));
      if (!cs.size) { left = hits.length; break; }
      for (const cid of cs) { const b = bumped.get(cid), n2 = (k.get(cid) ?? 0) + 1; k.set(cid, n2); const t = it >= 5 ? 0 : 0.5 ** n2; P.set(cid, add(b.flat, mul(sub(b.q, b.flat), t))); }
      if (it === 6) left = check(m.polys).length;
    }
    eased = k.size;
  }
  // X5: every facet keeps its source face: addressable as "<face id>" (all its facets, as a group) and "<face id>.<n>"
  const per = new Map();
  for (const p of m.polys) if (p.of !== undefined) { const n = per.get(p.of) ?? 0; p.k = n; per.set(p.of, n + 1); }
  // X8: a facet spec that splits nothing says why and the size that would work
  let warning;
  if (m.polys.length === before) {
    const r3 = (x) => Math.round(x * 1000) / 1000, across = Math.sqrt(maxA), want = r3(across / 2.2);
    warning = `no face was split: the largest face is ${r3(maxA)} m2 (about ${r3(across)} m across) and a face splits when it is over about 2 x size across (size ${Array.isArray(o.size) ? `max ${D.max}` : r3(size)} m${D.large ? `, large ${D.large}` : ''}); give size ${Array.isArray(o.size) ? `[${r3(Math.min(want / 3, Number(o.size[0])))}, ${want}]` : want} or smaller`;
  }
  return { faces_before: before, faces_after: m.polys.length, ...(eased ? { bump_eased: eased } : {}), ...(left ? { crossings_not_from_bump: left } : {}), ...(warning ? { warning } : {}) };
}
// ---------- sub-forms: defs + use ----------
const D2R = Math.PI / 180;
function rotM(r) {
  const [x, y, z] = (r ?? [0, 0, 0]).map((v) => Number(v) * D2R), cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  // Z * Y * X (x first)
  return [[cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx], [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx], [-sy, cy * sx, cy * cx]];
}
const app = (R, p) => [R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2], R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2], R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2]];
const PT_KEYS = ['faces', 'ridges', 'loft', 'fan', 'strip', 'grid', 'detail', 'ops', 'box', 'prism', 'wedge', 'tub'];
/** Rename every point id inside a mass spec (faces, ridges, generators, ops, detail) with ren(id). */
function renameMass(M, ren, known) {
  const walk = (v, key) => {
    if (typeof v === 'string') return known.has(v) ? ren(v) : v;
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, ['id', 'material', 'frame_material', 'wall_material', 'side_material', 'rim_material', 'inner_material', 'shade', 'crease'].includes(k) ? x : walk(x, k)]));
    return v;
  };
  const out = { ...M };
  for (const k of PT_KEYS) if (M[k] !== undefined) out[k] = walk(M[k], k);
  return out;
}
/** X5: a use whose copy lands on another copy (same points) or far outside the model's own points is warned. */
function useChecks(form, points, placed, warn) {
  const bb = (ids) => { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const id of ids) { const p = points[id]; if (!Array.isArray(p)) continue; for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); } } return lo[0] <= hi[0] ? { lo, hi } : null; };
  const r3 = (v) => v.map((x) => Math.round(x * 1000) / 1000);
  const boxes = placed.map((c) => ({ ...c, b: bb(c.ids) })).filter((c) => c.b);
  const seen = new Map();
  for (const c of boxes) {
    const k = `${c.use}|${r3(c.b.lo)}|${r3(c.b.hi)}`;
    if (seen.has(k)) warn.push(`use "${c.id}" lands exactly on "${seen.get(k)}" (same def, same place ${JSON.stringify(r3(c.b.lo))}..${JSON.stringify(r3(c.b.hi))} m): give it its own at, or remove it`);
    else seen.set(k, c.id);
  }
  const own = bb(Object.keys(form.points || {}).filter((id) => Array.isArray(form.points[id])));
  if (!own) return;
  const pad = Math.max(0.25, 0.25 * Math.hypot(own.hi[0] - own.lo[0], own.hi[1] - own.lo[1], own.hi[2] - own.lo[2]));
  for (const c of boxes) {
    const out = [0, 1, 2].some((k) => c.b.hi[k] < own.lo[k] - pad || c.b.lo[k] > own.hi[k] + pad);
    if (out) warn.push(`use "${c.id}" sits outside the model (its points ${JSON.stringify(r3(c.b.lo))}..${JSON.stringify(r3(c.b.hi))} m; the form's points span ${JSON.stringify(r3(own.lo))}..${JSON.stringify(r3(own.hi))} m): check its at`);
  }
}
const BOX_F = { front: ['lbf', 'rbf', 'rtf', 'ltf'], back: ['rbk', 'lbk', 'ltk', 'rtk'], left: ['lbk', 'lbf', 'ltf', 'ltk'], right: ['rbf', 'rbk', 'rtk', 'rtf'], top: ['ltf', 'rtf', 'rtk', 'ltk'], bottom: ['lbk', 'rbk', 'rbf', 'lbf'] };
/**
 * X5: a def mass's generators placed by a use. xf(p) = a def-local point -> world, xv(v) = a def-local vector -> world
 * (rotated, scaled, mirrored), s = the scale. A box whose centre is a number or a def point becomes 8 world points and 6
 * faces with the box's usual ids (<mass>.box<i>_<side>), so it turns with rotate; prism / wedge dir and shift turn, depth,
 * wall and size scale. A box centred on a plain (non-def) point stays as it was. -> a new mass spec.
 */
function placeGenerators(M, dP, xf, xv, s, points, pre, massId) {
  if (!M || typeof M !== 'object') return M;
  const many = (v) => (v === undefined || v === null ? [] : Array.isArray(v) && (v.length === 0 || typeof v[0] === 'object') ? v : [v]);
  const out = { ...M };
  if (M.box !== undefined) {
    const keep = [], faces = [...(M.faces || [])];
    many(M.box).forEach((B, i) => {
      const local = B && Array.isArray(B.size) && B.size.length === 3 && B.size.every((x) => fin(x) && x > 0) && (B.at === undefined || (Array.isArray(B.at) && B.at.length === 3 && B.at.every(fin)) || (typeof B.at === 'string' && Array.isArray(dP[B.at])));
      if (!local) { keep.push(B); return; }
      const c = B.at === undefined ? [0, 0, 0] : typeof B.at === 'string' ? dP[B.at] : B.at, [hx, hy, hz] = B.size.map((x) => x / 2);
      const pid = (k) => `${pre}_box${i}_${k}`;
      for (const k of ['lbk', 'rbk', 'rtk', 'ltk', 'lbf', 'rbf', 'rtf', 'ltf']) points[pid(k)] = xf([c[0] + (k[0] === 'r' ? hx : -hx), c[1] + (k[1] === 't' ? hy : -hy), c[2] + (k[2] === 'f' ? hz : -hz)]);
      for (const [nm, f] of Object.entries(BOX_F)) faces.push({ pts: f.map(pid), id: `${String(massId).toLowerCase()}.box${i}_${nm}`, ...(B.material !== undefined ? { material: B.material } : {}), ...(B.shade !== undefined ? { shade: B.shade } : {}) });
    });
    if (keep.length) out.box = keep; else delete out.box;
    out.faces = faces;
  }
  for (const k of ['prism', 'wedge']) if (M[k] !== undefined) out[k] = many(M[k]).map((B) => (!B || typeof B !== 'object' ? B : { ...B, ...(fin(Number(B.depth)) ? { depth: Number(B.depth) * s } : {}), ...(Array.isArray(B.dir) && B.dir.length === 3 && B.dir.every(fin) ? { dir: xv(B.dir) } : {}), ...(Array.isArray(B.shift) && B.shift.length === 3 && B.shift.every(fin) ? { shift: xv(B.shift) } : {}) }));
  if (M.tub !== undefined) out.tub = many(M.tub).map((T) => (!T || typeof T !== 'object' ? T : { ...T, ...(fin(Number(T.wall)) ? { wall: Number(T.wall) * s } : {}), ...(fin(Number(T.depth)) ? { depth: Number(T.depth) * s } : {}) }));
  return out;
}
/**
 * Expand masses with use:"<def>" into plain masses + points. A use: {use, id (prefix), at?:[x,y,z]|"<pt>", rotate?:[deg x,y,z],
 * scale?:s, mirror?:"x" (flip x), params?:{..}, material?, repeat?:{n, step:[x,y,z]} | {n, to:[x,y,z]|"<pt>"} | {nx, ny, step, step2}}.
 * Def: form.defs:{"<name>":{points, masses, params?}} (numbers may be "$p" expressions). -> {points, masses} (new objects).
 */
export function expandUses(form) {
  const defs = form.defs || {};
  const masses = form.masses || [];
  if (!masses.some((M) => M && M.use !== undefined)) return form;
  const points = { ...(form.points || {}) }, out = [], placed = [], warn = [];
  const baseP = (v, where) => { if (typeof v === 'string') { const q = points[v]; if (!Array.isArray(q)) throw new Error(`${where}: no point "${v}" (a use's at / to names a plain point)`); return q; } return v; };
  masses.forEach((U, ui) => {
    if (!U || U.use === undefined) { out.push(U); return; }
    const where = `form masses[${ui}] (use "${U.use}")`;
    const D = defs[U.use];
    if (!D) throw new Error(`${where}: no def "${U.use}" in form.defs (${Object.keys(defs).join(', ') || 'none: add defs:{"<name>":{points, masses}}'})`);
    if (typeof U.id !== 'string' || !/^[A-Za-z0-9_]{1,40}$/.test(U.id)) throw new Error(`${where}: id must be a snake_case prefix (the copies are <id>_<mass>, points <id>.<point>)`);
    const params = { ...(D.params || {}), ...(U.params || {}) };
    const dP = subst(D.points || {}, params, `def "${U.use}" points`), dM = subst(D.masses || [], params, `def "${U.use}" masses`);
    const at = baseP(U.at ?? [0, 0, 0], `${where}.at`), R = rotM(U.rotate), s = Number(U.scale ?? 1), fx = U.mirror === 'x' ? -1 : 1;
    const rp = U.repeat || null;
    const offs = [];
    if (!rp) offs.push([0, 0, 0]);
    else if (rp.nx !== undefined || rp.ny !== undefined) { const a = rp.step ?? [0, 0, 0], b = rp.step2 ?? [0, 0, 0]; for (let j = 0; j < (rp.ny ?? 1); j++) for (let i = 0; i < (rp.nx ?? 1); i++) offs.push(add(mul(a, i), mul(b, j))); }
    else { const n = Math.max(1, Math.min(200, Math.round(Number(rp.n ?? 1)))); const st = rp.to !== undefined ? mul(sub(baseP(rp.to, `${where}.repeat.to`), at), 1 / Math.max(1, n - 1)) : rp.step ?? [0, 0, 0]; for (let i = 0; i < n; i++) offs.push(mul(st, i)); }
    const known = new Set(Object.keys(dP));
    offs.forEach((off, ci) => {
      const pre = offs.length > 1 ? `${U.id}_${ci}` : U.id;
      const ren = (id) => `${pre}.${id}`, before = new Set(Object.keys(points));
      for (const [id, p] of Object.entries(dP)) { const q = app(R, [p[0] * s * fx, p[1] * s, p[2] * s]); points[ren(id)] = [at[0] + off[0] + q[0], at[1] + off[1] + q[1], at[2] + off[2] + q[2]].map((v) => Math.round(v * 1e6) / 1e6); }
      const xf = (p) => { const q = app(R, [p[0] * s * fx, p[1] * s, p[2] * s]); return [at[0] + off[0] + q[0], at[1] + off[1] + q[1], at[2] + off[2] + q[2]].map((v) => Math.round(v * 1e6) / 1e6); };
      dM.forEach((M, mi) => {
        const id = dM.length === 1 ? pre : `${pre}_${M.id ?? `m${mi}`}`;
        // X5: numbers inside a def (box centre and size, prism dir / shift / depth, tub wall / depth) follow the use's
        // at / rotate / scale / mirror like the def points do (they used to stay at the origin)
        M = placeGenerators(M, dP, xf, (v) => { const q = app(R, [v[0] * s * fx, v[1] * s, v[2] * s]); return q.map((x) => Math.round(x * 1e6) / 1e6); }, s, points, `${pre}.${M.id ?? `m${mi}`}`, id);
        const m2 = { ...renameMass(M, ren, known), id, ...(U.material !== undefined ? { material: U.material } : {}), ...(U.hidden !== undefined ? { hidden: U.hidden } : {}) };
        if (U.mirror === 'x' || form.mirror === 'x') m2.mirror = M.mirror ?? (form.mirror === 'x' && U.mirror !== 'x' ? undefined : false);
        if (m2.mirror === undefined) delete m2.mirror;
        out.push(m2);
      });
      placed.push({ id: pre, use: U.use, ids: Object.keys(points).filter((k) => !before.has(k)) });
    });
  });
  useChecks(form, points, placed, warn);
  return { ...form, points, masses: out, ...(warn.length ? { use_warnings: warn } : {}) };
}
