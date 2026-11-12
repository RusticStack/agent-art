// Low-level face emitters: UV helpers, per-direction texturing, box / hexahedron / bevel / inset
// boxes, prisms and the greedy voxel mesher (moved from model3d.js).
import { triangulateShape, area2 } from '../poly2d.js';
import { faceBasis } from '../ctm.js';
import { add, sub, dot, len, norm } from './math.js';
import { num } from './args.js';
import { curTexelScale } from './style.js';

// ---------- UV helpers ----------
const tileBasis = faceBasis;
/** UVs for a flat face: tile = world-size repeat (1 texel = 1 px; smooth: texel_density / 32 per unit), else fit the face 0..1. */
export function uvFace(P, n, tex, tile = true) {
  const { t, b } = tileBasis(n);
  const st = P.map((p) => [dot(p, t), -dot(p, b)]);
  if (tile) { const ts = curTexelScale(); return st.map(([s, q]) => [(s * ts) / tex.width, (q * ts) / tex.height]); }
  const s0 = Math.min(...st.map((v) => v[0])), s1 = Math.max(...st.map((v) => v[0]));
  const q0 = Math.min(...st.map((v) => v[1])), q1 = Math.max(...st.map((v) => v[1]));
  return st.map(([s, q]) => [(s - s0) / (s1 - s0 || 1), (q - q0) / (q1 - q0 || 1)]);
}

const ROLE = (n) => (n[1] > 0.7 ? 'top' : n[1] < -0.7 ? 'bottom' : Math.abs(n[0]) > Math.abs(n[2]) ? (n[0] > 0 ? 'right' : 'left') : n[2] > 0 ? 'front' : 'back');
/**
 * Texture per face direction: faces:{top,bottom,front,back,left,right} or the same keys on the
 * part, then cap (top+bottom) / side (every vertical face), then texture, then color.
 */
export function faceTexer(a, ctx, defColor = '#8a8a94', extra = {}) {
  const f = { ...(a.faces || {}), ...extra };
  const get = (k) => f[k] ?? a[k];
  const cache = new Map();
  return (n) => {
    const role = ROLE(n);
    if (cache.has(role)) return cache.get(role);
    const chain = role === 'top' || role === 'bottom' ? [role, 'cap'] : [role, 'side'];
    let ref = null;
    for (const k of chain) if (get(k) != null) { ref = get(k); break; }
    const t = ctx.tex(ref ?? a.texture ?? a.color ?? defColor);
    cache.set(role, t);
    return t;
  };
}

/** Axis-aligned box faces [min,max] with per-direction textures. */
export function boxFaces(m, min, max, ft, tile = true) {
  const [x0, y0, z0] = min, [x1, y1, z1] = max;
  const F = [
    [[0, 0, 1], [[x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1]]],
    [[0, 0, -1], [[x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0]]],
    [[1, 0, 0], [[x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1]]],
    [[-1, 0, 0], [[x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0]]],
    [[0, 1, 0], [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]],
    [[0, -1, 0], [[x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0]]],
  ];
  for (const [n, P] of F) { const t = ft(n); m.face(t, P, n, uvFace(P, n, t, tile), null, tile ? 1 : 0); }
}

/** Newell normal of a polygon (robust for quads with a collapsed edge). */
function polyNormal(P) {
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]);
  }
  return n;
}
/**
 * Convex hexahedron from 8 corners (bottom x0z0,x1z0,x1z1,x0z1 then the same on top; y may differ
 * per corner): wedges and tapered boxes. Normals point away from the centroid; collapsed faces
 * (a ridge top) drop out.
 */
function hexaFaces(m, C, ft, tile = true) {
  const c = C.reduce(add).map((v) => v / 8);
  const F = [[3, 2, 6, 7], [1, 0, 4, 5], [2, 1, 5, 6], [0, 3, 7, 4], [4, 5, 6, 7], [0, 1, 2, 3]];
  for (const q of F) {
    const P = q.map((i) => C[i]);
    let n = polyNormal(P);
    if (len(n) < 1e-9) continue;
    n = norm(n);
    const fc = P.reduce(add).map((v) => v / 4);
    if (dot(sub(fc, c), n) < 0) n = n.map((v) => -v);
    const t = ft(n);
    m.face(t, P, n, uvFace(P, n, t, tile), null, tile ? 1 : 0);
  }
}

/** Box with chamfered edges and corners (bevel px): 6 faces + 12 edge strips + 8 corner triangles. */
function bevelBoxFaces(m, min, max, e, ft, tile = true) {
  const c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2), h = [0, 1, 2].map((k) => (max[k] - min[k]) / 2);
  const mode = tile ? 1 : 0;
  const pt = (v) => add(c, v);
  const emit = (P, n) => { const t = ft(n); return m.face(t, P, n, uvFace(P, n, t, tile), n, mode); };
  for (let k = 0; k < 3; k++) for (const s of [-1, 1]) {
    const i = (k + 1) % 3, j = (k + 2) % 3, P = [];
    for (const [si, sj] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const v = [0, 0, 0]; v[k] = s * h[k]; v[i] = si * (h[i] - e); v[j] = sj * (h[j] - e); P.push(pt(v)); }
    const n = [0, 0, 0]; n[k] = s;
    emit(P, n);
  }
  for (let l = 0; l < 3; l++) for (const si of [-1, 1]) for (const sj of [-1, 1]) {
    const i = (l + 1) % 3, j = (l + 2) % 3;
    const at = (ai, aj, sl) => { const v = [0, 0, 0]; v[i] = si * ai; v[j] = sj * aj; v[l] = sl * (h[l] - e); return pt(v); };
    const P = [at(h[i], h[j] - e, -1), at(h[i], h[j] - e, 1), at(h[i] - e, h[j], 1), at(h[i] - e, h[j], -1)];
    const n = [0, 0, 0]; n[i] = si; n[j] = sj;
    emit(P, norm(n)).edge = true;
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const S = [sx, sy, sz];
    const P = [0, 1, 2].map((k) => pt(S.map((s, q) => s * (q === k ? h[q] : h[q] - e))));
    emit(P, norm(S)).edge = true;
  }
}

const FACE_NAMES = ['front', 'back', 'right', 'left', 'top', 'bottom'];
/** Face frame of an axis-aligned box: top-left corner (as seen from outside), right + down unit vectors, size, outward normal. */
function boxFaceFrame(face, w, h, d, y0 = 0) {
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2, y1 = y0 + h;
  const F = {
    front: [[x0, y1, z1], [1, 0, 0], [0, -1, 0], w, h, [0, 0, 1]],
    back: [[x1, y1, z0], [-1, 0, 0], [0, -1, 0], w, h, [0, 0, -1]],
    right: [[x1, y1, z1], [0, 0, -1], [0, -1, 0], d, h, [1, 0, 0]],
    left: [[x0, y1, z0], [0, 0, 1], [0, -1, 0], d, h, [-1, 0, 0]],
    top: [[x0, y1, z0], [1, 0, 0], [0, 0, 1], w, d, [0, 1, 0]],
    bottom: [[x0, y0, z1], [1, 0, 0], [0, 0, -1], w, d, [0, -1, 0]],
  }[face];
  if (!F) throw new Error(`inset face must be one of ${FACE_NAMES.join('|')} (got ${JSON.stringify(face)})`);
  const [o, r, dn, fw, fh, n] = F;
  return { at: (u, v, k = 0) => [o[0] + r[0] * u + dn[0] * v - n[0] * k, o[1] + r[1] * u + dn[1] * v - n[1] * k, o[2] + r[2] * u + dn[2] * v - n[2] * k], r, dn, fw, fh, n, thick: face === 'front' || face === 'back' ? d : face === 'left' || face === 'right' ? w : h };
}
function normInsets(a) {
  const list = [].concat(a.insets ?? []);
  if (a.type === 'inset' || a.rect) list.push({ face: a.face, rect: a.rect, depth: a.depth, texture: a.panel ?? a.inset_texture, side: a.inset_side, tile: a.panel_tile });
  return list.map((s, k) => {
    if (!s || typeof s !== 'object') throw new Error(`insets[${k}] must be {face, rect:[u,v,w,h], depth, texture?}`);
    const r = s.rect;
    // chamfer (opt-in): a recess rim cut at 45 degrees this deep, so the rim reads bevelled, not razor sharp
    const ch = s.chamfer === undefined || s.chamfer === null ? {} : { chamfer: num(s.chamfer, 0, 'chamfer') };
    if (ch.chamfer !== undefined && !(ch.chamfer >= 0)) throw new Error('inset chamfer must be >= 0 (the rim chamfer of a recess)');
    if (r === undefined || r === null) return { face: s.face ?? 'front', rect: null, depth: num(s.depth, 2, 'depth'), texture: s.texture, side: s.side, tile: s.tile, ...ch };
    if (!Array.isArray(r) || r.length !== 4 || r.some((v) => !Number.isFinite(Number(v)))) throw new Error(`inset rect must be [u,v,w,h] px on the face (top-left as seen from outside), got ${JSON.stringify(r)}`);
    const depth = num(s.depth, 2, 'depth');
    if (!depth) throw new Error('inset depth must be non-zero (> 0 recess, < 0 raised panel)');
    return { face: s.face ?? 'front', rect: r.map(Number), depth, texture: s.texture, side: s.side, tile: s.tile, ...ch };
  });
}
/**
 * Box with recessed (depth > 0) or raised (depth < 0) rectangular panels on its faces: the face
 * gets a hole per recess, plus 4 inner walls and a floor (no CSG). Raised panels are closed boxes
 * standing on the face.
 */
function insetBoxFaces(m, w, h, d, y0, ft, insets, ctx, tile = true, margin = 0, only = null) {
  const mode = tile ? 1 : 0;
  const byFace = new Map();
  for (const s of insets) {
    const fr = boxFaceFrame(s.face, w, h, d, y0);
    if (!s.rect) s.rect = [fr.fw / 4, fr.fh / 4, fr.fw / 2, fr.fh / 2]; // default: centred, half the face
    const [u, v, pw, ph] = s.rect;
    if (!s.depth) throw new Error('inset depth must be non-zero (> 0 recess, < 0 raised panel)');
    if (pw <= 0 || ph <= 0 || u < 0 || v < 0 || u + pw > fr.fw + 1e-6 || v + ph > fr.fh + 1e-6) throw new Error(`inset rect [${s.rect}] must lie inside the ${s.face} face (${fr.fw}x${fr.fh} px)`);
    if (s.depth > 0 && s.depth >= fr.thick) throw new Error(`inset depth ${s.depth} must be less than the box thickness ${fr.thick} behind the ${s.face} face`);
    if (!byFace.has(s.face)) byFace.set(s.face, []);
    byFace.get(s.face).push(s);
  }
  // margin / only (P1.2 bevels): fill only these faces, inside a border of margin px (the bevel owns the rest)
  const m0 = margin, mu = (fr) => fr.fw - margin, mv = (fr) => fr.fh - margin;
  for (const face of FACE_NAMES) {
    if (only && !only.has(face)) continue;
    const fr = boxFaceFrame(face, w, h, d, y0), list = byFace.get(face) || [], t = ft(fr.n);
    // face minus the recess holes: split on every hole edge, keep the cells outside the holes and
    // greedy-merge them into rectangles (holes may touch the face border or each other)
    const cham = (s) => (s.depth > 0 && s.chamfer > 0 ? Math.min(s.chamfer, 0.9 * s.depth, 0.45 * Math.min(s.rect[2], s.rect[3])) : 0);
    const holes = list.filter((s) => s.depth > 0).map((s) => { const c = cham(s), [u, v, pw, ph] = s.rect; return [u - c, v - c, pw + 2 * c, ph + 2 * c]; });
    if (!holes.length) {
      const P = [fr.at(m0, m0), fr.at(mu(fr), m0), fr.at(mu(fr), mv(fr)), fr.at(m0, mv(fr))];
      m.face(t, P, fr.n, uvFace(P, fr.n, t, tile), null, mode);
    } else {
      const cuts = (vals, max) => [...new Set([m0, max, ...vals].map((x) => Math.max(m0, Math.min(max, x))))].sort((x, y) => x - y);
      const us = cuts(holes.flatMap(([u, , pw]) => [u, u + pw]), mu(fr)), vs = cuts(holes.flatMap(([, v, , ph]) => [v, v + ph]), mv(fr));
      const inHole = (cu, cv) => holes.some(([u, v, pw, ph]) => cu > u && cu < u + pw && cv > v && cv < v + ph);
      greedy(us.length - 1, vs.length - 1, (i, j) => (inHole((us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2) ? 0 : 1), (i0, i1, j0, j1) => {
        const P = [fr.at(us[i0], vs[j0]), fr.at(us[i1 + 1], vs[j0]), fr.at(us[i1 + 1], vs[j1 + 1]), fr.at(us[i0], vs[j1 + 1])];
        m.face(t, P, fr.n, uvFace(P, fr.n, t, tile), null, mode);
      });
    }
    for (const s of list) {
      const [u, v, pw, ph] = s.rect, k = s.depth;
      const pt = s.texture != null ? ctx.tex(s.texture) : t, st = s.side != null ? ctx.tex(s.side) : s.texture != null ? pt : t;
      const ptile = s.tile ?? (s.texture == null ? tile : false);
      // panel floor (recess) or panel top (raised): faces outward
      const F = [fr.at(u, v, k), fr.at(u + pw, v, k), fr.at(u + pw, v + ph, k), fr.at(u, v + ph, k)];
      m.face(pt, F, fr.n, ptile ? uvFace(F, fr.n, pt, true) : [[0, 0], [1, 0], [1, 1], [0, 1]], null, ptile ? 1 : 0);
      if (k < 0) { const B = [fr.at(u, v, 0), fr.at(u, v + ph, 0), fr.at(u + pw, v + ph, 0), fr.at(u + pw, v, 0)], nb = fr.n.map((x) => -x); m.face(t, B, nb, uvFace(B, nb, t, tile), null, mode); }
      // walls: recess walls face the panel centre, raised walls face away from it
      const sg = k > 0 ? -1 : 1, c = cham(s);
      const edges = [[[u, v], [u + pw, v], fr.dn.map((x) => -x), [-1, -1], [1, -1]], [[u + pw, v], [u + pw, v + ph], fr.r, [1, -1], [1, 1]], [[u + pw, v + ph], [u, v + ph], fr.dn, [1, 1], [-1, 1]], [[u, v + ph], [u, v], fr.r.map((x) => -x), [-1, 1], [-1, -1]]];
      for (const [[ua, va], [ub, vb], out, ga, gb] of edges) {
        if (c > 0) { // the chamfered rim: from the grown rect on the face down to the rect at depth c
          const R = [fr.at(ua + ga[0] * c, va + ga[1] * c, 0), fr.at(ub + gb[0] * c, vb + gb[1] * c, 0), fr.at(ub, vb, c), fr.at(ua, va, c)];
          const nc = [0, 1, 2].map((q) => fr.n[q] - out[q]), l = Math.hypot(...nc), ncu = nc.map((x) => x / l);
          m.face(st, R, ncu, uvFace(R, ncu, st, true), null, 1).edge = true;
        }
        const W = [fr.at(ua, va, c), fr.at(ub, vb, c), fr.at(ub, vb, k), fr.at(ua, va, k)], n = out.map((x) => x * sg);
        m.face(st, W, n, uvFace(W, n, st, true), null, 1).edge = true;
      }
    }
  }
}

/** Extrude 2D shapes ({outer CCW, holes CW} or a bare polygon) from z0 to z1: caps + a wall per loop edge. */
function prismShapes(m, shapes, z0, z1, ft, tile = true) {
  const mode = tile ? 1 : 0;
  for (const sh of shapes) {
    const { pts, tris } = triangulateShape(sh);
    for (const [z, n] of [[z1, [0, 0, 1]], [z0, [0, 0, -1]]]) {
      const P = pts.map(([x, y]) => [x, y, z]), t = ft(n);
      m.polygon(t, P, n, uvFace(P, n, t, tile), tris, mode);
    }
    for (const loop of [sh.outer, ...sh.holes]) for (let i = 0; i < loop.length; i++) {
      const a = loop[i], b = loop[(i + 1) % loop.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) continue;
      const n = norm([b[1] - a[1], -(b[0] - a[0]), 0]);
      const P = [[a[0], a[1], z1], [b[0], b[1], z1], [b[0], b[1], z0], [a[0], a[1], z0]];
      const t = ft(n);
      m.face(t, P, n, uvFace(P, n, t, tile), null, mode);
    }
  }
  return m;
}
function prism(m, poly, z0, z1, ft, tile = true) {
  let pts = poly.map((p) => [Number(p[0]), Number(p[1])]);
  pts = pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  if (area2(pts) < 0) pts = pts.reverse();
  return prismShapes(m, [{ outer: pts, holes: [] }], z0, z1, ft, tile);
}

// ---------- voxel / heightfield mesher (sprites, and style:"voxel" ruins) ----------
function greedy(ni, nj, val, emit) {
  const seen = new Uint8Array(ni * nj);
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
    const v = val(i, j);
    if (!v || seen[j * ni + i]) continue;
    let w = 1;
    while (i + w < ni && !seen[j * ni + i + w] && val(i + w, j) === v) w++;
    let h = 1;
    grow: while (j + h < nj) {
      for (let k = 0; k < w; k++) if (seen[(j + h) * ni + i + k] || val(i + k, j + h) !== v) break grow;
      h++;
    }
    for (let y = 0; y < h; y++) for (let k = 0; k < w; k++) seen[(j + y) * ni + i + k] = 1;
    emit(i, i + w - 1, j, j + h - 1, v);
  }
}
/**
 * Closed voxel columns over an ni x nj grid (j grows downward). h(i,j) = thickness (0 = empty)
 * from z = zb. rect(i0,i1,j0,j1) -> [xLeft, xRight, yTop, yBottom]. Greedy-merged caps
 * (caps=false skips them) and side walls merged into runs. emit(kind, P, n, cells).
 */
function voxelMesh(ni, nj, h, rect, zb, emit, caps = true) {
  const H = (i, j) => (i < 0 || j < 0 || i >= ni || j >= nj ? 0 : h(i, j));
  if (caps) {
    greedy(ni, nj, H, (i0, i1, j0, j1, t) => {
      const [xl, xr, yt, yb] = rect(i0, i1, j0, j1), z = zb + t;
      emit('front', [[xl, yt, z], [xr, yt, z], [xr, yb, z], [xl, yb, z]], [0, 0, 1], { i0, i1, j0, j1 });
    });
    greedy(ni, nj, (i, j) => (H(i, j) > 0 ? 1 : 0), (i0, i1, j0, j1) => {
      const [xl, xr, yt, yb] = rect(i0, i1, j0, j1);
      emit('back', [[xl, yt, zb], [xr, yt, zb], [xr, yb, zb], [xl, yb, zb]], [0, 0, -1], { i0, i1, j0, j1 });
    });
  }
  for (const dir of [-1, 1]) for (let j = 0; j < nj; j++) {
    for (let i = 0; i < ni;) {
      const ta = H(i, j), tb = H(i, j + dir);
      if (ta <= tb) { i++; continue; }
      let e = i + 1;
      while (e < ni && H(e, j) === ta && H(e, j + dir) === tb) e++;
      const [xl, xr, yt, yb] = rect(i, e - 1, j, j), y = dir < 0 ? yt : yb;
      emit('wall', [[xl, y, zb + tb], [xr, y, zb + tb], [xr, y, zb + ta], [xl, y, zb + ta]], [0, -dir, 0], { i0: i, i1: e - 1, j0: j, j1: j });
      i = e;
    }
  }
  for (const dir of [-1, 1]) for (let i = 0; i < ni; i++) {
    for (let j = 0; j < nj;) {
      const ta = H(i, j), tb = H(i + dir, j);
      if (ta <= tb) { j++; continue; }
      let e = j + 1;
      while (e < nj && H(i, e) === ta && H(i + dir, e) === tb) e++;
      const [xl, xr, yt, yb] = rect(i, i, j, e - 1), x = dir < 0 ? xl : xr;
      emit('wall', [[x, yt, zb + tb], [x, yb, zb + tb], [x, yb, zb + ta], [x, yt, zb + ta]], [dir, 0, 0], { i0: i, i1: i, j0: j, j1: e - 1 });
      j = e;
    }
  }
}

export { tileBasis, hexaFaces, bevelBoxFaces, FACE_NAMES, boxFaceFrame, normInsets, insetBoxFaces, prismShapes, prism, greedy, voxelMesh };
