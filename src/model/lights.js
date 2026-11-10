// Light parts (baked lighting + light_<n> nodes) and vertex paint colours (moved from model3d.js).
import { parseColor } from '../color.js';
import { cross, norm, applyP, det3 } from './math.js';

// ---------- light markers (baked lighting), vertex paint ----------
const unit01 = (v, name) => { const x = Number(v); if (!(x >= 0 && x <= 1)) throw new Error(`${name} must be 0..1`); return x; };
/** paint:"#rrggbb[aa]" -> linear RGBA 0..1 (glTF COLOR_n is linear). */
function paintColor(v) {
  const m = typeof v === 'string' && v.match(/^#?([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (!m) throw new Error(`paint must be "#rrggbb" or "#rrggbbaa" (got ${JSON.stringify(v)})`);
  const n = parseInt(m[1], 16), lin = (c) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255), m[2] ? parseInt(m[2], 16) / 255 : 1].map((x) => +x.toFixed(5));
}
const rgb01 = (v, what) => {
  const m = typeof v === 'string' && v.match(/^#?([0-9a-f]{6})$/i);
  if (!m) { // other colour forms the light builder accepts (#rgb, #rrggbbaa, names)
    let c = null;
    try { c = parseColor(v); } catch { /* reported below */ }
    if (!c) throw new Error(`${what} must be "#rrggbb"`);
    return [c[0] / 255, c[1] / 255, c[2] / 255];
  }
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
/** light part -> {kind, pos (px), dir, u? (area width axis), color (0..1), intensity, range px, size?, cone?, part}. */
function placeLight(p, M, i) {
  const kind = p.kind ?? 'point';
  if (!['point', 'area', 'spot'].includes(kind)) throw new Error('light kind must be point, area or spot');
  const intensity = Number(p.intensity ?? 1), range = Number(p.range ?? 128);
  if (!(intensity >= 0) || !(range > 0)) throw new Error('light intensity must be >= 0 and range > 0 px');
  const d0 = p.dir ?? [0, -1, 0];
  if (!Array.isArray(d0) || d0.length !== 3 || d0.some((v) => !Number.isFinite(Number(v)))) throw new Error('light dir must be [x,y,z]');
  const L = { kind, pos: [0, 0, 0], dir: norm(d0.map(Number)), color: rgb01(p.color ?? '#ffffff', 'light color'), intensity, range, part: i };
  if (kind === 'area') {
    const s = p.size ?? [16, 16];
    if (!Array.isArray(s) || s.length !== 2 || !(s[0] > 0 && s[1] > 0)) throw new Error('area light size must be [w, h] px');
    L.size = s.map(Number);
    L.u = Math.abs(L.dir[1]) > 0.9 ? [1, 0, 0] : norm(cross([0, 1, 0], L.dir));
  }
  if (kind === 'spot') { L.cone = Number(p.cone ?? p.angle ?? 45); if (!(L.cone > 0 && L.cone < 180)) throw new Error('spot cone must be 0..180 deg'); }
  return moveLight(L, M, i);
}
const dirBy = (M, d) => [M[0] * d[0] + M[1] * d[1] + M[2] * d[2], M[4] * d[0] + M[5] * d[1] + M[6] * d[2], M[8] * d[0] + M[9] * d[1] + M[10] * d[2]];
function moveLight(L, M, i) {
  const out = { ...L, pos: applyP(M, L.pos), dir: norm(dirBy(M, L.dir)), part: i };
  if (L.u) out.u = norm(dirBy(M, L.u));
  if (L.size) { const k = Math.cbrt(Math.abs(det3(M))) || 1; out.size = L.size.map((v) => v * k); }
  return out;
}

export { unit01, paintColor, placeLight, moveLight };
