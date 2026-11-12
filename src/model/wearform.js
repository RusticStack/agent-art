// Wear that follows the form (W3d), for any built part mesh: faces are sorted by the shape around them, not by
// a fixed axis, and take subtle texture variants of their own base texture:
// - edges: narrow faces between convex creases (bevels, chamfers, rims) -> lighter and more metallic (paint
//   worn off where hands and gear rub);
// - cavity: faces bounded by concave creases (pocket floors, recess walls, inner corners) -> darker and rougher
//   (dirt and occlusion collect there; a baked stand-in for ambient occlusion that survives any renderer);
// - streaks: upright faces -> faint vertical grime streaks running down (optional).
// Scale free (a face is an edge strip when it is much narrower than its convex neighbours), deterministic
// (seeded), and it keeps every triangle: only the face's texture group changes.
import { Mesh } from './mesh.js';
import { hash3 } from '../util.js';
import { triangulate, area2 } from '../poly2d.js';
import { collapseOffset } from './offsetloop.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const avgColor = (t) => {
  const d = t.data, n = Math.max(1, (t.width * t.height) | 0); let r = 0, g = 0, b = 0;
  if (!d) return [150, 150, 150];
  for (let i = 0; i < n; i++) { r += d[i * 4]; g += d[i * 4 + 1]; b += d[i * 4 + 2]; }
  return [r / n, g / n, b / n];
};
const VARIANTS = new Map();
/** Texture variants of a base texture: edge (lighter, metallic), cavity (darker, rougher), streak (grime lines). */
function variants(base, o) {
  const key = `${base.key}|form:${o.edges}:${o.cavity}:${o.streaks}:${o.seed}`;
  if (VARIANTS.has(key)) return VARIANTS.get(key);
  const col = avgColor(base), E = 8;
  const solid = (c, metal, rough, tag) => {
    const data = new Uint8ClampedArray(E * E * 4), md = metal === null ? null : new Uint8ClampedArray(E * E * 4), rd = rough === null ? null : new Uint8ClampedArray(E * E * 4);
    for (let i = 0; i < E * E; i++) { data.set([c[0], c[1], c[2], 255], i * 4); if (md) md.set([metal, metal, metal, 255], i * 4); if (rd) rd.set([rough, rough, rough, 255], i * 4); }
    return { ...base, key: `${key}:${tag}`, name: `${base.name || 'wear'}_${tag}`, imageKey: undefined, width: E, height: E, data, ...(md ? { metalData: md } : {}), ...(rd ? { roughData: rd } : {}), gen: true, wearBase: base };
  };
  const lift = (c, k) => Math.round(c + (228 - c) * k), dark = (c, k) => Math.round(c * (1 - k));
  const out = {
    edge: solid(col.map((c) => lift(c, 0.4 * o.edges)), Math.round(255 * clamp01(0.35 + 0.6 * o.edges)), Math.round(255 * clamp01(0.42 - 0.12 * o.edges)), 'edgewear'),
    cavity: solid(col.map((c) => dark(c, 0.38 * o.cavity)), null, Math.round(255 * clamp01(0.65 + 0.3 * o.cavity)), 'cavity'),
  };
  if (o.streaks > 0) {
    const N = 64, data = new Uint8ClampedArray(N * N * 4);
    for (let x = 0; x < N; x++) {
      const on = hash3(x, 0, o.seed * 17) > 0.72, len = 0.3 + 0.7 * hash3(x, 1, o.seed * 17), str = 0.25 * o.streaks * hash3(x, 2, o.seed * 17);
      for (let y = 0; y < N; y++) {
        const f = on && y / N < len ? str * (1 - y / N / len) : 0; // strongest at the top of the streak, fading down
        const k = 1 - f - 0.03 * o.streaks * hash3(x, y, o.seed);
        data.set([Math.round(col[0] * k), Math.round(col[1] * k), Math.round(col[2] * k), 255], (y * N + x) * 4);
      }
    }
    out.streak = { ...base, key: `${key}:streak`, name: `${base.name || 'wear'}_streak`, imageKey: undefined, width: N, height: N, data, gen: true, wearBase: base };
  }
  if (o.cavity > 0) { // K1 (L12): a ramp from the cavity colour (u = 0, in the corner) to the base colour (u = 1)
    const N = 16, data = new Uint8ClampedArray(N * 2 * 4), rd = new Uint8ClampedArray(N * 2 * 4), dc = col.map((c) => dark(c, 0.45 * o.cavity));
    for (let x = 0; x < N; x++) { const t = x / (N - 1), k = t * t * (3 - 2 * t), r = Math.round(255 * clamp01(0.65 + 0.3 * o.cavity * (1 - k))); for (const y of [0, 1]) { data.set([0, 1, 2].map((i) => Math.round(dc[i] + (col[i] - dc[i]) * k)).concat(255), (y * N + x) * 4); rd.set([r, r, r, 255], (y * N + x) * 4); } }
    out.ramp = { ...base, key: `${key}:cavramp`, name: `${base.name || 'wear'}_cavramp`, imageKey: undefined, width: N, height: 2, data, roughData: rd, gen: true, wearBase: base, ramp: true };
  }
  VARIANTS.set(key, out);
  return out;
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);

/**
 * Classify every face of a mesh by the creases round it: -> [{g, f, kind:"edge"|"cavity"|"wall"|null}].
 * crease = the smallest turn between two faces that counts (degrees).
 */
export function classifyFaces(mesh, { crease = 20 } = {}) {
  const F = [];
  const q = (v) => Math.round(v * 1e4);
  const pk = (g, i) => `${q(g.pos[i * 3])},${q(g.pos[i * 3 + 1])},${q(g.pos[i * 3 + 2])}`;
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) {
      // boundary edges of the face (edges used once by its own triangles), its area and centre
      const use = new Map();
      let area = 0; const c = [0, 0, 0];
      for (let t = f.i; t < f.i + f.ic; t += 3) {
        const ids = [g.idx[t], g.idx[t + 1], g.idx[t + 2]], P = ids.map((i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]]);
        const a = len(crs(sub(P[1], P[0]), sub(P[2], P[0]))) / 2;
        area += a; for (let k = 0; k < 3; k++) c[k] += ((P[0][k] + P[1][k] + P[2][k]) / 3) * a;
        for (let e = 0; e < 3; e++) {
          const A = pk(g, ids[e]), B = pk(g, ids[(e + 1) % 3]), key = A < B ? `${A}|${B}` : `${B}|${A}`;
          const r = use.get(key);
          if (r) r.n++; else use.set(key, { n: 1, a: P[e], b: P[(e + 1) % 3] });
        }
      }
      if (area <= 0) continue;
      const edges = [...use.entries()].filter(([, r]) => r.n === 1).map(([key, r]) => ({ key, a: r.a, b: r.b, l: len(sub(r.b, r.a)), m: [(r.a[0] + r.b[0]) / 2, (r.a[1] + r.b[1]) / 2, (r.a[2] + r.b[2]) / 2] }));
      F.push({ g, f, n: f.n, c: c.map((x) => x / area), area, edges, per: edges.reduce((s, e) => s + e.l, 0) });
    }
  }
  const byEdge = new Map();
  F.forEach((r, i) => { for (const e of r.edges) { const L = byEdge.get(e.key); if (L) L.push(i); else byEdge.set(e.key, [i]); } });
  const cosC = Math.cos((crease * Math.PI) / 180);
  for (const r of F) { r.convex = 0; r.concave = 0; r.nb = []; r.cav = []; r.width = (2 * r.area) / (r.per || 1); }
  for (const [, L] of byEdge) {
    if (L.length !== 2) continue;
    const A = F[L[0]], B = F[L[1]];
    if (dot(A.n, B.n) > cosC) continue; // smooth or flat join: not a crease
    const e = A.edges.find((x) => byEdge.get(x.key) === L);
    const convex = dot(A.n, sub(B.c, e.m)) < 0 && dot(B.n, sub(A.c, e.m)) < 0;
    for (const [X, Y] of [[A, B], [B, A]]) { if (convex) { X.convex += e.l; X.nb.push(Y); } else { X.concave += e.l; X.cav.push([e.a, e.b]); } }
  }
  return F.map((r) => {
    let kind = null;
    const nbW = r.nb.length ? Math.max(...r.nb.map((y) => y.width)) : 0; // narrow next to the faces it separates
    if (r.convex / (r.per || 1) > 0.45 && r.width < 0.4 * nbW) kind = 'edge';
    else if (r.concave / (r.per || 1) > 0.2) kind = 'cavity';
    else if (Math.abs(r.n[1]) < 0.5) kind = 'wall';
    return { g: r.g, f: r.f, kind, cav: r.cav, width: r.width };
  });
}
/** Distance from p to the segment a-b (3D). */
function segDist(p, a, b) {
  const e = sub(b, a), l = dot(e, e), t = l > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), e) / l)) : 0;
  return len(sub(p, [a[0] + e[0] * t, a[1] + e[1] * t, a[2] + e[2] * t]));
}
/**
 * K1 (L12): a cavity face rebuilt as a gradient into its concave creases. The face keeps its outline (no new points
 * on its edges, so the mesh stays closed); an inner ring (the outline pulled in by reach x the face's width) and the
 * inner polygon are new. Every vertex takes u on the ramp texture = its distance to the nearest concave crease over
 * that inset: dark in the corner, the base colour toward the middle. -> false when the face is not one simple loop.
 */
function gradientFace(dst, g, f, cav, width, reach) {
  // the face's boundary loop from its triangles (edges used once, in winding order)
  const q = (v) => Math.round(v * 1e4), P = (i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2]], key = (p) => `${q(p[0])},${q(p[1])},${q(p[2])}`;
  const use = new Map();
  for (let t = f.i; t < f.i + f.ic; t += 3) for (let e = 0; e < 3; e++) {
    const a = P(g.idx[t + e]), b = P(g.idx[t + (e + 1) % 3]), ka = key(a), kb = key(b);
    const back = `${kb}>${ka}`;
    if (use.has(back)) use.delete(back); else use.set(`${ka}>${kb}`, [a, b]);
  }
  const next = new Map();
  for (const [k, [a, b]] of use) { const ka = k.split('>')[0]; if (next.has(ka)) return false; next.set(ka, [a, b]); }
  if (next.size < 3) return false;
  const loop = [];
  let k0 = next.keys().next().value, k = k0;
  for (let n = 0; n <= next.size; n++) { const s = next.get(k); if (!s) return false; loop.push(s[0]); k = key(s[1]); if (k === k0) break; }
  if (k !== k0 || loop.length !== next.size) return false; // holes or several loops: keep the flat cavity
  const n = f.n, u0 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const ux = crs(u0, n), ul = len(ux), u = ux.map((x) => x / ul), v = crs(n, u);
  let L2 = loop.map((p) => [dot(p, u), dot(p, v)]), L3 = loop;
  if (area2(L2) < 0) { L2 = L2.slice().reverse(); L3 = L3.slice().reverse(); }
  const w = Math.max(1e-6, reach * width);
  const off = collapseOffset(L2, w); // short edges merge instead of turning over
  const inner3 = L3.map((p, i) => [p[0] + u[0] * off[i][0] + v[0] * off[i][1], p[1] + u[1] * off[i][0] + v[1] * off[i][1], p[2] + u[2] * off[i][0] + v[2] * off[i][1]]);
  const uvOf = (p) => { let d = Infinity; for (const [a, b] of cav) d = Math.min(d, segDist(p, a, b)); const s = Math.max(0, Math.min(1, d / w)); return [(0.5 + s * 15) / 16, 0.5]; };
  const base = dst.pos.length / 3, i0 = dst.idx.length, N = L3.length;
  for (const p of [...L3, ...inner3]) { dst.pos.push(p[0], p[1], p[2]); dst.nrm.push(n[0], n[1], n[2]); dst.uv.push(...uvOf(p)); }
  const same = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-9 * (1 + Math.abs(a[0]) + Math.abs(a[1]) + Math.abs(a[2]));
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    dst.idx.push(base + i, base + j, base + N + j);
    if (!same(inner3[i], inner3[j])) dst.idx.push(base + i, base + N + j, base + N + i);
  }
  // the inner polygon (merged points once)
  const keep = [];
  inner3.forEach((p, i) => { if (!keep.length || !same(inner3[keep[keep.length - 1]], p)) keep.push(i); });
  while (keep.length > 1 && same(inner3[keep[0]], inner3[keep[keep.length - 1]])) keep.pop();
  if (keep.length >= 3) for (const t of triangulate(keep.map((i) => [dot(inner3[i], u), dot(inner3[i], v)]))) dst.idx.push(base + N + keep[t[0]], base + N + keep[t[1]], base + N + keep[t[2]]);
  dst.faces.push({ ...f, n: f.n.slice(), v: base, vc: dst.pos.length / 3 - base, i: i0, ic: dst.idx.length - i0, mode: 0 }); // mode 0: the ramp UVs are kept (no world tiling)
  return true;
}
/**
 * Re-texture a mesh by form: wear {edges?, cavity?, streaks?, seed?, gradient?:true, reach?:0.8} (0..1 each).
 * Cavity faces darken as a gradient into their concave creases (gradient:false = the whole face, as before).
 * Run again on a mesh it already wore (after a cut), it starts from the base textures. -> a new mesh, same outline.
 */
export function formWear(mesh, wear) {
  const o = { edges: clamp01(Number(wear.edges ?? 0)), cavity: clamp01(Number(wear.cavity ?? 0)), streaks: clamp01(Number(wear.streaks ?? 0)), seed: Math.round(Number(wear.seed ?? 1)) || 1 };
  if (!o.edges && !o.cavity && !o.streaks) return mesh;
  const grad = wear.gradient !== false, reach = Math.max(0.05, Math.min(1, Number(wear.reach ?? 0.8) || 0.8));
  const kinds = new Map(classifyFaces(mesh).map((r) => [r.f, r]));
  const out = new Mesh();
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) { out.groups.set(g.overlay ? `ov:${g.tex.key}` : g.tex.key, g); continue; }
    // X1: variants of the plain texture under any painted-metal wear (wearRoot): a smudged face and its plain twin share them
    const base = g.tex.wearBase ?? g.tex, V = variants(base.wearRoot ?? base, o);
    for (const f of g.faces) {
      const r = kinds.get(f), k = r?.kind;
      if (k === 'cavity' && o.cavity && grad && r.cav.length && gradientFace(out.group(V.ramp), g, f, r.cav, r.width, reach)) continue;
      const tex = k === 'edge' && o.edges ? (base.wornEdge ? base : V.edge) : k === 'cavity' && o.cavity ? V.cavity : (k === 'wall' || k === 'cavity') && V.streak ? V.streak : base;
      const dst = out.group(tex), b0 = dst.pos.length / 3, i0 = dst.idx.length, map = new Map();
      for (let t = f.i; t < f.i + f.ic; t++) {
        const vi = g.idx[t];
        if (!map.has(vi)) { map.set(vi, dst.pos.length / 3); dst.pos.push(g.pos[vi * 3], g.pos[vi * 3 + 1], g.pos[vi * 3 + 2]); dst.nrm.push(g.nrm[vi * 3], g.nrm[vi * 3 + 1], g.nrm[vi * 3 + 2]); dst.uv.push(g.uv[vi * 2], g.uv[vi * 2 + 1]); }
        dst.idx.push(map.get(vi));
      }
      dst.faces.push({ ...f, n: f.n.slice(), v: b0, vc: dst.pos.length / 3 - b0, i: i0, ic: dst.idx.length - i0 });
    }
  }
  if (mesh.notes) out.notes = mesh.notes;
  return out;
}