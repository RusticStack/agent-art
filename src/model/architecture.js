// Architectural builders: arch / vault, stairs, roof, corner, pillar / column, balustrade, rubble
// (moved from model3d.js).
import { mulberry32 } from '../util.js';
import { pointInPoly, polySDF } from '../poly2d.js';
import { matMul, mT, mS, mRX, mRY, mRZ } from './math.js';
import { Mesh } from './mesh.js';
import { num, pos, isVoxel } from './args.js';
import { faceTexer, boxFaces, prismShapes, prism } from './faces.js';
import { ruinShapes, slab, voxelSolid, XY } from './ruins.js';
import { cylinder, lathe } from './round.js';

// ---------- arch outlines ----------
/** One side of a two-centred (pointed) arch: from (cx - r, cy) up to the apex at x = 0. */
function archSide(cx, cy, r, segs) {
  const ca = Math.max(-1, Math.min(1, -cx / r)), pa = Math.acos(ca), out = [];
  for (let k = 0; k <= segs; k++) { const p = Math.PI + ((pa - Math.PI) * k) / segs; out.push([cx + r * Math.cos(p), cy + r * Math.sin(p)]); }
  return out;
}
/** Opening curve left jamb -> apex -> right jamb (offset t widens it, same centres). */
function archCurve(span, spring, point, segs, t = 0) {
  const R = Math.max(0.5, point) * span, cx = -span / 2 + R;
  const left = archSide(cx, spring, R + t, segs);
  const right = left.slice(0, -1).reverse().map(([x, y]) => [-x, y]);
  return [...left, ...right];
}
/** Segments per arch side follow the arc length (~one per 3 px), unless given. */
function archDims(a) {
  const span = Number(a.span ?? 16), point = Number(a.point ?? 1);
  const R = Math.max(0.5, point) * span, cx = -span / 2 + R;
  const arc = R * (Math.PI - Math.acos(Math.max(-1, Math.min(1, -cx / R))));
  const segs = Math.max(2, Math.round(Number(a.segments ?? Math.min(32, Math.max(3, Math.ceil(arc / 3))))));
  return { span, point, segs, rise: Math.sqrt(Math.max(0, R * R - cx * cx)) };
}

/** Gothic (pointed) arch: frame (wall with an arched opening), solid panel, or ring (vault rib). */
function arch(a, ctx) {
  const { span, point, segs, rise } = archDims(a);
  const kind = a.style ?? (a.solid ? 'solid' : 'frame');
  const spring = num(a.spring, kind === 'ring' ? 0 : span * 0.75, 'spring');
  const border = num(a.border, Math.max(4, Math.round(span / 4)), 'border');
  const w = pos(a.w, span + 2 * border, 'w'), d = pos(a.d, 8, 'd');
  const apex = spring + rise;
  const h = pos(a.h, Math.ceil(apex + border), 'h');
  const curve = archCurve(span, spring, point, segs);
  let poly;
  if (kind === 'solid') poly = [[-span / 2, 0], [span / 2, 0], ...curve.slice().reverse()];
  else if (kind === 'ring') {
    const outer = archCurve(span, spring, point, segs, border);
    poly = [[-span / 2, 0], ...curve, [span / 2, 0], [span / 2 + border, 0], ...outer.slice().reverse(), [-span / 2 - border, 0]];
  } else {
    if (w <= span) throw new Error(`arch: w (${w}) must be wider than span (${span})`);
    if (h <= apex) throw new Error(`arch: h (${h}) must be above the apex (${apex.toFixed(1)}); raise h or lower spring/span`);
    poly = [[-w / 2, 0], [-span / 2, 0], ...curve, [span / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];
  }
  poly = poly.filter((p, i) => { const q = poly[(i + poly.length - 1) % poly.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  const ft = faceTexer(a, ctx, '#9a948a');
  const m = new Mesh();
  if (a.broken || a.holes) {
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const PW = 2 * Math.max(...xs.map(Math.abs)), PH = Math.max(...ys);
    if (isVoxel(a) || a.voxel) {
      const res = pos(a.res, 2, 'res');
      slab(m, PW, PH, d, res, voxelSolid(a, ctx, PW, PH, res, (cx, cy) => pointInPoly(poly, cx - PW / 2, cy), ['top']), ft, XY[0], XY[1]);
    } else prismShapes(m, ruinShapes(a, ctx, PW, PH, polySDF(poly), ['top']), -d / 2, d / 2, ft, true);
  } else prism(m, poly, -d / 2, d / 2, ft, a.tile !== false);
  return m;
}

/** Barrel/pointed vault: an arch ring extruded along its length d. */
function vault(a, ctx) {
  return arch({ span: 64, border: 8, d: 32, point: 1, ...a, style: 'ring' }, ctx);
}

// polygon (a, b) -> world (x = extrusion, y = b, z = a): rotation, keeps outward normals
const sideways = [(p) => [-p[2], p[1], p[0]], (n) => [-n[2], n[1], n[0]]];

function stairs(a, ctx) {
  const n = Math.max(1, Math.round(num(a.steps, 4, 'steps'))), rise = pos(a.rise ?? a.step_h, 8, 'rise'), run = pos(a.run ?? a.step_d, 8, 'run'), w = pos(a.w, 32, 'w');
  const D = n * run;
  const poly = [[-D / 2, 0], [D / 2, 0]];
  for (let i = 0; i < n; i++) poly.push([D / 2 - i * run, (i + 1) * rise], [D / 2 - (i + 1) * run, (i + 1) * rise]);
  const ft = faceTexer(a, ctx, '#8a8a94', { top: a.tread ?? a.faces?.top ?? a.top, front: a.riser ?? a.faces?.front ?? a.front });
  return sidePrism(poly, w, ft, a);
}
/** Polygon in (z, y) extruded along x by w; textures picked on world normals. */
function sidePrism(poly, w, ft, a) {
  const [fp, fn] = sideways;
  return prism(new Mesh(), poly, -w / 2, w / 2, (nl) => ft(fn(nl)), a.tile !== false).map(fp, fn);
}
/** Polygon in (x, z) extruded up from y = 0 to h. */
function floorPrism(poly, h, ft, a) {
  const fp = (p) => [p[0], p[2], -p[1]];
  return prism(new Mesh(), poly.map(([x, z]) => [Number(x), -Number(z)]), 0, h, (nl) => ft(fp(nl)), a.tile !== false).map(fp, fp);
}

/** Gable (or shed) roof: ridge along x. */
function roof(a, ctx) {
  const w = pos(a.w, 32, 'w'), d = pos(a.d, 32, 'd'), h = pos(a.h, 16, 'h');
  const poly = a.style === 'shed' ? [[-d / 2, 0], [d / 2, 0], [-d / 2, h]] : [[-d / 2, 0], [d / 2, 0], [0, h]];
  const ft = faceTexer(a, ctx, '#6a4a3a');
  return sidePrism(poly, w, (n) => (Math.abs(n[0]) > 0.7 ? ft([n[0], 0, 0]) : n[1] < -0.7 ? ft(n) : ft([0, 1, 0])), a);
}

/** L-shaped wall corner covering one cell: arms along the back (-z) and left (-x) edges. */
function corner(a, ctx) {
  const w = pos(a.w, 32, 'w'), h = pos(a.h, 64, 'h'), d = pos(a.d, 8, 'd');
  const s = w / 2;
  const poly = [[-s, -s], [s, -s], [s, -s + d], [-s + d, -s + d], [-s + d, s], [-s, s]]; // (x, z)
  return floorPrism(poly, h, faceTexer(a, ctx, '#9a948a'), a);
}

/** Pillar (square) / column (round): shaft + optional base and capital blocks. */
function pillar(round) {
  return (a, ctx) => {
    const w = pos(a.w, 12, 'w'), h = pos(a.h, 64, 'h');
    const base = num(a.base, 4, 'base'), cap = num(a.cap_h ?? a.capital, 4, 'capital'), flare = num(a.flare, 2, 'flare');
    const ft = faceTexer(a, ctx, '#9a948a');
    const m = new Mesh();
    const bw = w + 2 * flare;
    if (base > 0) boxFaces(m, [-bw / 2, 0, -bw / 2], [bw / 2, base, bw / 2], ft);
    if (cap > 0) boxFaces(m, [-bw / 2, h - cap, -bw / 2], [bw / 2, h, bw / 2], ft);
    const sh = h - Math.max(0, base) - Math.max(0, cap);
    if (round) {
      const c = cylinder({ r: w / 2, h: sh, segments: a.segments ?? 8, flat: a.flat, side: a.side ?? a.texture, cap: a.cap ?? a.texture, color: a.color ?? '#9a948a', texture: a.texture }, ctx);
      m.add(c.transform(mT(0, Math.max(0, base), 0)));
    } else boxFaces(m, [-w / 2, Math.max(0, base), -w / 2], [w / 2, h - Math.max(0, cap), w / 2], ft);
    return m;
  };
}

/** Balustrade: base rail, top rail and balusters (prisms, or lathed from a baluster canvas). */
function balustrade(a, ctx) {
  const w = pos(a.w, 32, 'w'), h = pos(a.h, 16, 'h'), d = pos(a.d, 6, 'd');
  const rail = pos(a.rail, 3, 'rail'), count = Math.max(1, Math.round(num(a.count, Math.max(1, Math.round(w / 8)), 'count')));
  const ft = faceTexer(a, ctx, '#a8a296');
  const m = new Mesh();
  boxFaces(m, [-w / 2, 0, -d / 2], [w / 2, rail, d / 2], ft);
  boxFaces(m, [-w / 2, h - rail, -d / 2], [w / 2, h, d / 2], ft);
  const bh = h - 2 * rail;
  for (let i = 0; i < count; i++) {
    const x = -w / 2 + ((i + 0.5) * w) / count;
    const b = a.baluster
      ? lathe({ canvas: typeof a.baluster === 'string' ? a.baluster : a.baluster.canvas, segments: a.segments ?? 6, ...(typeof a.baluster === 'object' ? a.baluster : {}) }, ctx)
      : cylinder({ r: Math.min(d / 2 - 0.5, w / count / 3), h: bh, segments: a.segments ?? 6, texture: a.texture, color: a.color ?? '#a8a296' }, ctx);
    if (a.baluster) { const bb = b.bounds(); const sy = bh / Math.max(1e-6, bb.max[1] - bb.min[1]); b.transform(mS(1, sy, 1)).transform(mT(0, -bb.min[1] * sy, 0)); }
    m.add(b.transform(mT(x, rail, 0)));
  }
  return m;
}

/** Rubble: seeded scatter of low, rotated stone chunks on a w x d footprint. */
function rubble(a, ctx) {
  const w = pos(a.w, 32, 'w'), d = pos(a.d, 32, 'd');
  const count = Math.max(1, Math.min(400, Math.round(num(a.count, 8, 'count'))));
  const [smin, smax] = a.size ? [].concat(a.size, a.size).slice(0, 2).map(Number) : [3, 8];
  const rnd = mulberry32(Math.round(num(a.seed, 1, 'seed')) || 1);
  const ft = faceTexer(a, ctx, '#7a746c');
  const m = new Mesh();
  for (let k = 0; k < count; k++) {
    const sx = smin + rnd() * (smax - smin), sz = smin + rnd() * (smax - smin), sy = Math.max(1, (smin + rnd() * (smax - smin)) * Number(a.flatness ?? 0.6));
    const c = new Mesh();
    boxFaces(c, [-sx / 2, 0, -sz / 2], [sx / 2, sy, sz / 2], ft);
    const tilt = Number(a.tilt ?? 12);
    c.transform(matMul(mT((rnd() - 0.5) * (w - sx), -sy * 0.2 * rnd(), (rnd() - 0.5) * (d - sz)), matMul(mRY(rnd() * 360), matMul(mRX((rnd() - 0.5) * tilt), mRZ((rnd() - 0.5) * tilt)))));
    m.add(c);
  }
  return m;
}

export { arch, vault, stairs, roof, corner, pillar, balustrade, rubble };
