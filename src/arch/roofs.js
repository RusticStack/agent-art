// T3 (B4): gable, hip and shell roofs on any footprint (L-shaped, polygonal, curved), from a weighted straight skeleton
// (src/arch/skeleton.js). hip: every eave edge slopes at the pitch. gable: the ends (edges with two convex corners that
// are shorter than both neighbours, or roof.gables:[edge indices]) stay vertical: a gable wall closes each one. shell:
// the same faces curved by a profile over the distance from the eave (segments = bands), ends vertical like a gable.
// The roof is one bevel-ready plate per face (hard edges), overhang on every eave and rake; walls under the gables use
// the tier's wall material. Rectangular footprints keep the box roof of building.js (same shapes).
import { materialFields } from '../model/blueprint.js';
import { offsetOutline } from '../place/plan.js';
import { skeleton, liftFaces, cleanLoop, area2 } from './skeleton.js';

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const plate3 = (pts, t, toward, fields, extra = {}) => ({ type: 'plate', points: pts.map((p) => p.map(r4)), t: r4(t), grow: 'out', toward: toward.map(r4), ...fields, ...extra });

/** Is a footprint a rectangle (4 corners, right angles)? */
export function isRect(P) {
  if (P.length !== 4) return false;
  return P.every((b, i) => { const a = P[(i + 3) % 4], c = P[(i + 1) % 4], u = [b[0] - a[0], b[1] - a[1]], v = [c[0] - b[0], c[1] - b[1]]; return Math.abs(u[0] * v[0] + u[1] * v[1]) < 1e-6 * Math.hypot(...u) * Math.hypot(...v); });
}
/** The edge speeds of a roof: 0 for gable ends (given or found), 1 for eaves. */
export function roofSpeeds(P, kind, gables) {
  const n = P.length, L = P.map((a, i) => Math.hypot(P[(i + 1) % n][0] - a[0], P[(i + 1) % n][1] - a[1]));
  if (kind === 'hip') return P.map(() => 1);
  if (Array.isArray(gables)) {
    if (!gables.every((g) => Number.isInteger(g) && g >= 0 && g < n)) throw new Error(`roof gables must be edge indices 0..${n - 1} (edge i runs from footprint point i to i+1)`);
    return P.map((_, i) => (gables.includes(i) ? 0 : 1));
  }
  const conv = P.map((b, i) => { const a = P[(i + n - 1) % n], c = P[(i + 1) % n]; return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0; });
  return P.map((_, i) => (conv[i] && conv[(i + 1) % n] && L[i] < L[(i + n - 1) % n] - 1e-6 && L[i] < L[(i + 1) % n] - 1e-6 ? 0 : 1));
}

/**
 * Roof parts over a tier's footprint T.pts at T.y1 (metres). R = normalised roof {kind gable|hip|shell, pitch, overhang,
 * rise, segments, t, material, gables?}. -> {parts, faces, gables} (throws only on bad options; a skeleton that does not
 * settle returns null so the caller keeps the box roof)
 */
export function footprintRoof(id, T, R, mats, wall_t) {
  const P0 = cleanLoop(T.pts.map((p) => [p[0], p[1]]));
  if (P0.length < 3 || Math.abs(area2(P0)) < 1e-6) return null;
  const kind = R.kind, sp0 = roofSpeeds(P0, kind === 'hip' ? 'hip' : 'gable', R.gables);
  const o = Math.max(0, R.overhang ?? 0.4), k = Math.tan((R.pitch * Math.PI) / 180), y = T.y1;
  // the eaves line: the footprint pushed out by the overhang (gable ends too: the rake overhangs)
  const PO = o > 0 ? cleanLoop(offsetOutline(P0, o)) : P0;
  if (PO.length !== P0.length) return null;
  const sp = sp0;
  let run, runW, tmax;
  try {
    const first = skeleton(PO, sp);
    tmax = first.tmax;
    const n = Math.max(3, Math.min(24, R.segments ?? 8));
    const st = kind === 'shell' ? Array.from({ length: n - 1 }, (_, i) => (tmax * (i + 1)) / n) : [];
    run = skeleton(PO, sp, { stations: st });
    runW = skeleton(P0, sp, { stations: st.map((t) => t - o).filter((t) => t > 0) });
  } catch { return null; }
  const rise = R.rise ?? tmax * 0.6;
  const H = kind === 'shell' ? (t) => y + rise * (1 - (1 - Math.min(1, t / tmax)) ** 2) - (o > 0 ? rise * (1 - (1 - o / tmax) ** 2) : 0) : (t) => y - k * o + k * t;
  const band = (s) => (kind === 'shell' ? `${s.e}_${Math.floor(((s.t0 + s.t1) / 2 / tmax) * (R.segments ?? 8) + 1e-6)}` : String(s.e));
  const F = materialFields(R.material, mats), W = sp.includes(0) ? materialFields(T.material, mats) : null, parts = [];
  let faces = 0, gables = 0;
  for (const f of liftFaces(run.strips, H, band)) {
    if (sp[f.e] === 0) continue; // the rake overhang part of a gable end: no face (its wall is built below)
    const a = f.pts[0], b = f.pts[1], c = f.pts[2];
    let nn = [(b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])];
    if (nn[1] < 0) nn = nn.map((v) => -v);
    const l = Math.hypot(...nn) || 1;
    parts.push(plate3(f.pts, R.t, nn.map((v) => v / l), F, { id: `${id}_roof${faces}`, hard: true }));
    faces++;
  }
  // gable walls: the vertical faces of the footprint's own skeleton, heights matched to the eave run (t + overhang)
  for (const f of liftFaces(runW.strips, (t) => H(t + o))) {
    if (sp[f.e] !== 0) continue;
    const a = P0[f.e], b = P0[(f.e + 1) % P0.length], d = [b[0] - a[0], b[1] - a[1]], l = Math.hypot(...d);
    const pts = f.pts.filter((p) => p[1] > y - 1e-6);
    if (pts.length < 3) continue;
    parts.push(plate3(pts, wall_t, [-d[1] / l, 0, d[0] / l], W, { id: `${id}_gable${gables}` }));
    gables++;
  }
  return { parts, faces, gables };
}
