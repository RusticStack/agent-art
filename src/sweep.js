// Sweeps: a cross-section (circle or custom 2D profile) swept along a 3D path (polyline,
// Catmull-Rom, cubic Bezier, or a hanging cable between two points). Pipes, cables, hoses,
// railings and conduits. Rotation-minimising frames (no twisting flips), mitred polyline corners,
// end caps, twist, taper and texture wrap (u around the section, v = world px along the length),
// or a trim-sheet strip across the section.
import { Mesh } from './model3d.js';
import { triangulate } from './poly2d.js';
import { trimStrips, normTrim } from './surface.js';
import { curTexelScale } from './model/style.js';
import { expandPath2D, reversePath2D, pathArea2D } from './path2d.js';
import { bevelSpec, fitBevel, maxOffset, offsetPoly, rimProfile } from './model/bevel.js';
import { rmFrames } from './model/frames.js';

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const v3 = (p, name) => {
  if (!Array.isArray(p) || p.length !== 3 || p.some((x) => !Number.isFinite(Number(x)))) throw new Error(`${name} must be [x,y,z] px (got ${JSON.stringify(p)})`);
  return p.map(Number);
};

/** Rotate v about unit axis k by angle (rad), Rodrigues. */
function rot(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}

/**
 * Path points of a sweep definition: path:[[x,y,z],..] with curve linear|catmull|bezier, or
 * from/to + sag (hanging cable: a catenary-like parabola dipping `sag` px at the middle).
 * -> {pts, sharp:[bool] (polyline corners to mitre), closed}
 */
export function sweepPath(a) {
  const closed = !!a.closed;
  if (a.from !== undefined || a.to !== undefined) {
    const A = v3(a.from, 'from'), B = v3(a.to, 'to');
    const sag = Number(a.sag ?? 0);
    if (!Number.isFinite(sag)) throw new Error('sag must be px');
    const n = Math.max(1, Math.min(256, Math.round(Number(a.segments ?? (sag ? 12 : 1)))));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, p = add(A, mul(sub(B, A), t));
      p[1] -= sag * 4 * t * (1 - t);
      pts.push(p);
    }
    return { pts, sharp: pts.map(() => false), closed: false };
  }
  // default: a 16 px upright run (like a cylinder)
  const P = a.path ?? [[0, 0, 0], [0, 16, 0]];
  if (!Array.isArray(P) || P.length < 2) throw new Error('sweep needs path:[[x,y,z], ...] (2+ points, px) or from:[x,y,z] + to:[x,y,z] (+ sag)');
  const pts0 = P.map((p, i) => v3(p, `path[${i}]`));
  const curve = a.curve ?? (a.smooth ? 'catmull' : 'linear');
  const seg = Math.max(1, Math.min(64, Math.round(Number(a.segments ?? 6))));
  if (curve === 'linear') return { pts: pts0, sharp: pts0.map((_, i) => closed || (i > 0 && i < pts0.length - 1)), closed };
  if (curve === 'catmull') {
    const n = pts0.length, out = [];
    const at = (i) => (closed ? pts0[((i % n) + n) % n] : pts0[Math.max(0, Math.min(n - 1, i))]);
    const spans = closed ? n : n - 1;
    for (let i = 0; i < spans; i++) {
      const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
      for (let k = 0; k < seg; k++) {
        const t = k / seg, t2 = t * t, t3 = t2 * t;
        out.push([0, 1, 2].map((c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
      }
    }
    if (!closed) out.push(pts0[n - 1]);
    return { pts: out, sharp: out.map(() => false), closed };
  }
  if (curve === 'bezier') {
    if ((pts0.length - 1) % 3) throw new Error('bezier path needs 3n+1 points: start, control, control, end, control, control, end, ...');
    const out = [];
    for (let i = 0; i + 3 < pts0.length; i += 3) {
      const [p0, p1, p2, p3] = pts0.slice(i, i + 4);
      for (let k = 0; k < seg; k++) {
        const t = k / seg, u = 1 - t;
        out.push([0, 1, 2].map((c) => u * u * u * p0[c] + 3 * u * u * t * p1[c] + 3 * u * t * t * p2[c] + t * t * t * p3[c]));
      }
    }
    out.push(pts0[pts0.length - 1]);
    return { pts: out, sharp: out.map(() => false), closed: false };
  }
  throw new Error(`curve must be linear, catmull or bezier (got ${JSON.stringify(curve)})`);
}

/** Cross-section: circle (sides) or a custom closed profile [[x,y],..] px (x = side, y = up). CCW. */
function section(a) {
  if (a.profile !== undefined) {
    if (!Array.isArray(a.profile) || a.profile.length < 3) throw new Error('profile must be [[x,y], ...] (3+ points, px; x = side, y = up of the section)');
    // rounded corners / curved runs (path2d grammar); plain profiles keep the original path below
    const ex0 = expandPath2D(a.profile, a, { closed: true, name: 'profile' });
    if (!ex0.plain) {
      const ex = pathArea2D(ex0) < 0 ? reversePath2D(ex0) : ex0;
      return { pts: ex.pts, smooth: !!a.smooth_profile, ex };
    }
    let pr = a.profile.map((p) => [Number(p[0]), Number(p[1])]);
    let ar = 0;
    for (let i = 0; i < pr.length; i++) { const p = pr[i], q = pr[(i + 1) % pr.length]; ar += p[0] * q[1] - q[0] * p[1]; }
    if (ar < 0) pr = pr.reverse();
    return { pts: pr, smooth: !!a.smooth_profile };
  }
  for (const k of ['corner_radius', 'spline', 'tolerance', 'arc_segments']) {
    if (a[k] !== undefined && a[k] !== null && a[k] !== false && !(k === 'corner_radius' && Number(a[k]) === 0)) throw new Error(`${k} rounds the custom section "profile", but this ${a.type || 'tube'} has none (it uses the round section r / sides). Fix: add profile:[[x,y],...] to round it, or drop ${k}; smoothing the PATH is curve:"catmull"`);
  }
  const r = Number(a.r ?? a.radius ?? 2);
  if (!(r > 0)) throw new Error('"r" (radius px) must be > 0');
  const n = Math.max(3, Math.min(64, Math.round(Number(a.sides ?? a.segments_around ?? 8))));
  const pts = [];
  // first vertex straight up (y), going CCW seen from the path start looking along it
  for (let j = 0; j < n; j++) { const t = (2 * Math.PI * j) / n; pts.push([-Math.sin(t) * r, Math.cos(t) * r]); }
  return { pts, smooth: a.flat !== true && n > 4, circle: true, r };
}

/** Sweep / tube builder. */
export function sweep(a, ctx) {
  const { pts, sharp, closed } = sweepPath(a);
  // drop repeated points
  const P = [], S = [];
  pts.forEach((p, i) => { if (!P.length || len(sub(p, P[P.length - 1])) > 1e-6) { P.push(p); S.push(sharp[i]); } });
  if (closed && P.length > 2 && len(sub(P[0], P[P.length - 1])) < 1e-6) { P.pop(); S.pop(); }
  if (P.length < 2) throw new Error('sweep path has fewer than 2 distinct points');
  const sec = section(a);
  const n = P.length, ns = sec.pts.length;
  // P1.2 end bevels: capped ends pull back by the bevel width; the rim rings are added after the frames
  const caps0 = a.caps ?? !closed;
  const bevEnds = !closed && caps0 ? (caps0 === 'start' ? [0] : caps0 === 'end' ? [n - 1] : [0, n - 1]) : [];
  const bev = bevEnds.length ? bevelSpec(a.bevel) : null;
  let fit = null;
  const bevNotes = [];
  if (bev) {
    const room = maxOffset(sec.pts), seg0 = len(sub(P[1], P[0])), segN = len(sub(P[n - 1], P[n - 2]));
    const endRoom = 0.45 * Math.min(bevEnds.includes(0) ? seg0 : Infinity, bevEnds.includes(n - 1) ? segN : Infinity);
    fit = fitBevel(bev, 2 * room, Math.min(0.45 * room, endRoom), bevNotes);
    if (fit) {
      if (bevEnds.includes(0)) P[0] = add(P[0], mul(norm(sub(P[1], P[0])), fit.e));
      if (bevEnds.includes(n - 1)) P[n - 1] = add(P[n - 1], mul(norm(sub(P[n - 2], P[n - 1])), fit.e));
    } else if (!bevNotes.length) bevNotes.push('bevel too small for this part: ends stay sharp');
  } else if (a.bevel !== undefined && a.bevel !== null && a.bevel !== false && (closed || !caps0)) bevelSpec(a.bevel); // validated; an open or closed end has no rim
  const segT = (i) => norm(sub(P[closed ? (i + 1) % n : Math.min(n - 1, i + 1)], P[closed ? i : Math.min(n - 2, i)]));
  // tangents: polyline corners use the bisector (mitre), smooth paths the central difference
  const T = P.map((_, i) => {
    if (!closed && i === 0) return segT(0);
    if (!closed && i === n - 1) return segT(n - 2);
    const tin = segT((i - 1 + n) % n), tout = segT(i);
    return norm(add(tin, tout));
  });
  // rotation-minimising frames (double reflection would be overkill for these spans: parallel transport)
  // up:"auto" | "world" (P1.4): the shared rotation-minimising frames (model/frames.js), seeded where
  // the path is not vertical, so a path that starts straight up keeps the profile's up = world up once
  // it levels out; "world" also keeps the section level along the whole path. Default (a vector or
  // nothing): the original frames, unchanged, except (Q1) the start of a path that goes straight up:
  // a path that starts straight up has no world "up" for the section to face. Round tubes keep -Z (their bytes are
  // unchanged); a custom profile takes the direction of the first bend, so the section is level (y up) once the path
  // has turned away from vertical, the same as a path that started level. up:[x,y,z] overrides both.
  const rm = a.up === 'auto' || a.up === 'world';
  let up0 = rm ? [0, 1, 0] : a.up ? norm(v3(a.up, 'up')) : Math.abs(T[0][1]) > 0.95 ? [0, 0, -1] : [0, 1, 0];
  if (!rm && !a.up && a.profile && Math.abs(T[0][1]) > 0.95) {
    const bend = P.slice(1).map((p, i) => sub(p, P[i])).find((d) => len(d) > 1e-6 && Math.abs(norm(d)[1]) < 0.95);
    if (bend) { const h = norm([bend[0], 0, bend[2]]); if (len(h) > 0.5) up0 = [-h[0], 0, -h[2]]; }
  }
  let N0 = norm(sub(up0, mul(T[0], dot(up0, T[0]))));
  const F = rm ? rmFrames(P.map((p, i) => ({ p, T: T[i] })), { up: a.up, closed }).map((f) => ({ N: f.N, B: cross(f.T, f.N) })) : [{ N: N0, B: cross(T[0], N0) }];
  for (let i = rm ? n : 1; i < n; i++) {
    const t0 = T[i - 1], t1 = T[i], ax = cross(t0, t1), s = len(ax);
    let N = F[i - 1].N;
    if (s > 1e-9) N = rot(N, mul(ax, 1 / s), Math.atan2(s, dot(t0, t1)));
    N = norm(sub(N, mul(t1, dot(N, t1))));
    F.push({ N, B: cross(t1, N) });
  }
  // closed loops: spread the frame mismatch at the seam evenly as extra twist
  let seamTwist = 0;
  if (closed && !rm) {
    const t0 = T[n - 1], t1 = T[0], ax = cross(t0, t1), s = len(ax);
    let N = F[n - 1].N;
    if (s > 1e-9) N = rot(N, mul(ax, 1 / s), Math.atan2(s, dot(t0, t1)));
    seamTwist = Math.atan2(dot(cross(N, F[0].N), T[0]), dot(N, F[0].N));
  }
  // arc length
  const L = [0];
  for (let i = 1; i < n; i++) L.push(L[i - 1] + len(sub(P[i], P[i - 1])));
  const total = closed ? L[n - 1] + len(sub(P[0], P[n - 1])) : L[n - 1];
  const twist = (Number(a.twist ?? 0) * Math.PI) / 180;
  const rEnd = a.r_end ?? a.radius_end;
  const taper = rEnd === undefined ? null : Number(rEnd) / Number(a.r ?? a.radius ?? 2);
  if (taper !== null && !(taper >= 0)) throw new Error('r_end must be >= 0');
  // ring of section vertices at path point i (bevel rims: at point at with the section pts, no mitre)
  const ring = (i, at = null, pts = null) => {
    const f = F[i], tp = T[i], u = total ? L[i] / total : 0;
    const ang = twist * u + seamTwist * u;
    const c = Math.cos(ang), s = Math.sin(ang);
    const N = add(mul(f.N, c), mul(f.B, s)), B = add(mul(f.B, c), mul(f.N, -s));
    const k = taper === null ? 1 : 1 + (taper - 1) * u;
    // mitre: stretch along the bend direction at polyline corners
    let mdir = null, mk = 1;
    if (!at && S[i] && (closed || (i > 0 && i < n - 1))) {
      const tin = segT((i - 1 + n) % n), tout = segT(i), d = sub(tout, tin);
      if (len(d) > 1e-6) { mdir = norm(sub(d, mul(tp, dot(d, tp)))); mk = 1 / Math.max(0.25, dot(tp, tout)); }
    }
    const rg = (pts || sec.pts).map(([x, y], j) => {
      let o = add(mul(B, x * k), mul(N, y * k));
      if (mdir) o = add(o, mul(mdir, dot(o, mdir) * (mk - 1)));
      // section x = -B so the profile reads (side, up) looking along the path
      const v = { p: add(at || P[i], o), r: norm(o) };
      // rounded section: smooth vertices carry the outline's own outward normal (2D tangent turned -90 deg)
      if (!pts && sec.ex && sec.ex.smooth[j]) { const t = sec.ex.tan[j]; v.rn = add(mul(B, t[1]), mul(N, -t[0])); }
      return v;
    });
    rg.frame = { N, B }; // the (twisted) section frame: rounded sections take their facing from it
    return rg;
  };
  const rings = P.map((_, i) => ring(i));
  // texture: plain wrap (u around, v world px along) or a trim strip across the section
  const trim = normTrim(a.trim);
  let tex, uvAt;
  const perim = [];
  if (sec.ex) perim.push(...sec.ex.s, sec.ex.total); // true arc length of a rounded section
  else { let acc = 0; for (let j = 0; j <= ns; j++) { perim.push(acc); const p = sec.pts[j % ns], q = sec.pts[(j + 1) % ns]; acc += Math.hypot(q[0] - p[0], q[1] - p[1]); } }
  const circ = perim[ns], ts = curTexelScale(); // ts: texels per model unit (smooth: texel_density / 32)
  if (trim) {
    tex = ctx.tex(trim.sheet);
    const strips = trimStrips({ trim: tex.trim }, tex.width, tex.height, trim.sheet);
    const st = strips[trim.strip];
    if (!st) throw new Error(`trim sheet "${trim.sheet}" has no strip "${trim.strip}" (strips: ${Object.keys(strips).join(', ')})`);
    const e = 0.02;
    uvAt = (j, l) => { const f = perim[j] / circ; const v = trim.flip ? 1 - f : f; return [(l * ts) / (tex.width * trim.scale), (st[0] + e + v * (st[1] - 2 * e)) / tex.height]; };
  } else {
    tex = ctx.tex(a.texture ?? a.side ?? a.color ?? '#6a6e78');
    const wrap = Number(a.wrap ?? Math.max(1, Math.round((circ * ts) / tex.width)));
    uvAt = (j, l) => [(wrap * perim[j]) / circ, (l * ts) / tex.height];
  }
  const m = new Mesh();
  // one band of quads between two rings (pa, pb: path points the band runs between)
  const band = (A, B, pa, pb, la, lb, soft, axial = null) => {
    for (let j = 0; j < ns; j++) {
      const j1 = (j + 1) % ns;
      const Q = [A[j].p, A[j1].p, B[j1].p, B[j].p];
      let Nv;
      const fn = norm(cross(sub(Q[1], Q[0]), sub(Q[3], Q[0])));
      // outward = away from the path
      const mid = mul(add(add(Q[0], Q[1]), add(Q[2], Q[3])), 0.25), axis = mul(add(pa, pb), 0.5);
      const out = norm(sub(mid, axis));
      let nominal = dot(fn, out) >= 0 ? fn : mul(fn, -1);
      if (sec.ex || !sec.circle || axial) {
        // custom / rounded section (and bevel rims): the facing is the profile's own outward edge normal (right on reflex
        // walls and on a profile that does not surround the path; "away from the path" flipped those), plus the end's axial direction on a rim
        const p = sec.pts[j], q = sec.pts[j1], el = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ex_ = (q[0] - p[0]) / el, ey = (q[1] - p[1]) / el;
        const o3 = (R) => add(mul(R.frame.B, ey), mul(R.frame.N, -ex_));
        nominal = dot(fn, add(add(o3(A), o3(B)), axial || [0, 0, 0])) >= 0 ? fn : mul(fn, -1);
      }
      if (sec.ex) { const vn = (R, q) => R[q].rn || (sec.smooth ? R[q].r : nominal); Nv = [vn(A, j), vn(A, j1), vn(B, j1), vn(B, j)]; }
      else if (sec.smooth) Nv = [A[j].r, A[j1].r, B[j1].r, B[j].r];
      else Nv = nominal;
      const UV = [uvAt(j, la), uvAt(j + 1, la), uvAt(j + 1, lb), uvAt(j, lb)];
      const f = m.face(tex, Q, Nv, UV, nominal, 0);
      if (trim) f.trimmed = true;
      if (soft) f.soft = true;
    }
  };
  const spans = closed ? n : n - 1;
  for (let i = 0; i < spans; i++) {
    const i1 = (i + 1) % n;
    band(rings[i], rings[i1], P[i], P[i1], L[i], closed && i1 === 0 ? total : L[i1], false);
  }
  // P1.2 end bevels: rim rings from the wall end (k = 0) to the cap (k = seg), section pulled in on a quarter circle
  const capRing = new Map(), capPts = new Map();
  if (fit) {
    const prof = rimProfile(fit.e, fit.seg);
    for (const i of bevEnds) {
      const out = i === 0 ? mul(T[0], -1) : T[n - 1], k = taper === null ? 1 : 1 + (taper - 1) * (total ? L[i] / total : 0);
      let prev = rings[i], prevP = P[i], prevL = i === 0 ? 0 : total, arc = 0;
      for (let s = 1; s <= fit.seg; s++) {
        const r = prof[s], d = fit.e - r.back, at = add(P[i], mul(out, d)), pts = offsetPoly(sec.pts, r.o / (k || 1));
        // v by the rim's arc length (the body's texel density), not its axial depth
        arc += Math.hypot(r.back - prof[s - 1].back, r.o - prof[s - 1].o);
        const R = ring(i, at, pts), l = i === 0 ? -arc : total + arc;
        if (i === 0) band(R, prev, at, prevP, l, prevL, true, out); else band(prev, R, prevP, at, prevL, l, true, out);
        prev = R; prevP = at; prevL = l;
        if (s === fit.seg) { capRing.set(i, R); capPts.set(i, pts); }
      }
    }
  }
  // caps
  const caps = a.caps ?? !closed;
  if (!closed && caps) {
    const which = caps === 'start' ? [0] : caps === 'end' ? [n - 1] : [0, n - 1];
    const capT = a.cap ? ctx.tex(a.cap) : trim ? tex : tex;
    const tris = triangulate(sec.pts);
    for (const i of which) {
      const R = (capRing.get(i) || rings[i]).map((v) => v.p), nn = i === 0 ? mul(T[0], -1) : T[n - 1];
      const sp = capPts.get(i) || sec.pts;
      const UV = capT === tex && trim ? R.map(() => uvAt(0, 0)) : sp.map(([x, y]) => [(x * ts) / capT.width + 0.5, (-y * ts) / capT.height + 0.5]);
      m.polygon(capT, R, nn, UV, capPts.has(i) ? triangulate(sp) : tris, 0);
    }
  }
  if (bev) m.bevel = { width: fit ? fit.e : 0, segments: fit ? fit.seg : 0, ...(bevNotes.length ? { notes: bevNotes } : {}) };
  if (sec.ex && sec.ex.notes.length) m.notes = sec.ex.notes;
  // a path that starts within 10 deg of vertical: the default frame turns a flat profile on its side
  // where the path levels out; up:"auto" keeps it level (P1.4)
  if (a.up === undefined && !sec.circle && Math.abs(T[0][1]) > Math.cos((10 * Math.PI) / 180)) m.notes = [...(m.notes || []), 'the path starts (nearly) vertical: the profile may stand on its side where the path levels out. Fix: up:"auto" (or "world") keeps it level'];
  return m;
}
