// X9: grime styles. grime was one soft cloudy marble pattern (now style "cloud", still the default for a plain number).
// grime:{amount, style:"speckle"|"patchy"|"streak"|"cloud", scale m, contrast, coverage, dir, seed} adds sparse dark
// speckle clusters, hard-edged patchy panels and directional streaks; each returns a darkness field (0..1 per texel) on
// the tiling grime texture of wearform.js. Pure, deterministic by seed.
import { hash3 } from '../util.js';
import { checkCollect } from './grimescatter.js';

export const GRIME_STYLES = ['cloud', 'speckle', 'patchy', 'streak'];
const FIELDS = ['amount', 'style', 'scale', 'contrast', 'coverage', 'dir', 'seed', 'collect', 'scatter', 'preset', 'calibrate'];   // X12: collect, scatter; Y7: preset, calibrate
/**
 * Y7: named soiling levels. One word sets soft smudges (cloud grime that gathers in creases), scuffed edges and seam
 * dirt together; a field given beside it wins. clean = nothing at all (also the role's wear amount).
 */
export const GRIME_PRESETS = {
  clean: { grime: { amount: 0, style: 'cloud' }, wear: 0, edges: 0, cavity: 0, scuffs: 0, streaks: 0, dust: 0, flank: 0 },
  used: { grime: { amount: 0.25, style: 'cloud', collect: ['creases'] }, edges: 0.2, cavity: 0.25, scuffs: 0.15 },
  worn: { grime: { amount: 0.5, style: 'cloud', collect: ['creases'] }, edges: 0.35, cavity: 0.4, scuffs: 0.3 },
  filthy: { grime: { amount: 0.75, style: 'cloud', collect: ['creases', 'low'] }, edges: 0.45, cavity: 0.6, scuffs: 0.4, streaks: 0.3 },
};
const presetErr = (where, v) => new Error(`${where} grime.preset must be ${Object.keys(GRIME_PRESETS).map((k) => `"${k}"`).join('|')}, got ${JSON.stringify(v)}`);
/**
 * A wear record or material role with grime:{preset} -> the same record with the preset's fields filled in where the
 * record gives none (clean sets them all to 0). Other records come back as they are.
 */
export function applyGrimePreset(rec, where = '') {
  const g = rec && rec.grime;
  if (!g || typeof g !== 'object' || Array.isArray(g) || g.preset === undefined) return rec;
  const P = GRIME_PRESETS[g.preset];
  if (!P) throw presetErr(where, g.preset);
  const out = { ...rec };
  if (g.preset === 'clean') {
    for (const k of Object.keys(P)) if (k !== 'grime' && k !== 'wear') out[k] = 0;
    if ('amount' in out) out.amount = 0;
    if ('wear' in out || !('amount' in out)) out.wear = 0;
    out.grime = 0;
    return out;
  }
  for (const k of Object.keys(P)) if (k !== 'grime' && out[k] === undefined) out[k] = P[k];
  return out;
}
/**
 * Y7: the calibrated amount curve of a styled grime. Mean darkening of a plain face at amount a (contrast 1):
 * 0.25 -> 4.6 %, 0.5 -> 12 %, 0.75 -> 21 %, 1 -> 32 %; no texel darker than kmax (never black).
 */
export const grimeTarget = (a, contrast = 1) => ({ mean: 0.32 * a ** 1.4 * contrast, kmax: Math.min(0.8, (0.3 + 0.3 * a) * Math.max(0.5, contrast)) });
/** Coverage at an amount: the given coverage is the share at amount 0.5; it spreads with the amount. */
export const grimeCoverage = (cov, a, style) => clamp01(cov * (Math.max(0.05, a) / 0.5) ** (style === 'patchy' ? 0.5 : 0.8) * (style === 'speckle' || style === 'streak' ? 2 : 1));   // sparse marks: twice as many, so they carry the soiling, not the film
const DIRS = ['down', 'up', 'across'];
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** The amount of a grime value (a number or {amount}). */
export const grimeAmount = (v) => (v && typeof v === 'object' ? Number(v.amount ?? 0.5) : Number(v ?? 0)) || 0;

/**
 * Check a grime value: a number 0..1 (the old cloud grime) or {amount 0..1 (default 0.5), style, scale m 0.05..50,
 * contrast 0..2 (default 1), coverage 0..1 (share of the surface the marks cover), dir "down"|"up"|"across" (streak),
 * seed}. -> the value (an object normalised) or throws an error naming the fix.
 */
export function checkGrime(v, where) {
  if (v === undefined || v === null) return v;
  if (typeof v === 'number') { if (!(v >= 0 && v <= 1)) throw new Error(`${where} grime must be 0..1 (0.3 = subtle) or {amount, style:"${GRIME_STYLES.join('"|"')}", scale, contrast, coverage, dir, seed}`); return v; }
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error(`${where} grime must be 0..1 or {amount, style:"speckle"|"patchy"|"streak"|"cloud", ..}`);
  for (const k of Object.keys(v)) if (!FIELDS.includes(k)) throw new Error(`${where} grime has no "${k}"; fields: ${FIELDS.join(', ')}`);
  const num = (k, lo, hi, d) => { if (v[k] === undefined) return d; const x = v[k]; if (typeof x !== 'number' || !(x >= lo && x <= hi)) throw new Error(`${where} grime.${k} must be ${lo}..${hi}, got ${JSON.stringify(x)}`); return x; };
  if (v.preset !== undefined && !GRIME_PRESETS[v.preset]) throw presetErr(where, v.preset);
  if (v.calibrate !== undefined && typeof v.calibrate !== 'boolean') throw new Error(`${where} grime.calibrate must be true or false (false = the amount curve before the calibration: cloud faint, patchy near black at 0.9)`);
  if (v.preset !== undefined) v = { ...GRIME_PRESETS[v.preset].grime, ...v };
  const style = v.style ?? 'speckle';
  if (!GRIME_STYLES.includes(style)) throw new Error(`${where} grime.style must be one of ${GRIME_STYLES.join(', ')}, got ${JSON.stringify(style)}`);
  if (v.scatter !== undefined && typeof v.scatter !== 'boolean') throw new Error(`${where} grime.scatter must be true or false (false = the X9 tiling: one tile laid the same way on every face)`);
  const dir = v.dir ?? 'down';
  if (!DIRS.includes(dir)) throw new Error(`${where} grime.dir must be ${DIRS.join(', ')}, got ${JSON.stringify(dir)}`);
  return { amount: num('amount', 0, 1, 0.5), style, ...(v.scale !== undefined ? { scale: num('scale', 0.05, 50) } : {}), contrast: num('contrast', 0, 2, 1), coverage: num('coverage', 0, 1, style === 'patchy' ? 0.35 : 0.3), dir, ...(v.seed !== undefined ? { seed: Math.round(num('seed', -1e9, 1e9)) } : {}), ...(v.collect !== undefined ? { collect: checkCollect(v.collect, where) } : {}), ...(v.scatter === false ? { scatter: false } : {}), ...(v.preset !== undefined ? { preset: v.preset } : {}), ...(v.calibrate === false ? { calibrate: false } : {}) };
}

/** A short label: "0.5" or "speckle 0.6". */
export const grimeLabel = (v) => (v && typeof v === 'object' ? `${v.preset ? `${v.preset}: ` : ''}${v.style ?? 'speckle'} ${v.amount ?? 0.5}` : String(v));

/** Smooth value noise on a tiling N x N lattice (wraps), 0..1. */
function tnoise(x, y, N, cx, cy, seed) {
  const fx = (x * cx) / N, fy = (y * cy) / N, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const h = (i, j) => hash3(((i % cx) + cx) % cx, ((j % cy) + cy) % cy, seed);
  const u = tx * tx * (3 - 2 * tx), w = ty * ty * (3 - 2 * ty);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - w) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * w;
}

/**
 * The darkness field of a styled grime on an N x N tile: Float32Array of 0..1 (1 = the darkest mark). Sharp marks, not
 * a soft cloud: speckle = clusters of small dark dots in a share `coverage` of cells; patchy = hard-edged panels of
 * grime with a mottled inside; streak = runs from one edge of the tile along dir.
 */
export function grimeField(spec, N, seed, tpm = N / 1.2) {   // tpm = texels per metre of the tile
  const out = new Float32Array(N * N), s = (spec.seed ?? seed) | 0, cov = clamp01(spec.coverage ?? 0.3);
  if (spec.style === 'speckle') {
    const C = Math.max(1, Math.round(N / (0.3 * tpm))), cell = N / C;   // cluster cells about 0.3 m
    for (let cy = 0; cy < C; cy++) for (let cx = 0; cx < C; cx++) {
      if (hash3(cx, cy, s * 31) > cov) continue;   // a share (coverage) of the cells hold a cluster
      const ox = (cx + 0.2 + 0.6 * hash3(cx, cy, s * 37)) * cell, oy = (cy + 0.2 + 0.6 * hash3(cx, cy, s * 41)) * cell, R = cell * (0.25 + 0.35 * hash3(cx, cy, s * 43));
      const dots = 4 + Math.floor(8 * hash3(cx, cy, s * 47));
      for (let k = 0; k < dots; k++) {
        const a = hash3(k, cx * 7 + cy, s * 53) * Math.PI * 2, d = R * Math.sqrt(hash3(k, cx * 7 + cy, s * 59)), r = Math.max(0.6, tpm * (0.008 + 0.017 * hash3(k, cx + cy * 7, s * 61)));   // dots 0.8-2.5 cm
        const px = ox + Math.cos(a) * d, py = oy + Math.sin(a) * d, v = 0.55 + 0.45 * hash3(k, cy, s * 67);
        for (let y = Math.floor(py - r - 1); y <= Math.ceil(py + r + 1); y++) for (let x = Math.floor(px - r - 1); x <= Math.ceil(px + r + 1); x++) {
          const e = r + 0.5 - Math.hypot(x + 0.5 - px, y + 0.5 - py);
          if (e <= 0) continue;
          const i = (((y % N) + N) % N) * N + (((x % N) + N) % N);
          out[i] = Math.max(out[i], v * Math.min(1, e));
        }
      }
    }
  } else if (spec.style === 'patchy') {
    const P = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) P[y * N + x] = tnoise(x, y, N, 3, 3, s * 71) * 0.45 + tnoise(x, y, N, 7, 7, s * 73) * 0.4 + tnoise(x, y, N, 17, 17, s * 75) * 0.15;
    const lvl = Float32Array.from(P).sort()[Math.min(N * N - 1, Math.floor((1 - cov) * N * N))];   // the share coverage lies above it
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = P[y * N + x];
      const edge = clamp01((p - lvl) * 40 + 0.5);   // a hard edge where the noise crosses the coverage level
      out[y * N + x] = edge * (0.6 + 0.4 * tnoise(x, y, N, 23, 23, s * 79));
    }
  } else if (spec.style === 'streak') {
    const across = spec.dir === 'across', up = spec.dir === 'up', cols = Math.max(4, Math.round(N / (0.05 * tpm)));   // a run every 5 cm at most
    for (let c = 0; c < cols; c++) {
      if (hash3(c, 0, s * 83) > cov * 1.4) continue;
      const len = 0.25 + 0.7 * hash3(c, 1, s * 83), w = Math.max(1, Math.round(tpm * (0.006 + 0.014 * hash3(c, 2, s * 83)))), str = 0.5 + 0.5 * hash3(c, 3, s * 83), start = hash3(c, 4, s * 83) * N;
      for (let t = 0; t < len * N; t++) {
        const f = str * (1 - t / (len * N)) ** 1.5;   // darkest at its source edge, fading along dir
        for (let j = 0; j < w; j++) {
          const a = Math.floor((c * N) / cols + j) % N, b = Math.floor(start + (up ? -t : t) + N * 4) % N;
          const i = across ? a * N + b : b * N + a;
          out[i] = Math.max(out[i], f);
        }
      }
    }
  }
  return out;
}
