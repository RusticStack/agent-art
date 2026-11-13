// Depth and cross-section for layered blueprint parts (HS1). Metres, blueprint side; no mesh imports (blueprint.js
// loads this). The builder of the lofted part (part type bp_loft) is bploftmesh.js.
// A. sections: cross-sections in the section plane (x lateral, y up) at stations along the part's length, lofted
//    along the side outline (the outline bounds the part: fitted sections follow its height; trims keep it exact).
// B. lateral placement: x:[x0,x1] | x_at + x_w, side:"left"|"right"|"both" without a host, standoff from a host;
//    front-view paths with section_of:"<side id>" give a part's cross-section without a top view.
// C. wrap shells over a core, open frames with inner and outer rails, staged recesses, rods and stacks.
// D. depth feedback: per-part lateral extents, generated top / front outlines, review warnings, layering stats.
// E. one model-level edge setting (bevel width and segments) that paths can override.
import { insetLoop2, insetLoopSafe2 } from './layers.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
const bbox = (P) => { const u = P.map((q) => q[0]), v = P.map((q) => q[1]); return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)]; };
const r4 = (v) => Math.round(v * 1e4) / 1e4;
function inside(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1] || 1e-300) + a[0]) c = !c;
  }
  return c;
}

// ---------- A. sections (normalised) ----------
export const SECTION_SHAPES = ['rect', 'chamfer', 'wedge', 'slope', 'channel', 'tee', 'hex', 'octagon', 'round'];
const SHAPE_KEYS = ['w', 'h', 'c', 'cb', 't', 'floor', 'top', 'drop', 'stem', 'flange', 'n'];
const SEC_HELP = '{at (0..1 along the part) | u (metres along the drawing), pts:[[x,y],..] (x lateral from the part\'s centre, y up) | shape:"rect"|"chamfer"|"wedge"|"slope"|"channel"|"tee"|"hex"|"octagon"|"round" + w?, h?, c?, .., open?, wall?, fit?:false, soft?}';
/** Path sections -> a normalised list (station positions resolved later against the outline). */
export function normSections(raw, where, wall0) {
  if (raw === undefined || raw === null || raw === false) return null;
  const L = Array.isArray(raw) ? raw : [raw];
  if (!L.length || L.length > 32) throw new Error(`${where}: sections must be 1..32 stations ${SEC_HELP}`);
  return L.map((s, i) => {
    const W = `${where}: sections[${i}]`;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(`${W} must be ${SEC_HELP}`);
    if (s.at !== undefined && !(fin(s.at) && s.at >= 0 && s.at <= 1)) throw new Error(`${W}: at must be 0..1 (the fraction along the part's length; use u for metres)`);
    if (s.u !== undefined && !fin(s.u)) throw new Error(`${W}: u must be metres along the drawing's u axis`);
    if (s.at !== undefined && s.u !== undefined) throw new Error(`${W}: give at (fraction) or u (metres), not both`);
    const out = { at: s.at, u: s.u, fit: s.fit !== false, open: s.open === true, wall: s.wall ?? wall0, absX: s._absX === true };
    if (out.open && !(fin(out.wall) && out.wall > 0)) throw new Error(`${W}: an open section needs wall:<thickness m> (on the section or the path)`);
    if (s.pts !== undefined) {
      if (!Array.isArray(s.pts) || s.pts.length < (out.open ? 2 : 3) || s.pts.some((q) => !Array.isArray(q) || !fin(q[0]) || !fin(q[1]))) throw new Error(`${W}: pts must be ${out.open ? 2 : 3}+ [x, y] points (metres; x lateral, y up)`);
      out.pts = s.pts.map((q) => [q[0], q[1]]);
    } else if (s.shape !== undefined) {
      if (!SECTION_SHAPES.includes(s.shape)) throw new Error(`${W}: shape "${s.shape}" is not a section preset; presets: ${SECTION_SHAPES.join(', ')} (or draw pts)`);
      out.shape = s.shape;
      for (const k of SHAPE_KEYS) if (s[k] !== undefined) { if (!fin(s[k]) || (k !== 'drop' && s[k] < 0)) throw new Error(`${W}: ${k} must be a number >= 0 (metres)`); out[k] = s[k]; }
    } else throw new Error(`${W} needs pts or shape: ${SEC_HELP}`);
    if (s.soft !== undefined && s.soft !== true && s.soft !== false && !(Array.isArray(s.soft) && s.soft.every((k) => Number.isInteger(k) && k >= 0))) throw new Error(`${W}: soft must be true (every point smooth) or a list of point indices (smooth there; the rest stay hard creases)`);
    if (s.hard !== undefined && !(Array.isArray(s.hard) && s.hard.every((k) => Number.isInteger(k) && k >= 0))) throw new Error(`${W}: hard must be a list of point indices (hard creases where soft:true)`);
    out.soft = s.soft ?? (s.shape === 'round' ? true : false);
    out.hard = s.hard ?? [];
    return out;
  });
}
/** A preset section, counter-clockwise from the bottom-left, centred on x = 0, y from 0 to h. -> [[x,y],..] */
export function presetSection(s, w, h) {
  const a = w / 2;
  switch (s.shape) {
    case 'rect': return [[-a, 0], [a, 0], [a, h], [-a, h]];
    case 'chamfer': case 'octagon': {
      const c = Math.min(s.c ?? (s.shape === 'octagon' ? 0.29 * Math.min(w, h) : 0.25 * Math.min(w, h)), 0.49 * w, 0.49 * h);
      const cb = Math.min(s.cb ?? (s.shape === 'octagon' ? c : 0), 0.49 * w, 0.49 * h);
      return dedupe([[-a + cb, 0], [a - cb, 0], [a, cb], [a, h - c], [a - c, h], [-a + c, h], [-a, h - c], [-a, cb]]);
    }
    case 'wedge': { const t = Math.min(s.top ?? 0.4 * w, w) / 2; return [[-a, 0], [a, 0], [t, h], [-t, h]]; }
    case 'slope': { const d = Math.max(-0.95 * h, Math.min(0.95 * h, s.drop ?? 0.3 * h)); return [[-a, 0], [a, 0], [a, h - Math.max(0, d)], [-a, h + Math.min(0, d)]]; }
    case 'channel': { const t = Math.min(s.t ?? 0.15 * w, 0.45 * w), f = Math.min(s.floor ?? t, 0.9 * h); return [[-a, 0], [a, 0], [a, h], [a - t, h], [a - t, f], [-a + t, f], [-a + t, h], [-a, h]]; }
    case 'tee': { const st = Math.min(s.stem ?? 0.35 * w, w) / 2, fl = Math.min(s.flange ?? 0.3 * h, 0.95 * h); return [[-st, 0], [st, 0], [st, h - fl], [a, h - fl], [a, h], [-a, h], [-a, h - fl], [-st, h - fl]]; }
    case 'hex': return [[-a / 2, 0], [a / 2, 0], [a, h / 2], [a / 2, h], [-a / 2, h], [-a, h / 2]];
    case 'round': { const n = Math.max(6, Math.min(48, Math.round(s.n ?? 16))); return Array.from({ length: n }, (_, k) => { const t = -Math.PI / 2 + (2 * Math.PI * (k + 0.5)) / n; return [a * Math.cos(t), (h / 2) * (1 + Math.sin(t))]; }); }
    default: throw new Error(`section shape "${s.shape}" is not a preset`);
  }
}
function dedupe(P) { const out = P.filter((q, i) => { const p = P[(i + P.length - 1) % P.length]; return Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-9; }); return out.length >= 3 ? out : P; }
/** An open polyline thickened by t on its left (the inside of a channel drawn down one side, across, up the other). */
export function thicken(P, t) {
  const n = P.length, off = [];
  for (let i = 0; i < n; i++) {
    const nrm = (a, b) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; };
    const n0 = i > 0 ? nrm(P[i - 1], P[i]) : null, n1 = i < n - 1 ? nrm(P[i], P[i + 1]) : null;
    let m = n0 && n1 ? [n0[0] + n1[0], n0[1] + n1[1]] : (n0 ?? n1);
    const k = n0 && n1 ? 1 + n0[0] * n1[0] + n0[1] * n1[1] : 1;
    m = k > 1e-6 && n0 && n1 ? [m[0] / k, m[1] / k] : m;
    const ml = Math.hypot(...m); if (ml > 3) m = [(m[0] * 3) / ml, (m[1] * 3) / ml];
    off.push([P[i][0] + m[0] * t, P[i][1] + m[1] * t]);
  }
  return [...P, ...off.reverse()];
}
/** Equal point counts: points are added at the middle of the longest edges of the shorter loops (soft flags carried). */
function matchCounts(L) {
  const N = Math.max(...L.map((x) => x.pts.length));
  for (const x of L) {
    while (x.pts.length < N) {
      let bi = 0, bl = -1;
      for (let i = 0; i < x.pts.length; i++) { const a = x.pts[i], b = x.pts[(i + 1) % x.pts.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > bl + 1e-12) { bl = l; bi = i; } }
      const a = x.pts[bi], b = x.pts[(bi + 1) % x.pts.length];
      x.pts.splice(bi + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
      x.soft.splice(bi + 1, 0, x.soft[bi] && x.soft[(bi + 1) % x.soft.length]);
    }
  }
  return N;
}
/** The vertical span [vmin, vmax] of an outline at u (null when off it); crossings = edges crossed. */
export function spanAt(P, u) {
  let lo = Infinity, hi = -Infinity, n = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const u0 = Math.min(a[0], b[0]), u1 = Math.max(a[0], b[0]);
    if (u < u0 - 1e-12 || u > u1 + 1e-12) continue;
    if (u1 - u0 < 1e-12) { lo = Math.min(lo, a[1], b[1]); hi = Math.max(hi, a[1], b[1]); continue; }
    const v = a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]);
    lo = Math.min(lo, v); hi = Math.max(hi, v); n++;
  }
  return hi >= lo ? [lo, hi, n] : null;
}
/** More than one vertical run anywhere (a notch, an overhang) or holes: the loft is trimmed to the outline exactly. */
function needsTrim(P, holes) {
  if (holes.length) return true;
  const us = [...new Set(P.map((q) => q[0]))].sort((a, b) => a - b);
  for (let i = 0; i + 1 < us.length; i++) {
    const u = (us[i] + us[i + 1]) / 2;
    let n = 0;
    for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; if ((a[0] > u) !== (b[0] > u)) n++; }
    if (n > 2) return true;
  }
  return false;
}
const uniqSorted = (xs, eps = 1e-7) => { const s = xs.slice().sort((a, b) => a - b); return s.filter((x, i) => i === 0 || x - s[i - 1] > eps); };

/**
 * The rings of a sectioned path: [{u, loop:[[x,y],..]}] (x = lateral, absolute; y = up), soft flags per point and
 * whether the outline must trim the loft. edge = the model / path edge bevel (corners and both ends chamfered).
 */
export function sectionRings(p, edge = 0) {
  const P = p.pts, [u0, u1] = [Math.min(...P.map((q) => q[0])), Math.max(...P.map((q) => q[0]))];
  const L = u1 - u0;
  if (!(L > 0)) throw new Error(`path "${p.id}": sections need an outline with a length along u`);
  const cx = p.cx ?? (p.depth[0] + p.depth[1]) / 2, w0 = p.depth[1] - p.depth[0];
  const span = (u) => { const s = spanAt(P, Math.min(u1 - L * 1e-6, Math.max(u0 + L * 1e-6, u))); return s ?? [0, 0]; };
  const S = p.sections;
  const st = S.map((s, i) => {
    const u = s.u ?? (s.at !== undefined ? u0 + s.at * L : S.length > 1 ? u0 + (i / (S.length - 1)) * L : u0);
    const [vlo, vhi] = span(u), h = vhi - vlo;
    let pts;
    if (s.pts) pts = s.open ? thicken(s.pts, s.wall) : s.pts.map((q) => q.slice());
    else pts = presetSection(s, s.w ?? w0, s.h ?? (h > 1e-9 ? h : 0.01));
    if (Math.abs(area2(pts)) < 1e-14) throw new Error(`path "${p.id}": section ${i} has no area`);
    let soft = pts.map((_, k) => (s.soft === true ? !s.hard.includes(k) : Array.isArray(s.soft) && s.soft.includes(k)));
    if (area2(pts) < 0) { pts.reverse(); soft.reverse(); }
    // start every loop at its lowest-left point, so stations morph point to point
    let k0 = 0;
    pts.forEach((q, k) => { const b = pts[k0]; if (q[1] < b[1] - 1e-9 || (Math.abs(q[1] - b[1]) <= 1e-9 && q[0] < b[0])) k0 = k; });
    pts = [...pts.slice(k0), ...pts.slice(0, k0)]; soft = [...soft.slice(k0), ...soft.slice(0, k0)];
    const yb = bbox(pts);
    return { u, pts, soft, fit: s.fit, absX: s.absX, y0: yb[1], y1: yb[3] };
  }).sort((a, b) => a.u - b.u);
  const N = matchCounts(st);
  const soft = Array.from({ length: N }, (_, k) => st.some((s) => s.soft[k]));
  const place = (s, u) => {
    const [vlo, vhi] = span(u), dy = s.y1 - s.y0 || 1;
    return s.pts.map(([x, y]) => [s.absX ? x : cx + x, s.fit ? vlo + ((y - s.y0) / dy) * (vhi - vlo) : y]);
  };
  const at = (u) => {
    let i = 0;
    while (i + 1 < st.length && st[i + 1].u <= u) i++;
    if (u <= st[0].u || st.length === 1) return place(st[0], u);
    if (i + 1 >= st.length) return place(st[st.length - 1], u);
    const a = st[i], b = st[i + 1], t = (u - a.u) / Math.max(1e-12, b.u - a.u), A = place(a, u), B = place(b, u);
    return A.map((q, k) => [q[0] + (B[k][0] - q[0]) * t, q[1] + (B[k][1] - q[1]) * t]);
  };
  let us = uniqSorted([...P.map((q) => q[0]), ...st.map((s) => Math.min(u1, Math.max(u0, s.u)))]);
  // long runs between stations of different shape get in-between rings (the fitted height changes along them)
  const extra = [];
  for (let i = 0; i + 1 < us.length; i++) { const n = Math.min(8, Math.floor((us[i + 1] - us[i]) / (L / 12))); for (let k = 1; k < n; k++) extra.push(us[i] + ((us[i + 1] - us[i]) * k) / n); }
  if (st.length > 1) us = uniqSorted([...us, ...extra]);
  let rings = us.map((u) => ({ u, loop: at(u) }));
  // E: the edge bevel: hard section corners chamfered along the length, both ends chamfered by an inset end ring
  if (edge > 0) {
    const L0 = rings[Math.floor(rings.length / 2)].loop, n = L0.length, turn = [];
    for (let k = 0; k < n; k++) { const a = L0[(k + n - 1) % n], b = L0[k], c = L0[(k + 1) % n]; const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]]; const cs = (e0[0] * e1[0] + e0[1] * e1[1]) / ((Math.hypot(...e0) * Math.hypot(...e1)) || 1); turn.push(!soft[k] && cs < Math.cos((25 * Math.PI) / 180)); }
    const cham = (Q) => { const out = []; for (let k = 0; k < n; k++) { const b = Q[k]; if (!turn[k]) { out.push(b); continue; } const a = Q[(k + n - 1) % n], c = Q[(k + 1) % n], la = Math.hypot(a[0] - b[0], a[1] - b[1]), lc = Math.hypot(c[0] - b[0], c[1] - b[1]), d = Math.min(edge, 0.4 * la, 0.4 * lc); out.push([b[0] + ((a[0] - b[0]) * d) / (la || 1), b[1] + ((a[1] - b[1]) * d) / (la || 1)], [b[0] + ((c[0] - b[0]) * d) / (lc || 1), b[1] + ((c[1] - b[1]) * d) / (lc || 1)]); } return out; };
    const softC = []; for (let k = 0; k < n; k++) { if (turn[k]) softC.push(false, false); else softC.push(soft[k]); }
    rings = rings.map((r) => ({ u: r.u, loop: cham(r.loop) }));
    soft.length = 0; soft.push(...softC);
    const e = Math.min(edge, (u1 - u0) * 0.2);
    const endRing = (r) => { const b = bbox(r.loop); return { u: r.u, loop: insetLoop2(r.loop, Math.min(e, 0.3 * Math.min(b[2] - b[0], b[3] - b[1]))) }; };
    const first = rings[0], last = rings[rings.length - 1];
    if (rings.length >= 2 && rings[1].u - first.u > e * 1.2 && last.u - rings[rings.length - 2].u > e * 1.2) {
      const f2 = { u: first.u + e, loop: at(first.u + e) }, l2 = { u: last.u - e, loop: at(last.u - e) };
      rings = [endRing(first), { u: f2.u, loop: cham(f2.loop) }, ...rings.slice(1, -1), { u: l2.u, loop: cham(l2.loop) }, endRing(last)];
    }
  }
  const trim = needsTrim(P, p.holes ?? []) || st.some((s) => !s.fit);
  // X2: a fitted ring at a pointed tip of the outline is a flat line; lofted to it, then trimmed, the tip left an open
  // sliver. On a trimmed loft the ring keeps a small height (the trim cuts the outline back exactly).
  if (trim) {
    const hOf = (L) => { const ys = L.map((q) => q[1]); return Math.max(...ys) - Math.min(...ys); }, hMax = Math.max(...rings.map((r) => hOf(r.loop)));
    const hMin = Math.max(1e-4, 0.03 * hMax);
    rings = rings.map((r) => {
      const h = hOf(r.loop);
      if (h >= hMin) return r;
      const m = r.loop.reduce((s, q) => s + q[1], 0) / r.loop.length, ref = rings.reduce((a, c) => (hOf(c.loop) >= hMin && (!a || Math.abs(c.u - r.u) < Math.abs(a.u - r.u)) ? c : a), null);
      if (!ref) return r;
      const rm = ref.loop.reduce((s, q) => s + q[1], 0) / ref.loop.length, k = hMin / hOf(ref.loop);
      return { u: r.u, loop: r.loop.map((q, i) => [q[0], m + (ref.loop[i][1] - rm) * k]) };
    });
  }
  return { rings, soft, trim };
}
/** Rings -> the bp_loft encoding [[u, x0, y0, x1, y1, ..], ..]. */
export const ringRows = (rings) => rings.map((r) => [r.u, ...r.loop.flat()]);

// ---------- B. lateral placement ----------
const LAT = { right: 1, '+': 1, left: -1, '-': -1, both: 0 };
/**
 * x:[x0,x1] | x_at + x_w (side view: the lateral span) -> depth; side "left" | "right" | "both" on a part with no
 * host -> the span moved to that side (both = a mirrored twin). -> {depth, mirror} or null when none is given.
 */
export function lateralDepth(p, view, where) {
  const hasX = p.x !== undefined || p.x_at !== undefined || p.x_w !== undefined;
  let depth = p.depth, mirror = false;
  if (hasX) {
    if (view !== 'side') throw new Error(`${where}: x / x_at / x_w give the lateral span in the side view; in the ${view} view use depth:[d0, d1]`);
    if (p.depth !== undefined) throw new Error(`${where}: give depth or x (the same lateral span), not both`);
    if (p.x !== undefined) {
      if (!Array.isArray(p.x) || p.x.length !== 2 || !p.x.every(fin) || !(p.x[1] > p.x[0])) throw new Error(`${where}: x must be [x0, x1] (metres, lateral; x0 < x1; + = right)`);
      depth = p.x.slice();
    } else {
      // X2: a rod or stack is as wide as its largest radius: x_at alone places it
      const rr = p.x_w === undefined ? (p.rod && fin(p.rod.r) ? Math.max(p.rod.r, ...(Array.isArray(p.rod.collars) ? p.rod.collars.map((c) => (c && fin(c.r) ? c.r : 0)) : [])) : p.stack && Array.isArray(p.stack.items) ? Math.max(0, ...p.stack.items.map((it) => (it && fin(it.r) ? it.r : 0))) : 0) : 0;
      if (rr > 0) p = { ...p, x_w: 2 * rr };
      if (!fin(p.x_at ?? 0) || !fin(p.x_w) || !(p.x_w > 0)) throw new Error(`${where}: x_at (the lateral centre, metres) needs x_w (the lateral width, > 0)`);
      depth = [(p.x_at ?? 0) - p.x_w / 2, (p.x_at ?? 0) + p.x_w / 2];
    }
  }
  const lat = p.side !== undefined && p.on === undefined && p.through_to === undefined && p.proud === undefined && p.sunk === undefined;
  if (lat) {
    if (!(p.side in LAT)) throw new Error(`${where}: side must be "left" (-x), "right" (+x) or "both" (a mirrored twin)`);
    if (fin(depth)) depth = [-depth / 2, depth / 2];
    if (!Array.isArray(depth)) throw new Error(`${where}: side "${p.side}" needs the lateral span: x:[x0, x1], x_at + x_w or depth:[d0, d1]`);
    const s = LAT[p.side];
    if (depth[0] < -1e-9 && depth[1] > 1e-9) throw new Error(`${where}: side "${p.side}": the span ${JSON.stringify(depth)} crosses the centre; give a span on one side, e.g. x:[0.01, 0.03]`);
    const pos = depth[0] >= -1e-9 ? depth : [-depth[1], -depth[0]];
    depth = s < 0 ? [-pos[1], -pos[0]] : pos;
    if (s === 0) mirror = true;
  }
  if (!hasX && !lat) return null;
  return { depth, mirror };
}

// ---------- C. rods and stacks: an outline for the sheet ----------
const ROD_HELP = 'rod:{from:[u,v], to:[u,v], r, sides?:16, caps?:true, collars?:[{at:0..1, r, len}]}';
const STACK_HELP = 'stack:{from:[u,v], dir?:"u"|"v"|[du,dv], items:[{len, r, kind?:"round"|"hex"|"knurl"|"cone", r2? (cone end), sides?}]}';
const dirOf = (d, where) => {
  if (d === undefined || d === 'u') return [1, 0];
  if (d === 'v') return [0, 1];
  if (Array.isArray(d) && d.length === 2 && d.every(fin) && Math.hypot(...d) > 1e-12) { const l = Math.hypot(...d); return [d[0] / l, d[1] / l]; }
  throw new Error(`${where}: dir must be "u", "v" or [du, dv]`);
};
/** A rod or stack path -> {a, b (ends [u,v]), R (largest radius), segs:[{a, b, r, r2?, kind, sides?}], collars} (metres). */
export function rodStack(p, where) {
  if (p.rod !== undefined) {
    const r = p.rod;
    const pt = (q) => Array.isArray(q) && (q.length === 2 || q.length === 3) && q.every(fin);
    if (!r || typeof r !== 'object' || !pt(r.from) || !pt(r.to) || !fin(r.r) || !(r.r > 0)) throw new Error(`${where}: ${ROD_HELP} | ${CABLE_HELP}`);
    if (Math.hypot(r.to[0] - r.from[0], r.to[1] - r.from[1]) < 1e-9) throw new Error(`${where}: rod from and to are the same point`);
    const col = r.collars ?? [];
    if (!Array.isArray(col) || col.some((c) => !c || !fin(c.at) || c.at < 0 || c.at > 1 || !fin(c.r) || !(c.r > 0) || !fin(c.len) || !(c.len > 0))) throw new Error(`${where}: rod collars must be [{at:0..1 (along the rod), r, len (metres)}]`);
    const segs = [{ a: r.from, b: r.to, r: r.r, kind: 'round', sides: r.sides, caps: r.caps !== false }];
    const d = [r.to[0] - r.from[0], r.to[1] - r.from[1]], l = Math.hypot(...d);
    const cable = normCable(r, where);
    if (cable) return { a: r.from, b: r.to, R: Math.max(r.r * (cable.wires > 1 ? cable.wires * 1.3 : 1), ...cable.clips.map((c) => c.r), cable.plugs ? cable.plugs.r : 0), segs: segs.slice(0, 1), cable };
    for (const c of col) { const m = [r.from[0] + d[0] * c.at, r.from[1] + d[1] * c.at], h = c.len / 2 / l; segs.push({ a: [m[0] - d[0] * h, m[1] - d[1] * h], b: [m[0] + d[0] * h, m[1] + d[1] * h], r: c.r, kind: c.kind ?? 'round', sides: c.sides, caps: true }); }
    return { a: r.from, b: r.to, R: Math.max(r.r, ...col.map((c) => c.r)), segs };
  }
  const s = p.stack;
  if (!s || typeof s !== 'object' || !Array.isArray(s.from) || s.from.length !== 2 || !s.from.every(fin) || !Array.isArray(s.items) || !s.items.length) throw new Error(`${where}: ${STACK_HELP}`);
  const d = dirOf(s.dir, where);
  let at = s.from.slice();
  const segs = s.items.map((it, i) => {
    if (!it || !fin(it.len) || !(it.len > 0) || !fin(it.r) || !(it.r > 0)) throw new Error(`${where}: stack items[${i}] must be {len, r, kind?, r2?} (metres)`);
    const kind = it.kind ?? 'round';
    if (!['round', 'hex', 'knurl', 'cone'].includes(kind)) throw new Error(`${where}: stack items[${i}] kind must be "round", "hex", "knurl" or "cone"`);
    if (kind === 'cone' && !(fin(it.r2) && it.r2 >= 0)) throw new Error(`${where}: stack items[${i}]: a cone needs r2 (the radius at its far end)`);
    const b = [at[0] + d[0] * it.len, at[1] + d[1] * it.len], seg = { a: at, b, r: it.r, r2: it.r2, kind, sides: it.sides, caps: true };
    at = b;
    return seg;
  });
  return { a: s.from, b: at, R: Math.max(...s.items.map((it) => Math.max(it.r, it.r2 ?? 0))), segs };
}
// X4: a cable rod: sag (the dip at the middle, metres) or slack (extra length over the straight run, 0.05 = 5%) hangs it
// as a catenary under gravity; via:[[u,v],..] = control points it passes through; clips / plugs; wires:n side by side.
// from / to / via may carry a third number: the depth there (a cable that runs between parts at different depths).
export const CABLE_HELP = 'rod:{from, to, r, sag?:m | slack?:0.05, via?:[[u,v(,d)],..], sides?:6, clips?:[{at:0..1, len?, r?}], plugs?:true|{len, r}, wires?:2, gap?} (from / to / via may name blueprint anchors)';
function normCable(r, where) {
  const keys = ['sag', 'slack', 'via', 'clips', 'plugs', 'wires', 'gap'];
  const deep = [r.from, r.to].some((q) => q.length > 2);
  const cabled = keys.some((k) => r[k] !== undefined);
  if (!cabled && !deep) return null;
  // Y4: a rod whose ends carry a depth ([u, v, d]) is routed like a cable, but it is still a rod: its collars become
  // the clips at the same places (it was refused as "a cable rod" although it had no cable key)
  if (r.collars !== undefined && !cabled) r = { ...r, clips: r.collars.map((c) => ({ at: c.at, len: c.len, r: c.r })), collars: undefined };
  if (r.collars !== undefined) throw new Error(`${where}: a cable rod (sag, slack, via, clips, plugs, wires) takes clips, not collars`);
  if (r.sag !== undefined && r.slack !== undefined) throw new Error(`${where}: give sag (the dip, metres) or slack (extra length share), not both`);
  if (r.sag !== undefined && !(fin(r.sag) && r.sag >= 0)) throw new Error(`${where}: rod sag must be >= 0 metres (the dip at the middle)`);
  if (r.slack !== undefined && !(fin(r.slack) && r.slack >= 0 && r.slack <= 2)) throw new Error(`${where}: rod slack must be 0..2 (extra length over the straight run: 0.05 = 5% longer)`);
  const pt = (q) => Array.isArray(q) && (q.length === 2 || q.length === 3) && q.every(fin);
  const via = r.via ?? [];
  if (!Array.isArray(via) || !via.every(pt)) throw new Error(`${where}: rod via must be [[u,v],..] (points the cable passes through; a third number = depth)`);
  const clips = (r.clips ?? []).map((c, i) => {
    if (!c || !fin(c.at) || c.at < 0 || c.at > 1) throw new Error(`${where}: rod clips[${i}] must be {at:0..1 (along the cable), len?, r?} (metres)`);
    return { at: c.at, len: fin(c.len) && c.len > 0 ? c.len : r.r * 3, r: fin(c.r) && c.r > 0 ? c.r : r.r * 1.6 };
  });
  const P = r.plugs === undefined || r.plugs === false ? null : r.plugs === true ? {} : r.plugs;
  if (P !== null && (typeof P !== 'object' || (P.len !== undefined && !(fin(P.len) && P.len > 0)) || (P.r !== undefined && !(fin(P.r) && P.r > 0)))) throw new Error(`${where}: rod plugs must be true or {len, r} (metres: the end plugs)`);
  const wires = r.wires ?? 1;
  if (!Number.isInteger(wires) || wires < 1 || wires > 6) throw new Error(`${where}: rod wires must be 1..6 (cables side by side)`);
  if (r.gap !== undefined && !(fin(r.gap) && r.gap >= 0)) throw new Error(`${where}: rod gap must be >= 0 metres (between wires)`);
  return { sag: r.sag ?? null, slack: r.slack ?? null, via, clips, plugs: P ? { len: P.len ?? r.r * 6, r: P.r ?? r.r * 1.8 } : null, wires, gap: r.gap ?? r.r * 0.6, sides: r.sides ?? 6 };
}
/** The dip of a catenary of chord D and length L (bisection on its parameter). */
function catenaryDip(D, L) {
  if (!(L > D * (1 + 1e-9))) return 0;
  let lo = 1e-6 * D, hi = 1e6 * D;
  for (let i = 0; i < 200; i++) { const a = Math.sqrt(lo * hi), len = 2 * a * Math.sinh(D / (2 * a)); if (len > L) lo = a; else hi = a; }
  const a = Math.sqrt(lo * hi);
  return a * (Math.cosh(D / (2 * a)) - 1);
}
/**
 * The centre line of a cable in 3D (model metres): through its control points, hung by its dip along -y as a catenary
 * between each pair of points. A, B and via are 3D points. -> points (about n per span).
 */
export function cableLine(A, B, via, cab, n = 16) {
  const pts = [A, ...via, B], out = [A];
  for (let s = 0; s + 1 < pts.length; s++) {
    const a = pts[s], b = pts[s + 1], D = Math.hypot(b[0] - a[0], b[2] - a[2], b[1] - a[1]);
    const dip = cab.sag !== null ? cab.sag : cab.slack !== null ? catenaryDip(D, D * (1 + cab.slack)) : 0;
    // the catenary y = a (cosh((x - D/2) / a) - cosh(D / 2a)) through both supports with that dip (a by bisection); a slope adds linearly
    let ca = D;
    if (dip > 0) { let lo = 1e-6 * D, hi = 1e6 * D; for (let i = 0; i < 200; i++) { const m = Math.sqrt(lo * hi); if (m * (Math.cosh(D / (2 * m)) - 1) > dip) lo = m; else hi = m; } ca = Math.sqrt(lo * hi); }
    const c0 = Math.cosh(D / (2 * ca));
    for (let i = 1; i <= n; i++) {
      const t = i / n, y = dip > 0 ? ca * (Math.cosh((t * D - D / 2) / ca) - c0) : 0;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + y, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}
/** A point and tangent at share t (0..1) of a polyline's length. */
export function alongLine(P, t) {
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]));
  const s = t * cum[cum.length - 1];
  let i = 0;
  while (i + 2 < P.length && cum[i + 1] < s) i++;
  const l = cum[i + 1] - cum[i] || 1, f = Math.max(0, Math.min(1, (s - cum[i]) / l)), d = [0, 1, 2].map((k) => (P[i + 1][k] - P[i][k]) / l);
  return { p: [0, 1, 2].map((k) => P[i][k] + (P[i + 1][k] - P[i][k]) * f), d };
}
/** The sheet outline of a rod / stack: the run drawn as a strip R wide either side. */
export function rodOutline(rs) {
  const out = [];
  for (const g of rs.segs) {
    const d = [g.b[0] - g.a[0], g.b[1] - g.a[1]], l = Math.hypot(...d) || 1, n = [-d[1] / l, d[0] / l];
    out.push([g.a, g.b, n, Math.max(g.r, g.r2 ?? 0)]);
  }
  const g0 = out[0], gl = out[out.length - 1], R = rs.R;
  const n = g0[2];
  return [[g0[0][0] - n[0] * R, g0[0][1] - n[1] * R], [gl[1][0] - n[0] * R, gl[1][1] - n[1] * R], [gl[1][0] + n[0] * R, gl[1][1] + n[1] * R], [g0[0][0] + n[0] * R, g0[0][1] + n[1] * R]];
}

// ---------- C. wrap shells ----------
const COVER = ['top', 'bottom', 'left', 'right'];
export function normWrap(w, where) {
  if (w === undefined || w === null) return null;
  if (!w || typeof w !== 'object' || typeof w.over !== 'string') throw new Error(`${where}: wrap must be {over:"<core path id>", t?, gap?, cover?:"top"|"bottom"|"left"|"right"|[..], edge?:"step"|"flat"|"chamfer", step?}`);
  const cover = [].concat(w.cover ?? ['top', 'left', 'right']);
  if (!cover.length || cover.some((c) => !COVER.includes(c))) throw new Error(`${where}: wrap cover must be one or more of top, bottom, left, right`);
  if (cover.length === 4) throw new Error(`${where}: wrap cover cannot be all four sides (a closed sleeve); use two wraps (e.g. top+left+right and bottom)`);
  for (const k of ['t', 'gap', 'step']) if (w[k] !== undefined && !(fin(w[k]) && w[k] >= 0)) throw new Error(`${where}: wrap ${k} must be >= 0 metres`);
  const edge = w.edge ?? 'step';
  if (!['step', 'flat', 'chamfer'].includes(edge)) throw new Error(`${where}: wrap edge must be "step" (a stepped rim), "flat" or "chamfer" (bevelled bends)`);
  const t = w.t ?? 0.003;
  if (!(t > 0)) throw new Error(`${where}: wrap t must be > 0 metres`);
  return { over: w.over, t, gap: w.gap ?? 0.0008, cover, edge, step: w.step ?? 2 * t };
}
/** The core's cross-section at u (absolute x, y): its section loft when it has one, else its depth x height box. */
function coreLoopAt(core, u) {
  if (core.sections) {
    const R = (core._rings ??= sectionRings(core).rings);
    if (u <= R[0].u) return R[0].loop;
    if (u >= R[R.length - 1].u) return R[R.length - 1].loop;
    let i = 0; while (i + 1 < R.length && R[i + 1].u < u) i++;
    const a = R[i], b = R[i + 1], t = (u - a.u) / Math.max(1e-12, b.u - a.u);
    return a.loop.map((q, k) => [q[0] + (b.loop[k][0] - q[0]) * t, q[1] + (b.loop[k][1] - q[1]) * t]);
  }
  const P = core.pts, us = P.map((q) => q[0]), u0 = Math.min(...us), u1 = Math.max(...us), L = u1 - u0;
  const s = spanAt(P, Math.min(u1 - L * 1e-6, Math.max(u0 + L * 1e-6, u)));
  if (!s) return null;
  return [[core.depth[0], s[0]], [core.depth[1], s[0]], [core.depth[1], s[1]], [core.depth[0], s[1]]];
}
/** A band round the covered sides of a counter-clockwise loop, from offset a to offset b outward. -> loop | null */
function bandOf(loop, cover, a, b, cham = 0) {
  const n = loop.length, side = [];
  for (let i = 0; i < n; i++) {
    const p = loop[i], q = loop[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = (q[1] - p[1]) / l, ny = -(q[0] - p[0]) / l;
    side.push((ny > 0.5 && cover.includes('top')) || (ny < -0.5 && cover.includes('bottom')) || (nx > 0.5 && cover.includes('right')) || (nx < -0.5 && cover.includes('left')));
  }
  if (!side.some(Boolean)) return null;
  let s0 = side.findIndex((c, i) => c && !side[(i + n - 1) % n]);
  if (s0 < 0) return null;
  const run = [];
  for (let k = 0; k < n && side[(s0 + k) % n]; k++) run.push((s0 + k) % n);
  if (run.length !== side.filter(Boolean).length) throw new Error('wrap: the covered sides are not next to each other (two separate strips); use two wraps');
  const idx = [...run, (run[run.length - 1] + 1) % n];
  const A = insetLoop2(loop, -a), B = insetLoop2(loop, -b);
  let outer = idx.map((k) => B[k]), inner = idx.map((k) => A[k]);
  if (cham > 0) { // bevelled bends: every inner corner of the outer face cut
    const o = [outer[0]];
    for (let k = 1; k + 1 < outer.length; k++) { const p = outer[k - 1], c = outer[k], q = outer[k + 1], lp = Math.hypot(p[0] - c[0], p[1] - c[1]), lq = Math.hypot(q[0] - c[0], q[1] - c[1]), d = Math.min(cham, 0.4 * lp, 0.4 * lq); o.push([c[0] + ((p[0] - c[0]) * d) / (lp || 1), c[1] + ((p[1] - c[1]) * d) / (lp || 1)], [c[0] + ((q[0] - c[0]) * d) / (lq || 1), c[1] + ((q[1] - c[1]) * d) / (lq || 1)]); }
    o.push(outer[outer.length - 1]);
    outer = o;
  }
  return [...inner, ...outer.reverse()];
}
/** The rings of a wrap shell from offset a to b over its core, along the wrap path's own outline (it is then trimmed by it). */
export function wrapRings(p, core, a, b, cham = 0) {
  const P = p.pts, us0 = P.map((q) => q[0]), w0 = Math.min(...us0), w1 = Math.max(...us0);
  const cu = core.pts.map((q) => q[0]), c0 = Math.max(w0, Math.min(...cu)), c1 = Math.min(w1, Math.max(...cu));
  if (!(c1 > c0)) throw new Error(`path "${p.id}": wrap over "${core.id}": the two do not overlap along the length`);
  const cr = core.sections ? (core._rings ??= sectionRings(core).rings).map((r) => r.u) : core.pts.map((q) => q[0]);
  const us = uniqSorted([c0, c1, ...cr.filter((u) => u > c0 && u < c1), ...P.map((q) => q[0]).filter((u) => u > c0 && u < c1)]);
  const rings = [];
  let n = -1;
  for (const u of us) {
    let loop = coreLoopAt(core, u);
    if (!loop) continue;
    if (area2(loop) < 0) loop = loop.slice().reverse();
    const band = bandOf(loop, p.wrap.cover, a, b, cham);
    if (!band) throw new Error(`path "${p.id}": wrap cover ${JSON.stringify(p.wrap.cover)} finds no side of "${core.id}" facing that way`);
    if (n >= 0 && band.length !== n) continue; // a station where the core's corners change: skipped (rare)
    n = band.length;
    rings.push({ u, loop: band });
  }
  if (rings.length < 2) throw new Error(`path "${p.id}": wrap over "${core.id}" found fewer than 2 stations`);
  return rings;
}

// ---------- C. frames and staged recesses (normalised) ----------
export function normFrame(f, where, holes) {
  if (f === undefined || f === null || f === false) return null;
  if (!f || typeof f !== 'object' || !fin(f.w) || !(f.w > 0)) throw new Error(`${where}: frame must be {w (outer rail width), inner_w?, inner?:[d0,d1]|t (inner rail depth), web?:t|0 (the plate between the rails; 0 = open), bevel?}`);
  if (!holes.length) throw new Error(`${where}: frame needs holes (the openings the inner rails go round); draw them in holes:[[..]]`);
  for (const k of ['inner_w', 'web', 'bevel']) if (f[k] !== undefined && !(fin(f[k]) && f[k] >= 0)) throw new Error(`${where}: frame ${k} must be >= 0 metres`);
  if (f.inner !== undefined && !(fin(f.inner) && f.inner > 0) && !(Array.isArray(f.inner) && f.inner.length === 2 && f.inner.every(fin) && f.inner[1] > f.inner[0])) throw new Error(`${where}: frame inner must be a thickness t (centred) or [d0, d1]`);
  return { w: f.w, inner_w: f.inner_w ?? f.w, inner: f.inner, web: f.web, bevel: f.bevel };
}
// X7: staged:true | {n?:2, steps?:[{inset?, depth?}], material?, tone?:0..1}: a step that leaves inset / depth out
// takes a default scaled to the part (inset 10 % of the outline's narrow side, depth 18 % of its thickness), so the
// stages read at viewing distance; tone darkens the floor (default 0.5 = 60 % of the part's colour, when any default is used, else 0)
export function normStaged(s, where) {
  if (s === undefined || s === null || s === false) return null;
  const o = s === true ? {} : s;
  const bad = () => new Error(`${where}: staged must be true or {steps?:[{inset?, depth?}, ..] (each stage pulled in by inset from the one before and sunk depth deeper, metres; left out = scaled to the part), n?:2, material?, tone?:0..1 (darker floor)}`);
  if (!o || typeof o !== 'object') throw bad();
  const n = o.n === undefined ? 2 : Number(o.n);
  if (!(Number.isInteger(n) && n >= 1 && n <= 6)) throw bad();
  const steps = o.steps ?? Array.from({ length: n }, () => ({}));
  if (!Array.isArray(steps) || !steps.length || steps.some((q) => !q || typeof q !== 'object' || (q.inset !== undefined && !(fin(q.inset) && q.inset >= 0)) || (q.depth !== undefined && !(fin(q.depth) && q.depth > 0)))) throw bad();
  const auto = steps.some((q) => q.inset === undefined || q.depth === undefined);
  if (o.tone !== undefined && !(fin(o.tone) && o.tone >= 0 && o.tone <= 1)) throw bad();
  const tone = o.tone ?? (auto ? 0.5 : 0);
  return { steps: steps.map((q) => ({ inset: q.inset ?? null, depth: q.depth ?? null })), material: o.material ?? null, ...(tone > 0 ? { tone } : {}) };
}
/** Stage loops of a staged recess: [{loop, depth (cumulative)}] from the outline (null loops dropped); t = the part's thickness (for default depths). */
export function stageLoops(pts, staged, t = null) {
  let ins = 0, dep = 0;
  const out = [];
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const q of pts) { lo = [Math.min(lo[0], q[0]), Math.min(lo[1], q[1])]; hi = [Math.max(hi[0], q[0]), Math.max(hi[1], q[1])]; }
  const narrow = Math.min(hi[0] - lo[0], hi[1] - lo[1]);
  for (const s0 of staged.steps) {
    const s = { inset: s0.inset ?? narrow * 0.1, depth: s0.depth ?? (t ?? 0.02) * 0.18 };
    ins += s.inset; dep += s.depth;
    const L = ins > 0 ? insetLoopSafe2(pts, ins) : pts.map((q) => q.slice());
    if (L.length < 3 || Math.abs(area2(L)) < Math.abs(area2(pts)) * 0.01 || Math.sign(area2(L)) !== Math.sign(area2(pts))) break;
    out.push({ loop: L, depth: dep });
  }
  return out;
}

// ---------- E. edge setting ----------
export function normEdge(e, where) {
  if (e === undefined || e === null) return null;
  if (fin(e)) e = { w: e };
  if (!e || typeof e !== 'object' || !fin(e.w) || e.w < 0 || (e.segments !== undefined && !(Number.isInteger(e.segments) && e.segments >= 1 && e.segments <= 6))) throw new Error(`${where}: edge must be {w (bevel width, metres), segments?:1..6 (1 = a flat chamfer, more = rounded)} or one width`);
  return { w: e.w, segments: e.segments ?? 1 };
}

// ---------- D. depth feedback ----------
const KIND = (p) => (p.rod ? 'rod' : p.stack ? 'stack' : p.wrap ? 'wrap' : p.frame ? 'frame' : p.sections ? 'loft' : p.revolve ? 'round' : p.profile || p.taper || p.fit ? 'shaped' : p.steps || p.round > 0 ? 'stepped' : 'slab');
function hull(points) {
  const P = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of P.slice().reverse()) { while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}
const solid = (p) => p.op === 'add' && !p.shaper;
/** The rings of a part for the depth views (lofts, wraps); null for plain parts. */
function partRings(p, views) {
  try {
    if (p.wrap) { const core = (views.side ?? []).find((q) => q.id === p.wrap.over && q.op === 'add'); return core ? wrapRings(p, core, p.wrap.gap, p.wrap.gap + p.wrap.t) : null; }
    if (p.sections) return (p._rings ??= sectionRings(p).rings);
  } catch { return null; }
  return null;
}
/**
 * Depth data of a view (side by default): per-part lateral extent, a generated top-view and front-view outline per
 * part (the depth strip a sheet can draw before any build), and the layering statistics.
 */
export function depthData(N, view = 'side') {
  const P = (N.views[view] ?? []).filter(solid);
  const parts = [], top = [], front = [];
  for (const p of P) {
    const R = partRings(p, N.views), b = bbox(p.pts);
    let x = p.depth.slice();
    if (R) { const xs = R.flatMap((r) => r.loop.map((q) => q[0])); x = [Math.min(...xs), Math.max(...xs)]; }
    parts.push({ id: p.id, kind: KIND(p), x: x.map(r4), w: r4(x[1] - x[0]), ...(p.mirror ? { mirror: true } : {}) });
    const tp = R ? [...R.map((r) => [r.u, Math.max(...r.loop.map((q) => q[0]))]), ...R.slice().reverse().map((r) => [r.u, Math.min(...r.loop.map((q) => q[0]))])] : [[b[0], x[0]], [b[2], x[0]], [b[2], x[1]], [b[0], x[1]]];
    const fp = R ? hull(R.flatMap((r) => r.loop)) : [[x[0], b[1]], [x[1], b[1]], [x[1], b[3]], [x[0], b[3]]];
    const rr = (Q) => Q.map((q) => q.map(r4));
    top.push({ id: p.id, pts: rr(tp) }); front.push({ id: p.id, pts: rr(fp) });
    if (p.mirror) { top.push({ id: `${p.id}_m`, pts: rr(tp.map(([u, d]) => [u, -d])) }); front.push({ id: `${p.id}_m`, pts: rr(fp.map(([d, v]) => [-d, v])) }); }
  }
  return { view, parts, top, front, layering: layering(P, N.views) };
}
/** The outer face |depth| of a part seen from the side at drawing point q (null when off the part). */
function outerFace(p, q, views) {
  if (!inside(q, p.pts) || (p.holes ?? []).some((h) => inside(q, h))) return null;
  const R = partRings(p, views);
  if (R) { // the ring nearest along u: its widest point at this height
    const r = R.reduce((a, c) => (Math.abs(c.u - q[0]) < Math.abs(a.u - q[0]) ? c : a)), L = r.loop;
    let f = null;
    for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; if ((a[1] - q[1]) * (b[1] - q[1]) > 0 || a[1] === b[1]) continue; const x = a[0] + ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]); f = Math.max(f ?? 0, Math.abs(x)); }
    return f;
  }
  const out = Math.max(Math.abs(p.depth[0]), Math.abs(p.depth[1]));
  if (p.frame) {
    const F = p.frame, mid = (p.depth[0] + p.depth[1]) / 2;
    if (p.holes.some((h) => inside(q, insetLoop2(h, -F.inner_w)))) return F.inner === undefined ? out : fin(F.inner) ? Math.abs(mid) + F.inner / 2 : Math.max(Math.abs(F.inner[0]), Math.abs(F.inner[1]));
    if (!inside(q, insetLoop2(p.pts, F.w))) return out;
    const web = F.web ?? 0.5 * (p.depth[1] - p.depth[0]);
    return web > 0 ? Math.abs(mid) + web / 2 : null;
  }
  if (p.staged) { let f = out; for (const s of stageLoops(p.pts, p.staged, p.depth[1] - p.depth[0])) if (inside(q, s.loop)) f = out - s.depth; return f > 0 ? f : null; }
  if (p.steps) { let f = out, ins = 0; for (const s of p.steps) { ins += s.inset; if (inside(q, insetLoop2(p.pts, ins))) f += s.rise ?? (p.depth[1] - p.depth[0]) * 0.12; } return f; }
  return out;
}
/**
 * Layering of a view: an 8 x 3 grid of regions over the parts; in each, the visible outer face sampled at 4 x 4
 * points (the front-most part there); distinct planes (0.5 mm apart) per region. A flat build has one almost everywhere.
 */
export function layering(P0, views) {
  // X2: a ground / mat under the object (ground:true, or a thin part covering most of the drawing) is left out, and
  // with several groups each is measured on its own (the reply takes the mean; groups lists each)
  const B0 = P0.map((p) => bbox(p.pts)), all = B0.length ? (Math.max(...B0.map((b) => b[2])) - Math.min(...B0.map((b) => b[0]))) * (Math.max(...B0.map((b) => b[3])) - Math.min(...B0.map((b) => b[1]))) : 0;
  const isGround = (p) => p.ground === true || (P0.length > 1 && p.depth[1] - p.depth[0] <= 0.012 && Math.abs(area2(p.pts)) > 0.5 * all);
  const ground = P0.filter(isGround).map((p) => p.id), P = ground.length ? P0.filter((p) => !isGround(p)) : P0;
  const groups = [...new Set(P.map((p) => p.group ?? null))];
  if (groups.length > 1) {
    const per = Object.fromEntries(groups.map((g) => [g ?? '(no group)', layering1(P.filter((p) => (p.group ?? null) === g), views)]));
    const L = Object.values(per), reg = L.reduce((s, x) => s + x.regions, 0);
    return { regions: reg, planes_avg: Math.round((L.reduce((s, x) => s + x.planes_avg * x.regions, 0) / (reg || 1)) * 10) / 10, flat_regions: L.reduce((s, x) => s + x.flat_regions, 0), groups: Object.fromEntries(Object.entries(per).map(([k, x]) => [k, x.planes_avg])), ...(ground.length ? { ground } : {}) };
  }
  return { ...layering1(P, views), ...(ground.length ? { ground } : {}) };
}
function layering1(P, views) {
  if (!P.length) return { regions: 0, planes_avg: 0, flat_regions: 0 };
  const B = P.map((p) => bbox(p.pts)), lo = [Math.min(...B.map((b) => b[0])), Math.min(...B.map((b) => b[1]))], hi = [Math.max(...B.map((b) => b[2])), Math.max(...B.map((b) => b[3]))];
  const counts = [], du = (hi[0] - lo[0]) / 8, dv = (hi[1] - lo[1]) / 3;
  for (let i = 0; i < 8; i++) for (let j = 0; j < 3; j++) {
    const faces = new Set();
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const q = [lo[0] + du * (i + (a + 0.5) / 4), lo[1] + dv * (j + (b + 0.5) / 4)];
      let f = null;
      for (let k = 0; k < P.length; k++) { if (q[0] < B[k][0] || q[0] > B[k][2] || q[1] < B[k][1] || q[1] > B[k][3]) continue; const x = outerFace(P[k], q, views); if (x !== null) f = Math.max(f ?? 0, x); }
      if (f !== null) faces.add(Math.round(f * 2000)); // 0.5 mm planes
    }
    if (faces.size) counts.push(faces.size);
  }
  const avg = counts.reduce((s, c) => s + c, 0) / (counts.length || 1);
  return { regions: counts.length, planes_avg: Math.round(avg * 10) / 10, flat_regions: counts.filter((c) => c <= 1).length };
}
/**
 * Depth review warnings: wide constant-depth slabs, parts hidden inside others, coplanar faces that z-fight, and
 * same-material neighbours with no visible gap. -> [string] (each names the part and the fix).
 */
export function depthReview(N, view = 'side', { slab = 0.03 } = {}) {
  const P = (N.views[view] ?? []).filter(solid), out = [];
  for (const p of P) {
    const t = p.depth[1] - p.depth[0], k = KIND(p);
    if (k === 'slab' && t > slab && Math.abs(area2(p.pts)) > t * t) out.push(`"${p.id}": a ${r4(t)} m constant-depth slab; give it sections (or profile / wrap / steps) or split it into layers at different depths`);
  }
  const ins = (p, q) => p.pts.every((pt) => inside(pt, q.pts) || q.pts.some((z) => Math.hypot(z[0] - pt[0], z[1] - pt[1]) < 1e-9)) && !(q.holes ?? []).some((h) => p.pts.some((pt) => inside(pt, h)));
  const ov = (a, b, e = -1e-9) => { const A = bbox(a.pts), B = bbox(b.pts); return A[0] < B[2] + e && B[0] < A[2] + e && A[1] < B[3] + e && B[1] < A[3] + e; };
  const eq = (a, b) => Math.abs(a - b) < 2e-5;
  for (let i = 0; i < P.length; i++) for (let j = 0; j < P.length; j++) {
    if (i === j || out.length > 24) continue;
    const p = P[i], q = P[j];
    if (!ov(p, q, 1e-7)) continue; // touching counts (no gap); overlap is checked below
    const glass = /glass/.test(String(q.material));
    if (!glass && !q.revolve && !p.revolve && !q.sections && !q.wrap && KIND(q) !== 'frame' && ins(p, q) && p.depth[0] >= q.depth[0] - 1e-6 && p.depth[1] <= q.depth[1] + 1e-6 && !(eq(p.depth[0], q.depth[0]) && eq(p.depth[1], q.depth[1]) && i < j)) { out.push(`"${p.id}" is hidden inside "${q.id}" (inside its outline and its depth ${JSON.stringify(q.depth.map(r4))}); give it a larger depth or a cut window`); continue; }
    if (j < i) continue;
    const same = [0, 1].some((s) => eq(p.depth[s], q.depth[s]) && Math.abs(p.depth[s]) > 1e-9);
    if (!same || p.revolve || q.revolve) continue;
    if (p.material !== q.material && ov(p, q)) out.push(`"${p.id}" and "${q.id}" overlap with a coplanar face (x = ${r4(eq(p.depth[1], q.depth[1]) ? p.depth[1] : p.depth[0])} m): it will flicker (z-fight); move one by >= 0.0005 m`);
    else if (p.material === q.material && !p.gap && !q.gap) out.push(`"${p.id}" and "${q.id}" (same material) meet at the same depth with no gap: they read as one piece; add gap:0.001, a step, or a different depth`);
  }
  return out.slice(0, 16);
}
