// Outline builders: extrude (canvas alpha mask), loft cross-sections and shape (custom 2D outline
// extruded or lofted; loft alias in registry.js) (moved from model3d.js).
import { triangulateShape, area2 } from '../poly2d.js';
import { sub, cross, dot, len, norm } from './math.js';
import { Mesh } from './mesh.js';
import { num, pos, canvasPivot, imageRef } from './args.js';
import { uvFace, faceTexer, prism, voxelMesh } from './faces.js';

/** Extrude an image: alpha-mask quads front/back + silhouette walls (edge texel colours). depth_map / mode voxel = relief. */
function extrude(a, ctx) {
  const tex = ctx.tex(imageRef(a));
  const { width: W, height: H, data } = tex;
  const thr = Number(a.alpha_threshold ?? 128);
  const solid = (x, y) => x >= 0 && y >= 0 && x < W && y < H && data[(y * W + x) * 4 + 3] >= thr;
  const D = pos(a.depth, 4, 'depth');
  const [px, py] = canvasPivot(a) || tex.pivot || [W / 2, H];
  const zb = a.center === false ? 0 : -D / 2;
  const m = new Mesh();
  const uvOf = (p) => [(p[0] + px) / W, (py - p[1]) / H];
  const rect = (i0, i1, j0, j1) => [i0 - px, i1 + 1 - px, py - j0, py - j1 - 1];
  const emit = (kind, P, n, c) => {
    let uv = P.map(uvOf);
    if (kind === 'wall') {
      const e = 1e-3;
      if (n[1]) uv = uv.map(([u]) => [Math.min((c.i1 + 1 - e) / W, Math.max((c.i0 + e) / W, u)), (c.j0 + 0.5) / H]);
      else uv = uv.map(([, v]) => [(c.i0 + 0.5) / W, Math.min((c.j1 + 1 - e) / H, Math.max((c.j0 + e) / H, v))]);
    }
    m.face(tex, P, n, uv);
  };
  const voxel = a.depth_map || a.mode === 'voxel';
  let hs;
  if (a.depth_map) {
    const dm = ctx.tex(a.depth_map), minD = Math.max(0.25, Number(a.min_depth ?? 1));
    hs = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!solid(x, y)) continue;
      const dx = Math.min(dm.width - 1, Math.floor(((x + 0.5) * dm.width) / W)), dy = Math.min(dm.height - 1, Math.floor(((y + 0.5) * dm.height) / H));
      const p = (dy * dm.width + dx) * 4;
      let l = dm.data[p + 3] ? (0.2126 * dm.data[p] + 0.7152 * dm.data[p + 1] + 0.0722 * dm.data[p + 2]) / 255 : 0;
      if (a.invert) l = 1 - l;
      const steps = a.levels ? Math.max(1, Number(a.levels)) : D;
      hs[y * W + x] = Math.max(minD, (Math.round(l * steps) / steps) * D);
    }
  }
  const h = (i, j) => (hs ? hs[j * W + i] : solid(i, j) ? D : 0);
  voxelMesh(W, H, h, rect, zb, emit, !!voxel);
  if (!voxel) {
    let x0 = W, x1 = -1, y0 = H, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (solid(x, y)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    if (x1 < 0) throw new Error(`canvas "${tex.canvas || tex.key}" has no opaque pixels to extrude`);
    for (const [z, n] of [[zb + D, [0, 0, 1]], [zb, [0, 0, -1]]]) {
      const P = [[x0 - px, py - y0, z], [x1 + 1 - px, py - y0, z], [x1 + 1 - px, py - y1 - 1, z], [x0 - px, py - y1 - 1, z]];
      m.face(tex, P, n, P.map(uvOf));
    }
  }
  return m;
}

/**
 * Loft: a 2D outline extruded from z0 to z1 while its cross-section is scaled (and shifted) from
 * the z0 outline to the z1 outline, about `about` (2D). Caps reuse one triangulation; walls are
 * split into two triangles each (non-uniform scaling bends the quads).
 */
function loftPoly(m, poly, z0, z1, ft, tile, end, start = { s: [1, 1], t: [0, 0] }, about = [0, 0]) {
  let pts = poly.map((p) => [Number(p[0]), Number(p[1])]);
  pts = pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  if (area2(pts) < 0) pts = pts.reverse();
  const mode = tile ? 1 : 0;
  const { pts: cp, tris } = triangulateShape({ outer: pts, holes: [] });
  const at = (p, e, z) => [about[0] + (p[0] - about[0]) * e.s[0] + e.t[0], about[1] + (p[1] - about[1]) * e.s[1] + e.t[1], z];
  for (const [z, n, e] of [[z1, [0, 0, 1], end], [z0, [0, 0, -1], start]]) {
    if (e.s[0] * e.s[1] === 0) continue; // collapsed to a line / point: no cap
    const P = cp.map((p) => at(p, e, z)), t = ft(n);
    m.polygon(t, P, n, uvFace(P, n, t, tile), tris, mode);
  }
  const ctr = [0, 0, (z0 + z1) / 2];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const A1 = at(a, end, z1), B1 = at(b, end, z1), B0 = at(b, start, z0), A0 = at(a, start, z0);
    const out = norm([b[1] - a[1], -(b[0] - a[0]), 0]); // outward in 2D (CCW outline)
    for (const T of [[A1, B1, B0], [A1, B0, A0]]) {
      let n = cross(sub(T[1], T[0]), sub(T[2], T[0]));
      if (len(n) < 1e-9) continue;
      n = norm(n);
      if (dot(n, out) < 0 && Math.abs(dot(n, out)) > 1e-9) n = n.map((v) => -v);
      else if (Math.abs(dot(n, out)) <= 1e-9 && dot(sub(T[0], ctr), n) < 0) n = n.map((v) => -v);
      const t = ft(n);
      m.face(t, T, n, uvFace(T, n, t, tile), null, mode);
    }
  }
  return m;
}

// shape planes: local outline (a, b) + extrusion e -> world (all proper rotations, outward normals kept)
const SHAPE_PLANES = {
  xy: { fp: (p) => p, z: (d) => [-d / 2, d / 2] }, // outline in x,y; depth along z (centred)
  xz: { fp: (p) => [p[0], p[2], -p[1]], pre: ([x, z]) => [Number(x), -Number(z)], z: (d) => [0, d] }, // floor outline x,z; height up y from 0
  zy: { fp: (p) => [-p[2], p[1], p[0]], z: (d) => [-d / 2, d / 2] }, // side profile z,y; thickness along x (centred)
};
/**
 * Custom outline extruded: points [[x,y],...] px; plane "xy" (wall-like), "xz" (floor-like) or
 * "zy" (side profile [z,y], extruded along x). scale_end:[sx,sy] (and shift_end) = loft: the far
 * cross-section (xy: front +z, xz: top, zy: -x side) is scaled about `about` (default the outline's
 * bbox centre), e.g. a hull that narrows toward the nose.
 */
function shape(a, ctx) {
  if (!Array.isArray(a.points) || a.points.length < 3) throw new Error('shape needs points: [[x,y], ...] (3+ points, px)');
  const plane = a.plane ?? 'xy';
  const P = SHAPE_PLANES[plane];
  if (!P) throw new Error(`shape plane must be "xy" (outline x,y; depth z), "xz" (outline x,z; height y) or "zy" (outline z,y; thickness x), got ${JSON.stringify(plane)}`);
  const d = pos(a.d, 8, 'd'), ft = faceTexer(a, ctx), tile = a.tile !== false;
  const pts = a.points.map((p) => (P.pre ? P.pre(p) : [Number(p[0]), Number(p[1])]));
  if (pts.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) throw new Error('shape points must be [[x,y], ...] numbers');
  const [z0, z1] = P.z(d);
  const loft = a.scale_end !== undefined || a.shift_end !== undefined;
  const local = new Mesh();
  // textures are picked on world normals
  const fl = (nl) => ft(P.fp(nl));
  if (!loft) prism(local, pts, z0, z1, fl, tile);
  else {
    const s = [].concat(a.scale_end ?? 1, a.scale_end ?? 1).slice(0, 2).map((v) => num(v, 1, 'scale_end'));
    if (s.some((v) => v < 0)) throw new Error('scale_end must be >= 0');
    let sh = a.shift_end ? [num(a.shift_end[0], 0, 'shift_end'), num(a.shift_end[1], 0, 'shift_end')] : [0, 0];
    if (P.pre) sh = P.pre(sh);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const about = a.about ? (P.pre ? P.pre(a.about) : a.about.map(Number)) : [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    loftPoly(local, pts, z0, z1, fl, tile, { s, t: sh }, undefined, about);
  }
  return local.map(P.fp, P.fp);
}

export { extrude, loftPoly, shape };
