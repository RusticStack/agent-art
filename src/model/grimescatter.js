// X12 item 1: grime that does not repeat. X9's styled grime was one 0.5 m tile laid world-aligned on every face, so a
// hull showed a grid of identical dot pairs (speckle) or identical blobs (patchy). Here:
// - a large tile (grime.scale m, default 3 m; up to 1024 texels, so its texel size is decoupled from the model's),
//   whose marks are placed at random (no cell grid), vary in size, density, opacity and edge (soft and hard mixed),
//   with a slow density field across the tile so no two regions look alike;
// - per-face scatter: every face samples the tile at its own seeded offset and turn (streaky styles mirror only),
//   so neighbouring faces never show the same patch and a seam is not a straight repeat;
// - collect: dirt gathers where it would ("edges" | "creases" | "low" | "rear", one or a list): each face scores 0..1
//   and takes a light, normal or heavy variant of the same tile.
// Marks are sized in metres from the tile's own texels per metre, so a speckle dot is the same size on a blueprint
// part and on a form mass. grime.scatter:false = the X9 field and tiling. Pure, deterministic by seed.
import { hash3 } from '../util.js';
import { dot } from './math.js';
import { tileBasis } from './faces.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const COLLECT = ['edges', 'creases', 'low', 'rear'];
export const TILE_CAP = 1024;

/** Smooth value noise on a tiling lattice of c x c cells over an N tile (wraps), 0..1. */
function vn(x, y, N, c, seed) {
  const fx = (x * c) / N, fy = (y * c) / N, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const h = (i, j) => hash3(((i % c) + c) % c, ((j % c) + c) % c, seed);
  const u = tx * tx * (3 - 2 * tx), w = ty * ty * (3 - 2 * ty);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - w) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * w;
}
/** As vn with its own cell count along y (a stretched pattern that still wraps). */
function vn2(x, y, N, cx, cy, seed) {
  const fx = (x * cx) / N, fy = (y * cy) / N, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const h = (i, j) => hash3(((i % cx) + cx) % cx, ((j % cy) + cy) % cy, seed);
  const u = tx * tx * (3 - 2 * tx), w = ty * ty * (3 - 2 * ty);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - w) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * w;
}
/** Tiling fbm with features about `m` metres (tile T metres, N texels), 0..1. */
function fbmM(x, y, N, T, m, seed, oct = 3) {
  let s = 0, a = 0.55, t = 0;
  for (let o = 0; o < oct; o++) { const c = Math.max(1, Math.round((T / m) * 2 ** o)); s += vn(x, y, N, c, seed + o * 101) * a; t += a; a *= 0.5; }
  return s / t;
}
/** A lognormal-ish pick between lo and hi (most near lo, a few large). */
const skew = (u, lo, hi) => lo + (hi - lo) * u ** 2.2;

/** The default tile of a styled grime (metres): grime.scale, else the larger of the wear scale and 3 m. */
export const grimeTileM = (spec, wearScale = 1.2) => Number(spec?.scale) || Math.max(3, wearScale);

/**
 * The darkness field (0..1 per texel, N x N, tiling) of a styled grime on a tile of T metres. tpm = N / T. level
 * scales coverage and strength (collect variants: 0.35 light, 1 normal, 2.2 heavy).
 */
export function grimeField2(spec, N, seed, T, level = 1) {
  const out = new Float32Array(N * N), s = (spec.seed ?? seed) | 0, tpm = N / T, cov = clamp01((spec.coverage ?? 0.3) * level);
  // a slow density field: some regions of the tile carry two to three times the marks of others
  const D = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) D[y * N + x] = sstep(0.2, 0.8, fbmM(x, y, N, T, 1.4, s * 3 + 5, 2));
  const dens = (x, y) => D[(((Math.floor(y) % N) + N) % N) * N + (((Math.floor(x) % N) + N) % N)];
  const stamp = (px, py, r, v, hard) => {   // one dot: hard (a crisp fleck) or soft (a falloff over its radius)
    const R = r + 1.5;
    for (let y = Math.floor(py - R); y <= Math.ceil(py + R); y++) for (let x = Math.floor(px - R); x <= Math.ceil(px + R); x++) {
      const d = Math.hypot(x + 0.5 - px, y + 0.5 - py), e = hard ? clamp01(r + 0.5 - d) : clamp01(1 - d / (r + 0.5)) ** 1.5;
      if (e <= 0) continue;
      const i = (((y % N) + N) % N) * N + (((x % N) + N) % N);
      out[i] = Math.max(out[i], v * e);
    }
  };
  if (spec.style === 'speckle') {
    // clusters at random places (no grid), radius 3-30 cm, dots 0.4-3 cm in metres, plus lone flecks
    const area = T * T, nc = Math.round(area * 9 * cov);
    for (let k = 0; k < nc; k++) {
      const cx = hash3(k, 1, s * 31) * N, cy = hash3(k, 2, s * 31) * N;
      if (hash3(k, 3, s * 31) > 0.25 + 0.95 * dens(cx, cy)) continue;
      const R = skew(hash3(k, 4, s * 31), 0.03, 0.3) * tpm, dots = Math.max(1, Math.round(2 + (R / tpm / 0.3) * 22 * (0.4 + hash3(k, 5, s * 31)))), hard = hash3(k, 6, s * 31) < 0.6;
      const op = 0.35 + 0.65 * hash3(k, 7, s * 31);
      for (let j = 0; j < dots; j++) {
        const a = hash3(j, k, s * 37) * Math.PI * 2, d = R * Math.sqrt(hash3(j, k, s * 41)), r = Math.max(0.5, skew(hash3(j, k, s * 43), 0.003, 0.025) * tpm);
        stamp(cx + Math.cos(a) * d, cy + Math.sin(a) * d * (0.6 + 0.8 * hash3(j, k, s * 47)), r, op * (0.5 + 0.5 * hash3(j, k, s * 53)), hard || hash3(j, k, s * 59) < 0.3);
      }
    }
    const lone = Math.round(area * 60 * cov);
    for (let k = 0; k < lone; k++) { const x = hash3(k, 11, s * 61) * N, y = hash3(k, 12, s * 61) * N; if (hash3(k, 13, s * 61) < 0.3 + 0.7 * dens(x, y)) stamp(x, y, Math.max(0.5, skew(hash3(k, 14, s * 61), 0.002, 0.01) * tpm), 0.3 + 0.6 * hash3(k, 15, s * 61), hash3(k, 16, s * 61) < 0.7); }
    // a faint smudge under the densest regions (dirt film the flecks sit in)
    for (let i = 0; i < N * N; i++) { const x = i % N, y = (i / N) | 0; out[i] = Math.max(out[i], 0.22 * Math.min(1.2, level) * sstep(0.62 - 0.1 * level, 0.95, D[i] * fbmM(x, y, N, T, 0.35, s * 7, 2) * 1.6)); }
  } else if (spec.style === 'patchy') {
    // domain-warped noise, coverage varying with the density field, edges hard in some places and soft in others
    const P = new Float32Array(N * N), H = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const wx = (fbmM(x, y, N, T, 0.6, s * 11, 2) - 0.5) * 0.35 * tpm, wy = (fbmM(x, y, N, T, 0.6, s * 13, 2) - 0.5) * 0.35 * tpm;
      const i = y * N + x;
      P[i] = fbmM(x + wx, y + wy, N, T, 0.45, s * 71, 4) + (D[i] - 0.5) * 0.35;
      H[i] = fbmM(x, y, N, T, 0.8, s * 17, 2);
    }
    const lvl = Float32Array.from(P).sort()[Math.min(N * N - 1, Math.floor((1 - cov) * N * N))];
    for (let i = 0; i < N * N; i++) {
      const x = i % N, y = (i / N) | 0, k = 6 + 40 * sstep(0.35, 0.65, H[i]);   // edge sharpness: 6 soft .. 46 hard
      const edge = clamp01((P[i] - lvl) * k + 0.5);
      out[i] = edge * (0.45 + 0.55 * fbmM(x, y, N, T, 0.06, s * 79, 2));
    }
    // satellite flecks round the patches
    const n = Math.round(T * T * 40 * cov);
    for (let k = 0; k < n; k++) { const x = hash3(k, 21, s * 83) * N, y = hash3(k, 22, s * 83) * N; if (P[(Math.floor(y) % N) * N + (Math.floor(x) % N)] > lvl - 0.08) stamp(x, y, Math.max(0.5, skew(hash3(k, 23, s * 83), 0.003, 0.02) * tpm), 0.4 + 0.5 * hash3(k, 24, s * 83), hash3(k, 25, s * 83) < 0.5); }
  } else if (spec.style === 'streak') {
    // runs at random positions (no column grid), width 0.4-3 cm, soft across their width, length and strength varying
    const across = spec.dir === 'across', up = spec.dir === 'up', n = Math.round(T * 22 * cov);
    for (let c = 0; c < n; c++) {
      const a0 = hash3(c, 0, s * 89) * N, start = hash3(c, 4, s * 89) * N;
      if (hash3(c, 5, s * 89) > 0.3 + 0.9 * dens(across ? start : a0, across ? a0 : start)) continue;
      const len = skew(hash3(c, 1, s * 89), 0.1, 1.6) * tpm, w = Math.max(0.6, skew(hash3(c, 2, s * 89), 0.004, 0.03) * tpm), str = 0.35 + 0.65 * hash3(c, 3, s * 89), wob = hash3(c, 6, s * 89) * 0.04 * tpm;
      for (let t = 0; t < len; t++) {
        const f = str * (1 - t / len) ** 1.4, ac = a0 + Math.sin(t / (0.2 * tpm) + c) * wob;
        for (let j = -Math.ceil(w); j <= Math.ceil(w); j++) {
          const e = clamp01(1 - Math.abs(j) / (w + 0.5)), a = Math.floor(ac + j), b = Math.floor(start + (up ? -t : t));
          const i = across ? (((a % N) + N) % N) * N + (((b % N) + N) % N) : (((b % N) + N) % N) * N + (((a % N) + N) % N);
          out[i] = Math.max(out[i], f * e);
        }
      }
    }
  } else {   // cloud: soft smudges about 0.25 m, stretched downward a little, density varying
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      // Y7: stretched downward by fewer cells along y (scaling y broke the wrap: a straight seam across a face)
      let f = 0, am = 0.55, tot = 0;
      for (let o = 0; o < 4; o++) { const c = Math.max(1, Math.round((T / 0.25) * 2 ** o)); f += vn2(x, y, N, c, Math.max(1, Math.round(c * 0.6)), s * 97 + o * 101) * am; tot += am; am *= 0.5; }
      const i = y * N + x, v = clamp01((f / tot - 0.5) * 1.7 + 0.5);   // the X9 cloud's contrast stretch
      out[i] = sstep(0.35, 0.95, v + (D[i] - 0.5) * 0.3 * level);
    }
  }
  return out;
}

/**
 * The scatter of one face: {o:[du, dv], r (radians), m (mirror u)} from its centre and the seed. Streaky styles (streak,
 * cloud and any texture with streaks) only mirror and shift, so runs still go down.
 */
export function faceScatter(c, n, seed, iso) {
  const q = (v) => Math.round(v * 8) | 0;
  const h = (k) => hash3(q(c[0]) * 73856093 ^ q(c[2]) * 19349663, q(c[1]) * 83492791 ^ (q(n[0] * 4) * 7 + q(n[1] * 4) * 13 + q(n[2] * 4) * 29), (seed * 977 + k) | 0);
  return { o: [h(1), h(2)], r: iso ? h(3) * Math.PI * 2 : 0, m: h(4) < 0.5 };
}

/** World UVs of a scattered face (mode 1 with f.uvo): the tile basis turned by r, mirrored by m, shifted by o. */
export function scatterUV(g, f, ts) {
  const W = g.tex.uvW ?? g.tex.width, H = g.tex.uvH ?? g.tex.height, { t, b } = tileBasis(f.n), { o, r, m } = f.uvo;
  const cr = Math.cos(r), sr = Math.sin(r), T = [t[0] * cr + b[0] * sr, t[1] * cr + b[1] * sr, t[2] * cr + b[2] * sr], B = [b[0] * cr - t[0] * sr, b[1] * cr - t[1] * sr, b[2] * cr - t[2] * sr];
  for (let v = f.v; v < f.v + f.vc; v++) {
    const p = [g.pos[v * 3], g.pos[v * 3 + 1], g.pos[v * 3 + 2]], u = (dot(p, T) * ts) / W;
    g.uv[v * 2] = (m ? -u : u) + o[0]; g.uv[v * 2 + 1] = (-dot(p, B) * ts) / H + o[1];
  }
}

/** Check collect: a name or a list of COLLECT names -> a list. */
export function checkCollect(v, where) {
  const L = Array.isArray(v) ? v : [v];
  for (const x of L) if (!COLLECT.includes(x)) throw new Error(`${where} grime.collect must be ${COLLECT.map((c) => `"${c}"`).join('|')} or a list of them, got ${JSON.stringify(x)}`);
  return L;
}

/**
 * How much dirt a face collects, 0..1 (0.5 = average), for the asked kinds: edges = next to convex creases, creases =
 * next to concave creases or inside a recess, low = low on the part, rear = toward -z (the back; glTF front is +z).
 * r = the face's classify record {convexR, concaveR, kind}; c = its centre; box = {y0, y1, z0, z1}.
 */
export function collectScore(kinds, r, c, n, box) {
  let s = 0;
  for (const k of kinds) {
    let v = 0.25;
    if (k === 'edges') v = r?.kind === 'edge' ? 1 : clamp01((r?.convexR ?? 0) * 2.2);
    else if (k === 'creases') v = r?.kind === 'cavity' ? 1 : clamp01((r?.concaveR ?? 0) * 3.5);
    else if (k === 'low') v = box.y1 > box.y0 ? clamp01(1 - (c[1] - box.y0) / (box.y1 - box.y0)) ** 1.3 : 0.5;
    else if (k === 'rear') v = Math.max(box.z1 > box.z0 ? clamp01(1 - (c[2] - box.z0) / (box.z1 - box.z0)) ** 1.3 : 0.5, clamp01(-n[2]) * 0.8);
    s = Math.max(s, v);
  }
  return s;
}
/** A score -> a variant level: 0 light (x0.35), 1 normal, 2 heavy (x2.2). */
export const collectLevel = (s) => (s >= 0.62 ? 2 : s <= 0.3 ? 0 : 1);
export const LEVELS = [0.35, 1, 2.2];
