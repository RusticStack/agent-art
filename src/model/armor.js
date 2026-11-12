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
  const mesh = new Mesh(), missed = [];
  for (const [d, sgn] of sides) {
    const hit = cast(d, sgn);
    const body = (L, H, base, th, bv, mat) => skinPlate(L, H, hit, { step, gapMax, base, t: th, bevel: bv }, { top: tex(mat), wall: tex(mat), bevel: tex(mat) }, k);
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
    let L = outer, Hh = holes, h0 = lift + t;
    for (const st of Array.isArray(p.steps) ? p.steps : []) {
      const ins = num(st.inset, 0.01), rise = num(st.rise, t * 0.5);
      L = insetLoop2(L, ins); Hh = Hh.map((h) => insetLoop2(h, -ins));
      const s = body(L, Hh, h0, rise, Math.min(rise * 0.5, bevel), st.material ?? p.material);
      if (!s.miss) mesh.add(s.mesh);
      h0 += rise;
    }
  }
  return { mesh, missed };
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
