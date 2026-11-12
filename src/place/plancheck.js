// compare {views:["plan"]} beyond heights (T1, limit P10): footprint positions, zone coverage, plan points and sight
// lines, from the built mesh seen from above (every triangle, plants and water included).
//   footprints: a building / planter / water zone's built footprint (cells whose top is at least half the zone's
//     height over its base, inside the zone's box grown by a quarter of its size) against the drawn outline: the
//     offset of the centres and the size difference in metres;
//   coverage: the share of a zone's cells (outline, or the path's width) that have any built geometry;
//   points: whether something stands within reach of every tree, rock, light, prop or model point;
//   sights: a ray between the two ends at eye height (1.6 m over the level under each end); the first thing it hits.
import { baseOf, levelAt } from './plan.js';
import { inside } from '../model/blueprint.js';

const r2 = (v) => Math.round(v * 100) / 100;
const EYE = 1.6;
function along(P, p) { let d = Infinity; for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz, t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0; d = Math.min(d, Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t)); } return d; }

/** Every triangle of the mesh in metres, with its part type (f.pty) when known. */
function meshTris(mesh, k, shift) {
  const out = [];
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces) continue;
    for (const f of g.faces) for (let i = f.i; i < f.i + f.ic; i += 3) out.push({ v: [0, 1, 2].map((q) => { const o = g.idx[i + q] * 3; return [(g.pos[o] - shift[0]) / k, (g.pos[o + 1] - shift[1]) / k, (g.pos[o + 2] - shift[2]) / k]; }), pty: f.pty });
  }
  return out;
}
/** Top height of all geometry per cell (NaN = nothing there). */
function tops(T, W, H, x0, z0, s) {
  const M = new Float32Array(W * H).fill(NaN);
  for (const { v: t } of T) {
    const v = t.map((p) => [(p[0] - x0) / s, p[1], (p[2] - z0) / s]);
    const d = (v[1][0] - v[0][0]) * (v[2][2] - v[0][2]) - (v[2][0] - v[0][0]) * (v[1][2] - v[0][2]);
    const xa = Math.max(0, Math.floor(Math.min(v[0][0], v[1][0], v[2][0]))), xb = Math.min(W - 1, Math.ceil(Math.max(v[0][0], v[1][0], v[2][0])));
    const ya = Math.max(0, Math.floor(Math.min(v[0][2], v[1][2], v[2][2]))), yb = Math.min(H - 1, Math.ceil(Math.max(v[0][2], v[1][2], v[2][2])));
    const ymax = Math.max(v[0][1], v[1][1], v[2][1]);
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const px = x + 0.5, py = y + 0.5;
      let hit;
      if (Math.abs(d) < 1e-12) hit = Math.abs(px - (v[0][0] + v[1][0] + v[2][0]) / 3) < 1 && Math.abs(py - (v[0][2] + v[1][2] + v[2][2]) / 3) < 1; // a vertical face: its cells along it
      else { const w0 = ((v[1][0] - px) * (v[2][2] - py) - (v[2][0] - px) * (v[1][2] - py)) / d, w1 = ((v[2][0] - px) * (v[0][2] - py) - (v[0][0] - px) * (v[2][2] - py)) / d; hit = w0 >= -1e-6 && w1 >= -1e-6 && 1 - w0 - w1 >= -1e-6; }
      if (hit && !(M[y * W + x] >= ymax)) M[y * W + x] = ymax;
    }
  }
  return M;
}
/** First hit of a segment a -> b with any triangle: {t (0..1), at, pty} or null. */
function segHit(T, a, b) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  let best = null;
  for (const { v: [p, q, r], pty } of T) {
    const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]], det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-12) continue;
    const sv = [a[0] - p[0], a[1] - p[1], a[2] - p[2]], u = (sv[0] * h[0] + sv[1] * h[1] + sv[2] * h[2]) / det;
    if (u < 0 || u > 1) continue;
    const qv = [sv[1] * e1[2] - sv[2] * e1[1], sv[2] * e1[0] - sv[0] * e1[2], sv[0] * e1[1] - sv[1] * e1[0]], w = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det;
    if (w < 0 || u + w > 1) continue;
    const t = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det;
    if (t > 1e-4 && t < 1 - 1e-4 && (!best || t < best.t)) best = { t, pty };
  }
  return best && { ...best, at: [r2(a[0] + d[0] * best.t), r2(a[1] + d[1] * best.t), r2(a[2] + d[2] * best.t)] };
}

/** P = normPlan(..); -> {footprints, coverage, points, sights} */
export function planChecks(P, mesh, k, shift, { s = 0.25 } = {}) {
  const T = meshTris(mesh, k, shift);
  const all = [...P.zones.flatMap((z) => z.pts ?? z.path ?? []), ...P.points.map((p) => p.at)];
  const x0 = Math.min(...all.map((p) => p[0])) - 2, x1 = Math.max(...all.map((p) => p[0])) + 2, z0 = Math.min(...all.map((p) => p[1])) - 2, z1 = Math.max(...all.map((p) => p[1])) + 2;
  const ss = Math.max(s, Math.max(x1 - x0, z1 - z0) / 600), W = Math.ceil((x1 - x0) / ss), H = Math.ceil((z1 - z0) / ss), M = tops(T, W, H, x0, z0, ss);
  const cell = (x, y) => [x0 + (x + 0.5) * ss, z0 + (y + 0.5) * ss];
  const footprints = [], coverage = [];
  for (const z of P.zones) {
    if (!(z.pts ?? z.path)?.length) continue; // a railing along another zone's edges
    let n = 0, got = 0;
    const box = (z.pts ?? z.path).reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
    const grow = Math.max(1, 0.25 * Math.max(box[2] - box[0], box[3] - box[1]));
    const xa = Math.max(0, Math.floor((box[0] - grow - x0) / ss)), xb = Math.min(W - 1, Math.ceil((box[2] + grow - x0) / ss)), ya = Math.max(0, Math.floor((box[1] - grow - z0) / ss)), yb = Math.min(H - 1, Math.ceil((box[3] + grow - z0) / ss));
    const tall = z.pts && ['building', 'planter'].includes(z.kind) ? baseOf(P, z) + 0.5 * z.h : null;
    let dc = [0, 0, 0], bc = [0, 0, 0], bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const p = cell(x, y), mine = z.pts ? inside(p, z.pts) : along(z.path, p) <= (z.w ?? 0.3) / 2 + ss / 2, h = M[y * W + x];
      if (mine) { n++; if (!Number.isNaN(h)) got++; dc = [dc[0] + p[0], dc[1] + p[1], dc[2] + 1]; }
      if (tall !== null && h >= tall) { bc = [bc[0] + p[0], bc[1] + p[1], bc[2] + 1]; bb = [Math.min(bb[0], p[0]), Math.min(bb[1], p[1]), Math.max(bb[2], p[0]), Math.max(bb[3], p[1])]; }
    }
    if (n) coverage.push({ id: z.id, kind: z.kind, covered: r2(got / n) });
    if (tall !== null) {
      if (!bc[2]) { footprints.push({ id: z.id, kind: z.kind, found: false }); continue; }
      const c = [bc[0] / bc[2], bc[1] / bc[2]], d = [dc[0] / Math.max(1, dc[2]), dc[1] / Math.max(1, dc[2])];
      footprints.push({ id: z.id, kind: z.kind, offset_m: [r2(c[0] - d[0]), r2(c[1] - d[1])], size_diff_m: [r2(bb[2] - bb[0] + ss - (box[2] - box[0])), r2(bb[3] - bb[1] + ss - (box[3] - box[1]))] });
    }
  }
  const points = P.points.map((pt) => {
    const reach = Math.max(0.3, (pt.size ?? 1) / 2), floor = levelAt(P, pt.at)?.h ?? 0;
    let found = false;
    for (let y = Math.max(0, Math.floor((pt.at[1] - reach - z0) / ss)); !found && y <= Math.min(H - 1, Math.ceil((pt.at[1] + reach - z0) / ss)); y++) for (let x = Math.max(0, Math.floor((pt.at[0] - reach - x0) / ss)); x <= Math.min(W - 1, Math.ceil((pt.at[0] + reach - x0) / ss)); x++) { const p = cell(x, y); if (Math.hypot(p[0] - pt.at[0], p[1] - pt.at[1]) <= reach && M[y * W + x] > floor + 0.15) { found = true; break; } }
    return { kind: pt.kind, at: pt.at, found };
  });
  const sights = P.sights.map((sg) => {
    const ya = (levelAt(P, sg.a)?.h ?? 0) + EYE, yb = (levelAt(P, sg.b)?.h ?? 0) + EYE;
    const hit = segHit(T, [sg.a[0], ya, sg.a[1]], [sg.b[0], yb, sg.b[1]]);
    return { from: sg.from, to: sg.to, clear: !hit, ...(hit ? { blocked_at: hit.at, by: hit.pty ?? 'geometry' } : {}) };
  });
  return { footprints, coverage: coverage.sort((a, b) => a.covered - b.covered), points: { total: points.length, missing: points.filter((p) => !p.found).map((p) => ({ kind: p.kind, at: p.at })).slice(0, 8) }, sights };
}
