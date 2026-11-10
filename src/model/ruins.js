// Ruins (broken edges, mask holes) as smooth outlines or voxel slabs (moved from model3d.js).
import { hash3 } from '../util.js';
import { contour, simplifyLoop, nestLoops } from '../poly2d.js';
import { uvFace, voxelMesh } from './faces.js';

// ---------- ruins: jagged tops/edges and holes ----------
function ruinOpts(a, PH, res, defEdges) {
  if (!a.broken) return null;
  const b = a.broken === true ? {} : a.broken;
  return { amount: Number(b.amount ?? Math.max(res * 2, Math.round(PH * 0.35))), step: Math.max(1, Number(b.step ?? Math.max(res, 4))), seed: Number(b.seed ?? 1), edges: b.edges || defEdges };
}
/** Piecewise-linear jagged drop along an edge: random knots every `step` px (sharp, not blocky). */
const jagLine = (r, edge) => (pos) => {
  const k = pos / r.step, i = Math.floor(k), t = k - i;
  const h = (j) => hash3(j, edge.charCodeAt(0) * 7 + edge.length, r.seed) * r.amount;
  return h(i) * (1 - t) + h(i + 1) * t;
};
/** Bilinear coverage (0..1) of a mask canvas stretched over a PW x PH plane (cy up). */
function maskSampler(mask, PW, PH) {
  const { width: mw, height: mh, data } = mask;
  const at = (x, y) => (x < 0 || y < 0 || x >= mw || y >= mh ? 0 : data[(y * mw + x) * 4 + 3] / 255);
  return (cx, cy) => {
    const u = (cx / PW) * mw - 0.5, v = ((PH - cy) / PH) * mh - 0.5;
    const x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
    const cl = (x, y) => at(Math.max(0, Math.min(mw - 1, x)), Math.max(0, Math.min(mh - 1, y)));
    return (cl(x0, y0) * (1 - fx) + cl(x0 + 1, y0) * fx) * (1 - fy) + (cl(x0, y0 + 1) * (1 - fx) + cl(x0 + 1, y0 + 1) * fx) * fy;
  };
}
/**
 * Smooth ruined outline: signed field = min(base shape, jagged edges, mask holes) -> marching
 * squares (sample step `res` px, default 1) -> Douglas-Peucker -> shapes with holes.
 * base(x, y): signed distance, x centred (-PW/2..PW/2), y up (0..PH).
 */
function ruinShapes(a, ctx, PW, PH, base, defEdges) {
  const g0 = Math.max(0.25, Number(a.res ?? 1));
  const r = ruinOpts(a, PH, 4, defEdges);
  const jag = r ? Object.fromEntries(['top', 'bottom', 'left', 'right'].map((e) => [e, jagLine(r, e)])) : null;
  const hole = a.holes ? maskSampler(ctx.tex(a.holes), PW, PH) : null;
  const texel = a.holes ? PW / ctx.tex(a.holes).width : 1;
  const f = (x, y) => {
    let v = base(x, y);
    if (r) {
      const e = r.edges, cx = x + PW / 2;
      if (e.includes('top')) v = Math.min(v, PH - jag.top(cx) - y);
      if (e.includes('bottom')) v = Math.min(v, y - jag.bottom(cx));
      if (e.includes('left')) v = Math.min(v, cx - jag.left(y));
      if (e.includes('right')) v = Math.min(v, PW - cx - jag.right(y));
    }
    if (hole) v = Math.min(v, (0.5 - hole(x + PW / 2, y)) * texel);
    return v;
  };
  let gx = PW / Math.max(1, Math.round(PW / g0)), gy = PH / Math.max(1, Math.round(PH / g0));
  while ((PW / gx + 3) * (PH / gy + 3) > 400000) { gx *= 2; gy *= 2; }
  const nx = Math.round(PW / gx) + 2, ny = Math.round(PH / gy) + 2;
  const tol = Number(a.simplify ?? 0.35 * Math.max(gx, gy));
  const loops = contour(f, -PW / 2 - gx, -gy, nx, ny, gx, gy).map((l) => dropCollinear(simplifyLoop(l, tol))).filter((l) => l.length >= 3);
  return nestLoops(loops);
}
/** Remove points lying on the line through their neighbours (they would leave T-junctions / slivers). */
function dropCollinear(loop) {
  let pts = loop, changed = true;
  while (changed && pts.length > 3) {
    changed = false;
    for (let i = 0; i < pts.length && pts.length > 3; i++) {
      const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      if (Math.abs(cr) < 1e-6 * Math.max(1, Math.hypot(c[0] - a[0], c[1] - a[1]))) { pts = pts.filter((_, k) => k !== i); changed = true; break; }
    }
  }
  return pts;
}
const rectSDF = (PW, PH) => (x, y) => Math.min(x + PW / 2, PW / 2 - x, y, PH - y);

/** Voxelised slab (style:"voxel"): PW x PH plane, thickness centred on z, cell size res. */
function slab(m, PW, PH, thick, res, solid, ft, place, placeN) {
  const ni = Math.ceil(PW / res), nj = Math.ceil(PH / res);
  const grid = new Uint8Array(ni * nj);
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
    const cx = Math.min(PW, (i + 0.5) * res), cy = PH - Math.min(PH, (j + 0.5) * res);
    grid[j * ni + i] = solid(cx, cy) ? 1 : 0;
  }
  const rect = (i0, i1, j0, j1) => [-PW / 2 + i0 * res, -PW / 2 + Math.min(PW, (i1 + 1) * res), PH - j0 * res, Math.max(0, PH - (j1 + 1) * res)];
  voxelMesh(ni, nj, (i, j) => (grid[j * ni + i] ? thick : 0), rect, -thick / 2, (kind, P, n) => {
    const P2 = P.map(place), n2 = placeN(n), t = ft(n2);
    m.face(t, P2, n2, uvFace(P2, n2, t, true), null, 1);
  });
}
function voxelSolid(a, ctx, PW, PH, res, base, defEdges) {
  const r = ruinOpts(a, PH, res, defEdges);
  const hole = a.holes ? maskSampler(ctx.tex(a.holes), PW, PH) : null;
  const q = (v) => Math.floor(v / res) * res;
  const drop = (edge, p) => q(hash3(Math.floor(p / r.step), edge.charCodeAt(0), r.seed) * r.amount);
  return (cx, cy) => {
    if (!base(cx, cy)) return false;
    if (r) {
      const e = r.edges;
      if (e.includes('top') && cy > PH - drop('top', cx)) return false;
      if (e.includes('bottom') && cy < drop('bottom', cx)) return false;
      if (e.includes('left') && cx < drop('left', cy)) return false;
      if (e.includes('right') && cx > PW - drop('right', cy)) return false;
    }
    return !(hole && hole(cx, cy) >= 0.5);
  };
}
const XY = [(p) => p, (n) => n];
// plane XY -> floor XZ: plane y (up) -> -z (back), thickness z -> y
const toXZ = (yOff, d) => [(p) => [p[0], p[2] + yOff, d / 2 - p[1]], (n) => [n[0], n[2], -n[1]]];

export { ruinShapes, dropCollinear, rectSDF, slab, voxelSolid, XY, toXZ };
