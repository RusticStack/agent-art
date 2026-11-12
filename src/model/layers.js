// Stepped layers on a plate (W3): plate {.., layers:[{inset, rise?, color?, side?, chamfer?, holes?}]}.
// Each layer is the previous outline pulled in by inset and raised by rise above the previous top (on both
// faces when the plate grows from its centre): stepped panels from one outline, the "light plate over a
// darker plate over the core" build-up of designed hard surface. Holes grow by the same inset, so a window
// keeps a stepped frame. General: weapon side plates, door and hatch frames, armour plates, consoles.
import { add, sub, cross, dot, len, norm } from './math.js';
import { num } from './args.js';
import { area2 } from '../poly2d.js';

const fin = (x) => Number.isFinite(Number(x)) && x !== null && x !== '' && typeof x !== 'boolean';

/** Miter offset of a closed 2D loop: d > 0 pulls it inward (either winding); miter limited to 3 d. */
export function insetLoop2(P, d) {
  const N = P.length, s = area2(P) > 0 ? 1 : -1, out = [];
  for (let i = 0; i < N; i++) {
    const a = P[(i + N - 1) % N], b = P[i], c = P[(i + 1) % N];
    const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]];
    const l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1;
    // left normal of a counter-clockwise run points inside
    const n0 = [(-e0[1] / l0) * s, (e0[0] / l0) * s], n1 = [(-e1[1] / l1) * s, (e1[0] / l1) * s];
    const k = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = k > 1e-6 ? (n0[0] + n1[0]) / k : n0[0], my = k > 1e-6 ? (n0[1] + n1[1]) / k : n0[1];
    const ml = Math.hypot(mx, my);
    if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    out.push([b[0] + mx * d, b[1] + my * d]);
  }
  return out;
}
/** Inset an outline given as plate points (2D on a plane, or 3D close to flat). */
function insetPoints(points, d) {
  if (points[0].length < 3) return insetLoop2(points.map((p) => [Number(p[0]), Number(p[1])]), d);
  const P = points.map((p) => p.map(Number));
  let n = [0, 0, 0];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; n = add(n, [(a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1])]); }
  if (len(n) < 1e-12) throw new Error('plate layers: the outline has no area');
  n = norm(n);
  const u = norm(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), v = cross(n, u), c = P[0];
  const L = insetLoop2(P.map((p) => [dot(sub(p, c), u), dot(sub(p, c), v)]), d);
  return L.map(([x, y]) => add(c, add(u.map((q) => q * x), v.map((q) => q * y))));
}

/** The plate parts of a layered plate: [base, layer 1, layer 2, ..] (each a plain plate definition). */
export function layerPlates(a) {
  const list = a.layers;
  if (!Array.isArray(list)) throw new Error('plate layers must be a list: [{inset, rise?, color?, side?, chamfer?}] (each layer the previous outline pulled in by inset and raised by rise)');
  const { layers, ...base } = a;
  const out = [base];
  const t0 = a.t ?? a.thickness ?? 0.05 * 32;
  const both = (a.grow ?? 'out') === 'center';
  let pts = a.points, holes = a.holes, tl = t0, prev = base;
  list.forEach((L, i) => {
    if (!L || typeof L !== 'object') throw new Error(`plate layers[${i}] must be {inset, rise?, color?, side?, chamfer?}`);
    const inset = num(L.inset ?? (Array.isArray(tl) ? Math.min(...tl) : tl) * 0.25, 1, `layers[${i}].inset`);
    const rise = num(L.rise ?? (Array.isArray(tl) ? Math.min(...tl) : tl) * 0.12, 1, `layers[${i}].rise`);
    if (inset <= 0 || rise <= 0) throw new Error(`plate layers[${i}]: inset and rise must be > 0 (inset pulls the layer in from the one below, rise lifts it above it)`);
    if (!Array.isArray(pts) || pts.length < 3 || pts.some((p) => !Array.isArray(p) || !p.every(fin))) throw new Error('plate layers need the plate points: [[u,v],..] on a plane or [[x,y,z],..]');
    pts = insetPoints(pts, inset);
    holes = Array.isArray(L.holes) ? L.holes : Array.isArray(holes) ? holes.map((h) => insetPoints(h, -inset)) : undefined;
    const add2 = both ? 2 * rise : rise;
    tl = Array.isArray(tl) ? tl.map((t) => t + add2) : tl + add2;
    const lay = { ...prev, points: pts, t: tl, chamfer: L.chamfer ?? prev.chamfer, color: L.color ?? prev.color, texture: L.texture ?? (L.color !== undefined ? undefined : prev.texture), top: L.top ?? (L.color !== undefined ? undefined : prev.top), side: L.side ?? L.color ?? prev.side, holes };
    delete lay.thickness;
    if (!holes) delete lay.holes;
    // a layer that grows out sits on the layer below: it starts at the same face (base offset 0)
    out.push(lay);
    prev = lay;
  });
  return out;
}
