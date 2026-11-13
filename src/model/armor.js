// Armour and worn layers on figures (O2): the hull-detail plate semantics (V3d skindetail: t, bevel, gap, steps,
// lift) applied to figure pieces, a pocket recess on a plate, segmented joint armour (overlapping lames that follow a
// bend: bands around the limb axis split between the parent and the child bone), and straps (a lame round the whole
// limb). All lengths metres in, internal units out (k per metre). Pure geometry: figure.js normalises and binds.
import { Mesh } from './mesh.js';
import { uvFace } from './faces.js';
import { skinCaster, skinPlate } from './skindetail.js';
import { insetLoop2 } from './layers.js';
import { loopPoints, VIEW_AXES } from './bpread.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a); return l > 1e-12 ? mul(a, 1 / l) : [0, 0, 0]; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const num = (x, d) => (fin(Number(x)) && x !== null && x !== '' ? Number(x) : d);

/** Worn plate fields that switch a worn path to the bevelled plate (else the O1 flat projection is kept). */
export const PLATE_KEYS = ['t', 'bevel', 'gap', 'steps', 'pocket', 'lift'];
export const isBevelPlate = (p) => PLATE_KEYS.some((k) => p[k] !== undefined);

/**
 * Z2 (C10): a ray caster that never misses inside an outline. It samples the body under the outline's box and returns,
 * for any point, the highest of (a sample's height toward the viewer minus slope x distance): on the body where the
 * body is flatter than the slope, a tent that leaves the body at that slope elsewhere. null when the body is nowhere
 * under (or near) the outline.
 */
export function standHit(hit, outline, step, slope, k) {
  const ax = hit.ax, sgn = hit.dir[ax.d];
  const us = outline.map((q) => q[0]), vs = outline.map((q) => q[1]);
  let u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs);
  const S = [];
  const scan = (h) => { for (let u = u0; u <= u1 + 1e-9; u += h) for (let v = v0; v <= v1 + 1e-9; v += h) { const r = hit([u, v]); if (r) S.push([u, v, -sgn * r.q[ax.d]]); } };
  const h0 = Math.max(step / 2, Math.max(u1 - u0, v1 - v0) / 48);
  scan(h0);
  if (!S.length) { const du = u1 - u0, dv = v1 - v0; u0 -= du; u1 += du; v0 -= dv; v1 += dv; scan(h0 * 2); }
  if (!S.length) return null;
  const m = slope * k, view = [0, 0, 0]; view[ax.d] = -sgn;
  let own = 0, asked = 0;
  const cache = new Map();
  const out = (uv) => {
    const key = `${uv[0].toFixed(6)},${uv[1].toFixed(6)}`;
    if (cache.has(key)) return cache.get(key);
    let E = -Infinity;
    for (const s of S) { const e = s[2] - m * Math.hypot(uv[0] - s[0], uv[1] - s[1]); if (e > E) E = e; }
    const r = hit(uv);
    asked++;
    let res;
    if (r && -sgn * r.q[ax.d] >= E - 1e-6 * k) { own++; res = r; }
    else { const q = [0, 0, 0]; q[ax.u] = uv[0] * k; q[ax.v] = uv[1] * k; q[ax.d] = -sgn * E; res = { q, n: view.slice() }; }
    cache.set(key, res);
    return res;
  };
  out.dir = hit.dir; out.ax = ax;
  Object.defineProperty(out, 'own', { get: () => own });
  Object.defineProperty(out, 'samples', { get: () => asked });
  return out;
}

/**
 * A worn plate laid on a host mesh along a view axis: t thick, lift above the skin, the top rim bevelled, the outline
 * shrunk by gap / 2 (a seam to the next plate), steps:[{inset, rise?, material?}] raised on top, pocket:{inset, depth,
 * material?} sunk into it. -> {mesh, missed: [why]}
 */
export function wornPlate(host, view, p, o) {
  const k = o.k, step = o.step ?? 0.02, gapMax = 2.5 * step * k;
  const ax = VIEW_AXES[view];
  const P0 = loopPoints(p.pts, p.id);
  const holes0 = (Array.isArray(p.holes) ? p.holes : []).map((h, i) => loopPoints(h, `${p.id} holes[${i}]`));
  const g = num(p.gap, 0);
  const outer = g ? insetLoop2(P0, g / 2) : P0, holes = g ? holes0.map((h) => insetLoop2(h, -g / 2)) : holes0;
  const t = num(p.t, 0.012), lift = num(p.lift, 0.003), bevel = num(p.bevel, Math.min(t * 0.4, 0.006));
  if (!(t > 0)) throw new Error(`plate ${p.id}: t (thickness, metres) must be > 0`);
  let dep = Array.isArray(p.depth) ? p.depth.map(Number) : fin(p.depth) ? [-p.depth / 2, p.depth / 2] : null;
  if (!dep) dep = [0, 1]; // the face toward + of the view axis (front view: the chest)
  const s0 = Math.abs(dep[1]) >= Math.abs(dep[0]) ? -1 : 1;
  const sides = p.mirror ? [[dep, s0], [[-dep[1], -dep[0]], -s0]] : [[dep, s0]];
  const cast = skinCaster(host, view, k);
  const tex = o.tex;
  const mesh = new Mesh(), missed = [], notes = [];
  for (const [d, sgn] of sides) {
    let hit = cast(d, sgn), stood = null;
    // Z2 (C10): a plate whose outline leaves the body (or drops over its edge) is still built: where the ray misses
    // or the skin falls away faster than the stand-off slope, the plate carries on from the body it does cover
    if (p.overhang !== false && skinPlate(outer, holes, hit, { step, gapMax, base: lift, t, bevel }, { top: tex(p.material), wall: tex(p.material), bevel: tex(p.material) }, k).miss) {
      const sh = standHit(hit, outer, step, fin(p.overhang) ? Math.max(0, p.overhang) : 0.35, k);
      if (sh) { hit = sh; stood = sh; }
    }
    const body =(L, H, base, th, bv, mat) => skinPlate(L, H, hit, { step, gapMax, base, t: th, bevel: bv }, { top: tex(mat), wall: tex(mat), bevel: tex(mat) }, k);
    const pk = p.pocket ? (p.pocket === true ? {} : p.pocket) : null;
    let r;
    if (pk) {
      const ins = num(pk.inset, 0.012), depth = Math.min(num(pk.depth, t * 0.6), t - 0.002);
      const inner = insetLoop2(outer, ins);
      r = body(outer, [...holes, inner], lift, t, bevel, p.material);
      if (!r.miss) { const fl = body(inner, [], lift, t - depth, 0, pk.material ?? 'strap'); if (!fl.miss) mesh.add(fl.mesh); }
    } else r = body(outer, holes, lift, t, bevel, p.material);
    if (r.miss) { missed.push(`${p.id}: ${r.miss} (check its ${'xyz'[ax.d]} depth and that it lies over ${p.on})`); continue; }
    mesh.add(r.mesh);
    if (stood) notes.push(`${p.id}: its outline leaves ${p.on}; built standing off the body (${stood.own} of ${stood.samples} points on it; overhang:<slope> sets how fast it drops, 0 = flat, false = left out)`);
    let L = outer, Hh = holes, h0 = lift + t;
    for (const st of Array.isArray(p.steps) ? p.steps : []) {
      const ins = num(st.inset, 0.01), rise = num(st.rise, t * 0.5);
      L = insetLoop2(L, ins); Hh = Hh.map((h) => insetLoop2(h, -ins));
      const s = body(L, Hh, h0, rise, Math.min(rise * 0.5, bevel), st.material ?? p.material);
      if (!s.miss) mesh.add(s.mesh);
      h0 += rise;
    }
  }
  return { mesh, missed: [...missed, ...notes], stood: notes.length };
}

/**
 * A band (part of a ring) round an axis: centre c, axis a, arc centred on direction f, radius R (inner), thickness t,
 * width w along the axis, outer rim chamfered by bv. Closed solid. Internal units.
 */
export function bandMesh(m, tex, c, a, f, R, t, w, bv, arcDeg, sides) {
  const full = arcDeg >= 359.9;
  const arc = (Math.min(arcDeg, 360) * Math.PI) / 180;
  const n = Math.max(full ? 6 : 2, Math.round((sides * Math.min(arcDeg, 360)) / 360));
  const fx = nrm(sub(f, mul(a, dot(f, a)))), fy = cross(a, fx);
  const b = Math.max(0, Math.min(bv, t * 0.9, w * 0.45));
  const prof = b > 0 ? [[R, -w / 2], [R, w / 2], [R + t - b, w / 2], [R + t, w / 2 - b], [R + t, -w / 2 + b], [R + t - b, -w / 2]] : [[R, -w / 2], [R, w / 2], [R + t, w / 2], [R + t, -w / 2]];
  const M = prof.length;
  const cols = [];
  for (let i = 0; i <= (full ? n - 1 : n); i++) {
    const th = full ? (2 * Math.PI * i) / n : -arc / 2 + (arc * i) / n;
    const rd = add(mul(fx, Math.cos(th)), mul(fy, Math.sin(th)));
    cols.push({ rd, P: prof.map(([r, h]) => add(add(c, mul(rd, r)), mul(a, h))) });
  }
  const C = cols.length, segs = full ? C : C - 1;
  for (let i = 0; i < segs; i++) {
    const A = cols[i], B = cols[(i + 1) % C], rdm = nrm(add(A.rd, B.rd));
    for (let e = 0; e < M; e++) {
      const e2 = (e + 1) % M;
      const Q = [A.P[e], A.P[e2], B.P[e2], B.P[e]];
      // outward of this profile edge: its 2D normal (radial, axial) mapped to 3D
      const dr = prof[e2][0] - prof[e][0], dh = prof[e2][1] - prof[e][1];
      let o = add(mul(rdm, dh), mul(a, -dr));
      const mid = mul(add(add(Q[0], Q[1]), add(Q[2], Q[3])), 0.25);
      const pc = add(add(c, mul(rdm, R + t / 2)), [0, 0, 0]);
      if (dot(o, sub(mid, pc)) < 0) o = mul(o, -1);
      const no = nrm(o);
      if (!len(no)) continue;
      const fc = m.face(tex, Q, no, uvFace(Q, no, tex, true), no, 1);
      fc.hard = true;
    }
  }
  if (!full) for (const [col, sgn] of [[cols[0], -1], [cols[C - 1], 1]]) {
    const th = sgn * arc / 2, tang = add(mul(fx, -Math.sin(th)), mul(fy, Math.cos(th)));
    const nn = mul(tang, sgn);
    const tris = []; for (let q = 1; q + 1 < M; q++) tris.push([0, q, q + 1]);
    const fc = m.polygon(tex, col.P, nn, uvFace(col.P, nn, tex, true), tris, 1);
    fc.hard = true;
  }
  return m;
}

/**
 * Lames round a joint (metres in): n bands along the bend, centred on the joint, each len wide overlapping by
 * overlap (fraction), the middle one outermost (the others step in by grow so they tuck under like shingles).
 * Bands before the joint follow the parent bone, the rest the child bone. -> [{mesh, bone, i}]
 */
export function lameMeshes(L, k, tex) {
  const out = [];
  const n = Math.max(1, Math.round(num(L.n, 3)));
  const w = num(L.len, 0.05), ov = Math.max(0, Math.min(0.9, num(L.overlap, 0.3))), pitch = w * (1 - ov);
  const t = num(L.t, 0.006), bv = num(L.bevel, Math.min(t * 0.5, 0.003)), grow = num(L.grow, Math.max(0.002, t * 0.6));
  const arc = num(L.arc, n === 1 && L.strap ? 360 : 220), sides = Math.round(num(L.sides, 16));
  const mid = (n - 1) / 2;
  for (let i = 0; i < n; i++) {
    const s = (i - mid) * pitch + num(L.offset, 0);
    const before = s < 0;
    const dir = before ? L.a : L.b;
    const c = add(L.J, mul(dir, s));
    const R = L.r + num(L.gap, 0.004) + grow * (mid - Math.abs(i - mid)) + (n === 1 ? 0 : 0);
    const m = bandMesh(new Mesh(), tex, mul(c, k), dir, L.face, R * k, t * k, w * k, bv * k, arc, sides);
    out.push({ mesh: m, bone: before ? L.parentBone : L.childBone, i });
  }
  return out;
}
