// Wear that follows the form (W3d), for any built part mesh: faces are sorted by the shape around them, not by
// a fixed axis, and take subtle texture variants of their own base texture:
// - edges: narrow faces between convex creases (bevels, chamfers, rims) -> lighter and more metallic (paint
//   worn off where hands and gear rub);
// - cavity: faces bounded by concave creases (pocket floors, recess walls, inner corners) -> darker and rougher
//   (dirt and occlusion collect there; a baked stand-in for ambient occlusion that survives any renderer);
// - streaks: upright faces -> faint vertical grime streaks running down (optional).
// RL1 (visible at viewing distance; all 0 by default, so nothing changes unless asked):
// - grime: mottled smudges on every plain face (darker, rougher blotches) in the colour and roughness channels;
// - scuffs: short light scratches (paint rubbed through: lighter, more metallic, smoother);
// - dust: faces looking up (normal y > 0.65) -> a lighter, greyer, rougher film in patches;
// - flank: upright faces in the lowest third of the part -> darker road grime in patches;
// - scale: the size of one grime tile in metres (default 1.2; 32 px = 1 m in pixel style). The tiles are world
//   aligned, so the pattern keeps its size on every face.
// Scale free (a face is an edge strip when it is much narrower than its convex neighbours), deterministic
// (seeded), and it keeps every triangle: only the face's texture group changes.
import { Mesh } from './mesh.js';
import { hash3 } from '../util.js';
import { curTexelScale, UNITS_PER_METRE } from './style.js';
import { triangulate, area2 } from '../poly2d.js';
import { collapseOffset } from './offsetloop.js';
import { grimeAmount, grimeField, grimeTarget, grimeCoverage } from './grimestyle.js';
import { grimeField2, grimeTileM, faceScatter, scatterUV, collectScore, collectLevel, LEVELS, TILE_CAP } from './grimescatter.js';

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
  const key = `${base.key}|form:${o.edges}:${o.cavity}:${o.streaks}:${o.seed}${o.light ? ':L' : ''}${o.layers ? '' : ':nl'}${o.level !== undefined && o.level !== 1 ? `:L${o.level}` : ''}${o.fs !== undefined && o.fs !== 1 ? `:fs${o.fs}` : ''}${o.grime || o.scuffs || o.dust || o.flank ? `:g${o.grime}:${o.scuffs}:${o.dust}:${o.flank}:${o.scale}:${curTexelScale()}${o.gspec ? JSON.stringify(o.gspec) : ''}` : ''}`;
  if (VARIANTS.has(key)) return VARIANTS.get(key);
  const col = avgColor(base), E = 8;
  const solid = (c, metal, rough, tag) => {
    const data = new Uint8ClampedArray(E * E * 4), md = metal === null ? null : new Uint8ClampedArray(E * E * 4), rd = rough === null ? null : new Uint8ClampedArray(E * E * 4);
    for (let i = 0; i < E * E; i++) { data.set([c[0], c[1], c[2], 255], i * 4); if (md) md.set([metal, metal, metal, 255], i * 4); if (rd) rd.set([rough, rough, rough, 255], i * 4); }
    return { ...base, key: `${key}:${tag}`, name: `${base.name || 'wear'}_${tag}`, imageKey: undefined, width: E, height: E, data, ...(md ? { metalData: md } : {}), ...(rd ? { roughData: rd } : {}), gen: true, wearBase: base };
  };
  const lift = (c, k) => Math.round(c + (228 - c) * k), dark = (c, k) => Math.round(c * (1 - k));
  const out = {
    // X5: o.light (form masses) = paint rubbed through to a light, satin bare metal that reads lighter under any look (a near-mirror metal edge renders dark)
    edge: o.light ? solid(col.map((c) => lift(c, 0.55 * o.edges)), Math.round(255 * clamp01(0.2 + 0.25 * o.edges)), Math.round(255 * clamp01(0.45 - 0.1 * o.edges)), 'edgewear') : solid(col.map((c) => lift(c, 0.4 * o.edges)), Math.round(255 * clamp01(0.35 + 0.6 * o.edges)), Math.round(255 * clamp01(0.42 - 0.12 * o.edges)), 'edgewear'),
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
  if (o.grime > 0 || o.scuffs > 0 || o.dust > 0 || o.flank > 0) Object.assign(out, grimeVariants(base, col, o, key));
  VARIANTS.set(key, out);
  return out;
}

/** Smooth value noise on a tiling N x N lattice of `cells` cells (wraps), 0..1. */
function tileNoise(x, y, N, cells, seed, cellsY = cells) {
  const fx = (x * cells) / N, fy = (y * cellsY) / N, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const h = (i, j) => hash3(((i % cells) + cells) % cells, ((j % cellsY) + cellsY) % cellsY, seed);
  const u = tx * tx * (3 - 2 * tx), v = ty * ty * (3 - 2 * ty);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v;
}
/** Three octaves of tileNoise, 0..1 (contrast stretched). */
// soft smudges stretched downward (runs of grime: fewer cells along y), plus a finer breakup
const fbm = (x, y, N, seed) => clamp01((tileNoise(x, y, N, 5, seed, 2) * 0.45 + tileNoise(x, y, N, 3, seed + 3) * 0.25 + tileNoise(x, y, N, 11, seed + 1, 5) * 0.2 + tileNoise(x, y, N, 29, seed + 2) * 0.1 - 0.5) * 1.7 + 0.5);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/**
 * RL1: the grime family of a base colour: plain (grime + scuffs), up (dust on top) and flank (low grime), each a tiling
 * world-aligned texture of `scale` metres with its own roughness and metalness maps. Deterministic by seed.
 */
function grimeVariants(base, col, o, key) {
  // X12: a scattered styled grime (o.scatter) is a large tile of T metres (up to TILE_CAP texels; its UVs span T at any
  // texel density: uvW), marks placed at random and sized in metres; else the X9 tile (at most 512 texels)
  const T = o.scatter ? grimeTileM(o.gspec, o.scale) : 0, tsU = UNITS_PER_METRE * curTexelScale();
  // the marks shrink with a small part (o.fs 0.25..1: a 0.6 m part has dots a third the size of a hull's): the field is
  // made for T metres and laid over T x fs metres
  const Tw = T * (o.fs ?? 1);
  const N = o.scatter ? Math.max(16, Math.min(TILE_CAP, Math.round(Tw * tsU))) : Math.max(16, Math.min(512, Math.round((o.gspec?.scale ?? o.scale) * UNITS_PER_METRE * curTexelScale())));
  const lv = o.scatter ? LEVELS[o.level ?? 1] : 1, uvExt = o.scatter ? { uvW: Tw * tsU, uvH: Tw * tsU } : {};
  const baseRough = Math.round(255 * clamp01(base.pbr?.rough ?? 0.5)), baseMetal = Math.round(255 * clamp01(base.pbr?.metal ?? 0.25));
  // scuffs: short strokes placed by hash (texel space, wrapped)
  const scuff = new Float32Array(N * N);
  if (o.scuffs > 0) {
    const n = Math.round((6 + 18 * o.scuffs) * (o.scatter ? (T / 1.2) ** 2 * lv : 1));   // X12: the same scuffs per square metre on the large tile
    for (let k = 0; k < n; k++) {
      const cx = hash3(k, 1, o.seed * 7) * N, cy = hash3(k, 2, o.seed * 7) * N, a = hash3(k, 3, o.seed * 7) * Math.PI, L = o.scatter ? (N / T) * (0.03 + 0.17 * hash3(k, 4, o.seed * 7) ** 2) : N * (0.04 + 0.12 * hash3(k, 4, o.seed * 7));
      for (let t = 0; t <= L; t += 0.5) { const x = Math.floor(cx + Math.cos(a) * t + N) % N, y = Math.floor(cy + Math.sin(a) * t + N) % N; scuff[y * N + x] = Math.max(scuff[y * N + x], 0.6 + 0.4 * hash3(x, y, o.seed)); }
    }
  }
  const make = (tag, fn) => {
    const data = new Uint8ClampedArray(N * N * 4), rd = new Uint8ClampedArray(N * N * 4), md = new Uint8ClampedArray(N * N * 4);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, r = fn(x, y, i);
      data.set([Math.round(r.c[0]), Math.round(r.c[1]), Math.round(r.c[2]), 255], i * 4);
      const R = Math.round(255 * clamp01(r.rough)), M = Math.round(255 * clamp01(r.metal));
      rd.set([R, R, R, 255], i * 4); md.set([M, M, M, 255], i * 4);
    }
    return { ...base, key: `${key}:${tag}`, name: `${base.name || 'wear'}_${tag}`, imageKey: undefined, width: N, height: N, ...uvExt, data, roughData: rd, metalData: md, gen: true, wearBase: base };
  };
  const r0 = baseRough / 255, m0 = baseMetal / 255;
  // Y7: a calibrated amount (styled grime, scattered): coverage spreads with the amount, and the darkening is solved so
  // the mean over the tile is the amount's target (light / medium / heavy), with no texel near black; what the marks
  // cannot carry under that cap comes as a soft film. grime.calibrate:false = the curve as it was.
  const cal = !!(o.scatter && o.grime > 0 && o.gspec.calibrate !== false);
  const gsp = cal ? { ...o.gspec, coverage: grimeCoverage(o.gspec.coverage ?? 0.3, o.grime, o.gspec.style) } : o.gspec;
  const field = o.scatter && o.grime > 0 ? grimeField2(gsp, N, o.seed * 13, T, lv) : o.gspec && o.gspec.style !== 'cloud' && o.grime > 0 ? grimeField(o.gspec, N, o.seed * 13, UNITS_PER_METRE * curTexelScale()) : null;
  const sfield = o.scatter && o.streaks > 0 ? grimeField2({ style: 'streak', coverage: 0.35, dir: 'down' }, N, o.seed * 17, T, lv) : null;
  let dk = null, gstat = null;
  if (cal) {
    // a pale base shows the same darkening less in the picture (the tone curve flattens near white): up to 1.55 x on white
    const pale = 1 + 0.55 * clamp01(((0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2]) / 255 - 0.5) / 0.45);
    const tg = grimeTarget(o.grime, o.gspec.contrast ?? 1), want = Math.min(0.6, tg.mean * [0.5, 1, 1.6][o.level ?? 1] * pale);
    let mu = 0;
    for (let i = 0; i < N * N; i++) mu += field[i];
    mu /= N * N;
    // what the marks cannot carry under the cap comes as a soft film: at most half the target for speckle and 0.8 of it for
    // streak (they stay dots and runs), all of it for cloud and patchy
    const K = mu > 1e-6 ? Math.min(tg.kmax, want / mu) : 0, sparse = o.gspec.style === 'speckle' || o.gspec.style === 'streak', rest = Math.min(o.gspec.style === 'speckle' ? 0.5 * want : o.gspec.style === 'streak' ? 0.8 * want : 1, Math.max(0, want - K * mu));
    let film = null, fm = 1;
    if (rest > 0.004) { film = !sparse ? field.map(Math.sqrt) : grimeField2({ style: 'cloud', seed: (o.gspec.seed ?? o.seed * 13) + 7 }, N, o.seed * 19, T, lv); fm = 0; for (let i = 0; i < N * N; i++) fm += film[i]; fm = Math.max(1e-6, fm / (N * N)); }
    dk = new Float32Array(N * N);
    let mean = 0, covd = 0, peak = 0;
    for (let i = 0; i < N * N; i++) { const d = Math.min(tg.kmax + 0.08, K * field[i] + (film ? (rest * film[i]) / fm : 0)); dk[i] = d; mean += d; if (d > 0.04) covd++; if (d > peak) peak = d; }
    gstat = { style: o.gspec.style, amount: o.grime, mean: +(mean / (N * N)).toFixed(4), coverage: +(covd / (N * N)).toFixed(4), peak: +peak.toFixed(3) };
  }
  // plain faces: smudges (darker, rougher) + scuffs (lighter, more metallic, smoother) + fine grain
  const plain = (x, y, i) => {
    if (dk) {
      const d = dk[i], sc = scuff[i] * o.scuffs, g = (hash3(x, y, o.seed * 3) - 0.5) * 0.04 * Math.max(o.grime, o.scuffs), k = 1 - d + g;
      return { c: col.map((c) => c * k + (228 - c * k) * 0.45 * sc), rough: r0 + 0.5 * d - 0.2 * sc, metal: m0 + 0.5 * sc };
    }
    // X9: a styled grime (speckle / patchy / streak) is a sharp darkness field, darker by contrast; cloud = the old smudges
    const s = field ? field[i] * o.grime : smooth(0.35, 0.95, fbm(x, y, N, o.seed * 13)) * o.grime, sc = scuff[i] * o.scuffs, g = (hash3(x, y, o.seed * 3) - 0.5) * 0.04 * Math.max(o.grime, o.scuffs);
    const k = 1 - (field && o.gspec.style !== 'cloud' ? Math.min(0.9, 0.55 * o.gspec.contrast * (o.scatter ? Math.min(1.25, 0.75 + 0.25 * lv) : 1)) : 0.2 * (o.gspec ? o.gspec.contrast : 1)) * s + g;
    return { c: col.map((c) => c * k + (228 - c * k) * 0.45 * sc), rough: r0 + 0.25 * s - 0.2 * sc, metal: m0 + 0.5 * sc };
  };
  const out = {};
  if (o.grime > 0 || o.scuffs > 0) out.grime = make('grime', plain);
  // X9: layering: an upright face with streaks keeps its grime and scuffs under the streaks (it took the streak texture alone)
  if (o.streaks > 0 && (o.grime > 0 || o.scuffs > 0) && o.layers) out.gstreak = make('grime+streak', sfield ? (x, y, i) => { const p = plain(x, y, i), f = 0.3 * o.streaks * sfield[i]; return { c: p.c.map((c) => c * (1 - f)), rough: p.rough + 0.15 * f, metal: p.metal }; } : (x, y, i) => { const p = plain(x, y, i), sx = Math.floor((x * 64) / N), t = y / N, on = hash3(sx, 0, o.seed * 17) > 0.72, len = 0.3 + 0.7 * hash3(sx, 1, o.seed * 17), str = 0.25 * o.streaks * hash3(sx, 2, o.seed * 17), f = on && t < len ? str * (1 - t / len) : 0; return { c: p.c.map((c) => c * (1 - f)), rough: p.rough + 0.15 * f, metal: p.metal }; });
  if (o.dust > 0) {
    const dust = [184, 178, 166];
    out.dust = make('dust', (x, y, i) => { const p = plain(x, y, i), d = smooth(0.3, 0.9, fbm(x, y, N, o.seed * 29)) * o.dust * 0.35; return { c: p.c.map((c, q) => c + (dust[q] - c) * d), rough: p.rough + 0.3 * d, metal: p.metal * (1 - d) }; });
  }
  if (o.flank > 0) {
    const mud = [62, 56, 48];
    out.flank = make('flank', (x, y, i) => { const p = plain(x, y, i), d = smooth(0.25, 0.85, fbm(x, y, N, o.seed * 41)) * o.flank * 0.4; return { c: p.c.map((c, q) => c + (mud[q] - c) * d), rough: p.rough + 0.25 * d, metal: p.metal * (1 - d) }; });
  }
  // Y7: what was drawn, for the reply: the style and the measured mean darkening and coverage of the tile
  if (o.grime > 0 && o.gspec) for (const t of Object.values(out)) t.grimeStat = gstat ?? { style: o.gspec.style, amount: o.grime };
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
    if (r.f.wkind === 'edge' || (r.convex / (r.per || 1) > 0.45 && r.width < 0.4 * nbW)) kind = 'edge';   // INT7: a face its builder marks as an edge band (sculpt crown steps)
    else if (r.concave / (r.per || 1) > 0.2) kind = 'cavity';
    else if (Math.abs(r.n[1]) < 0.5) kind = 'wall';
    return { g: r.g, f: r.f, kind, cav: r.cav, width: r.width, convexR: r.convex / (r.per || 1), concaveR: r.concave / (r.per || 1) };
  });
}
/** The mean position of a face's vertices. */
const faceCentre = (g, f) => { const c = [0, 0, 0]; let n = 0; for (let t = f.i; t < f.i + f.ic; t++) { const v = g.idx[t]; c[0] += g.pos[v * 3]; c[1] += g.pos[v * 3 + 1]; c[2] += g.pos[v * 3 + 2]; n++; } return c.map((x) => x / (n || 1)); };
/** The mean height of a face's vertices. */
const faceY = (g, f) => { let s = 0, n = 0; for (let t = f.i; t < f.i + f.ic; t++) { s += g.pos[g.idx[t] * 3 + 1]; n++; } return s / (n || 1); };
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
  // X2: a face whose boundary touches itself (a keyhole round an opening) or whose inset turns over covers a different
  // area once rebuilt (a hole filled in): keep the flat cavity face instead
  const triA = (A, B, C) => len(crs(sub(B, A), sub(C, A))) / 2, at = (arr, i) => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]];
  let a0 = 0, a1 = 0;
  for (let t = f.i; t < f.i + f.ic; t += 3) a0 += triA(P(g.idx[t]), P(g.idx[t + 1]), P(g.idx[t + 2]));
  for (let t = i0; t < dst.idx.length; t += 3) a1 += triA(at(dst.pos, dst.idx[t]), at(dst.pos, dst.idx[t + 1]), at(dst.pos, dst.idx[t + 2]));
  if (Math.abs(a1 - a0) > 0.005 * a0 + 1e-12) { dst.pos.length = base * 3; dst.nrm.length = base * 3; dst.uv.length = base * 2; dst.idx.length = i0; return false; }
  dst.faces.push({ ...f, n: f.n.slice(), v: base, vc: dst.pos.length / 3 - base, i: i0, ic: dst.idx.length - i0, mode: 0 }); // mode 0: the ramp UVs are kept (no world tiling)
  return true;
}
/**
 * Re-texture a mesh by form: wear {edges?, cavity?, streaks?, seed?, gradient?:true, reach?:0.8} (0..1 each).
 * Cavity faces darken as a gradient into their concave creases (gradient:false = the whole face, as before).
 * Run again on a mesh it already wore (after a cut), it starts from the base textures. -> a new mesh, same outline.
 */
export function formWear(mesh, wear, pre = null) {
  const o = { edges: clamp01(Number(wear.edges ?? 0)), cavity: clamp01(Number(wear.cavity ?? 0)), streaks: clamp01(Number(wear.streaks ?? 0)), seed: Math.round(Number(wear.seed ?? 1)) || 1,
    grime: clamp01(grimeAmount(wear.grime)), gspec: wear.grime && typeof wear.grime === 'object' ? wear.grime : null, layers: wear.layers !== false, scuffs: clamp01(Number(wear.scuffs ?? 0)), dust: clamp01(Number(wear.dust ?? 0)), flank: clamp01(Number(wear.flank ?? 0)), scale: Math.max(0.05, Math.min(50, Number(wear.scale ?? 1.2) || 1.2)), light: wear.light === true };
  // X12: a styled grime scatters (large tile, per-face offset and turn, collect) unless grime.scatter:false
  o.scatter = !!(o.gspec && o.gspec.scatter !== false && o.grime > 0);
  const collect = o.scatter && o.gspec.collect ? o.gspec.collect : null;
  if (!o.edges && !o.cavity && !o.streaks && !o.grime && !o.scuffs && !o.dust && !o.flank) return mesh;
  // RL1: the lowest third of the part (for flank grime), from its bounds
  let y0 = Infinity, y1 = -Infinity;
  let z0 = Infinity, z1 = -Infinity;
  if (o.flank || collect) for (const g of mesh.groups.values()) for (let i = 1; i < g.pos.length; i += 3) { y0 = Math.min(y0, g.pos[i]); y1 = Math.max(y1, g.pos[i]); z0 = Math.min(z0, g.pos[i + 1]); z1 = Math.max(z1, g.pos[i + 1]); }
  const box = { y0, y1, z0, z1 }, ts = curTexelScale();
  if (o.scatter) {   // X12: the feature scale from the part's (or the whole mass's: wear.size_m) largest side
    let m = Number(wear.size_m) || 0;
    if (!m) { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i++) { lo[i % 3] = Math.min(lo[i % 3], g.pos[i]); hi[i % 3] = Math.max(hi[i % 3], g.pos[i]); } m = Math.max(0, ...hi.map((h, k) => h - lo[k])) / UNITS_PER_METRE; }
    o.fs = Math.round(20 * Math.max(0.25, Math.min(1, m / 2))) / 20;
  }
  const low = y0 + (y1 - y0) / 3;
  const grad = wear.gradient !== false, reach = Math.max(0.05, Math.min(1, Number(wear.reach ?? 0.8) || 0.8));
  // FM2: pre = face kinds classified on a larger mesh (a form mass whose faces carry several materials)
  const kinds = pre ?? new Map(classifyFaces(mesh).map((r) => [r.f, r]));
  const out = new Mesh();
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) { out.groups.set(g.overlay ? `ov:${g.tex.key}` : g.tex.key, g); continue; }
    // X1: variants of the plain texture under any painted-metal wear (wearRoot): a smudged face and its plain twin share them
    const base = g.tex.wearBase ?? g.tex, V = variants(base.wearRoot ?? base, o);
    for (const f of g.faces) {
      const r = kinds.get(f), k = r?.kind;
      // X12: collect: a face where dirt gathers takes the heavy variant of the same tile, a clean one the light variant
      let c = null, Vg = V;
      if (o.scatter) { c = faceCentre(g, f); if (collect) { const l = collectLevel(collectScore(collect, r, c, f.n || [0, 1, 0], box)); if (l !== 1) Vg = variants(base.wearRoot ?? base, { ...o, level: l }); } }
      if (k === 'cavity' && o.cavity && grad && r.cav.length && gradientFace(out.group(V.ramp), g, f, r.cav, r.width, reach)) continue;
      let tex = k === 'edge' && o.edges ? (base.wornEdge ? base : V.edge) : k === 'cavity' && o.cavity ? V.cavity : (k === 'wall' || k === 'cavity') && V.streak ? (Vg.gstreak ?? V.streak) : base;
      if (tex === base && !(k === 'edge' && o.edges && base.wornEdge) && (V.grime || V.dust || V.flank)) {   // X1: a texture with its own worn edge keeps it   // RL1: plain faces take the grime family
        const n = f.n || [0, 1, 0];
        if (V.dust && n[1] > 0.65) tex = Vg.dust;
        else if (V.flank && Math.abs(n[1]) < 0.5 && faceY(g, f) < low) tex = Vg.flank;
        else if (V.grime) tex = Vg.grime;
      }
      const scat = o.scatter && tex && tex.uvW !== undefined && (tex === Vg.grime || tex === Vg.gstreak || tex === Vg.dust || tex === Vg.flank);
      const dst = out.group(tex), b0 = dst.pos.length / 3, i0 = dst.idx.length, map = new Map();
      for (let t = f.i; t < f.i + f.ic; t++) {
        const vi = g.idx[t];
        if (!map.has(vi)) { map.set(vi, dst.pos.length / 3); dst.pos.push(g.pos[vi * 3], g.pos[vi * 3 + 1], g.pos[vi * 3 + 2]); dst.nrm.push(g.nrm[vi * 3], g.nrm[vi * 3 + 1], g.nrm[vi * 3 + 2]); dst.uv.push(g.uv[vi * 2], g.uv[vi * 2 + 1]); }
        dst.idx.push(map.get(vi));
      }
      const nf = { ...f, n: f.n.slice(), v: b0, vc: dst.pos.length / 3 - b0, i: i0, ic: dst.idx.length - i0 };      if (scat) {   // X12: world UVs (mode 1: recomputed after placement) at this face's own offset and turn
        nf.mode = 1; nf.uvo = faceScatter(c, nf.n, o.seed, !(tex === Vg.gstreak || o.gspec.style === 'streak' || o.gspec.style === 'cloud'));
        scatterUV(dst, nf, ts);
      }
      dst.faces.push(nf);
    }
  }
  if (mesh.notes) out.notes = mesh.notes;
  return out;
}