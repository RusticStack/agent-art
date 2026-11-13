// compare for a place plan (P1): the built place seen from above as a height map against the heights the plan asks for.
// Every cell of the plan's levels, ramps, stairs, planters and buildings expects a top height; the model's top surface
// there (plants, foliage, fences and water left out) matches when it is within the tolerance. Reply: a score per zone and
// overall, the regions that differ in metres ("model higher here", "model lower or missing here", "model extra here"),
// and an overlay image (grey = matches, red = higher / extra, blue = lower / missing, plan outlines dark).
import { normPlan, baseOf, endsOf, plen, pointAt } from './plan.js';
import { inside } from '../model/blueprint.js';
import { NON_WALK_TOP } from '../scene/geom.js';
import { planChecks } from './plancheck.js';

const r2 = (v) => Math.round(v * 100) / 100;
const SKIP = new Set([...NON_WALK_TOP, 'drawn_tree', 'foliage', 'branching', 'tufts', 'fence', 'railing', 'light']);
/** Where on an open polyline a point projects: arc length s and distance. */
function along(P, p) {
  let best = { d: Infinity, s: 0 }, acc = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz, L = Math.sqrt(L2);
    const t = L2 > 1e-12 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0, d = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
    if (d < best.d) best = { d, s: acc + L * t };
    acc += L;
  }
  return best;
}
/** Expected top height per cell and the zone that owns it (later, higher-priority zones win). */
function expected(P, W, H, x0, z0, s) {
  const E = new Float32Array(W * H).fill(NaN), owner = new Int32Array(W * H).fill(-1);
  const zones = P.zones.map((z, i) => ({ z, i })).filter(({ z }) => ['level', 'ramp', 'stairs', 'planter', 'building'].includes(z.kind));
  const rank = { level: 0, ramp: 2, stairs: 2, planter: 3, building: 4 };
  zones.sort((a, b) => rank[a.z.kind] - rank[b.z.kind] || (a.z.kind === 'level' ? a.z.h - b.z.h : 0));
  for (const { z, i } of zones) {
    let hAt;
    if (z.kind === 'level') hAt = () => z.h;
    else if (z.kind === 'planter' || z.kind === 'building') { const b = baseOf(P, z); hAt = () => b + z.h; }
    else { const e = endsOf(P, z), L = plen(z.path); hAt = (p) => { const q = along(z.path, p); return q.d <= z.w / 2 ? e.h0 + (e.h1 - e.h0) * (q.s / Math.max(L, 1e-9)) : NaN; }; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = [x0 + (x + 0.5) * s, z0 + (y + 0.5) * s];
      if (z.pts && !inside(p, z.pts)) continue;
      const h = hAt(p);
      if (Number.isNaN(h)) continue;
      E[y * W + x] = h; owner[y * W + x] = i;
    }
  }
  // drawn lines (walls, railings, markings on a path) are known: geometry there is not extra
  const known = new Uint8Array(W * H);
  for (const z of P.zones) if (z.path && (z.kind === 'wall' || z.kind === 'railing' || z.kind === 'marking' || z.kind === 'walk')) {
    const hw = (z.w ?? 0.3) / 2 + 0.1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (along(z.path, [x0 + (x + 0.5) * s, z0 + (y + 0.5) * s]).d <= hw) known[y * W + x] = 1;
  }
  return { E, owner, known };
}
/** The model's top height per cell (max over its triangles, plants and water left out). */
function builtTops(mesh, k, shift, W, H, x0, z0, s) {
  const T = new Float32Array(W * H).fill(NaN);
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.idx.length || !g.faces) continue;
    for (const f of g.faces) {
      if (f.pty && SKIP.has(f.pty)) continue;
      for (let i = f.i; i < f.i + f.ic; i += 3) {
        const v = [0, 1, 2].map((q) => { const o = g.idx[i + q] * 3; return [((g.pos[o] - shift[0]) / k - x0) / s, (g.pos[o + 1] - shift[1]) / k, ((g.pos[o + 2] - shift[2]) / k - z0) / s]; });
        const d = (v[1][0] - v[0][0]) * (v[2][2] - v[0][2]) - (v[2][0] - v[0][0]) * (v[1][2] - v[0][2]);
        if (Math.abs(d) < 1e-12) continue;
        const xa = Math.max(0, Math.floor(Math.min(v[0][0], v[1][0], v[2][0]))), xb = Math.min(W - 1, Math.ceil(Math.max(v[0][0], v[1][0], v[2][0])));
        const ya = Math.max(0, Math.floor(Math.min(v[0][2], v[1][2], v[2][2]))), yb = Math.min(H - 1, Math.ceil(Math.max(v[0][2], v[1][2], v[2][2])));
        for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
          const px = x + 0.5, py = y + 0.5;
          const w0 = ((v[1][0] - px) * (v[2][2] - py) - (v[2][0] - px) * (v[1][2] - py)) / d, w1 = ((v[2][0] - px) * (v[0][2] - py) - (v[0][0] - px) * (v[2][2] - py)) / d, w2 = 1 - w0 - w1;
          if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
          const h = w0 * v[0][1] + w1 * v[1][1] + w2 * v[2][1], c = y * W + x;
          if (!(T[c] >= h)) T[c] = h;
        }
      }
    }
  }
  return T;
}
/** Connected regions of a mask (4-neighbour) -> [{n, x:[a,b], y:[a,b]}] biggest first. */
function regions(M, W, H) {
  const seen = new Uint8Array(W * H), out = [];
  for (let i = 0; i < W * H; i++) {
    if (!M[i] || seen[i]) continue;
    const st = [i]; seen[i] = 1;
    let n = 0, xa = W, xb = 0, ya = H, yb = 0;
    while (st.length) {
      const c = st.pop(), x = c % W, y = (c - x) / W; n++;
      xa = Math.min(xa, x); xb = Math.max(xb, x); ya = Math.min(ya, y); yb = Math.max(yb, y);
      for (const d of [c - 1, c + 1, c - W, c + W]) if (d >= 0 && d < W * H && !seen[d] && M[d] && Math.abs((d % W) - x) <= 1) { seen[d] = 1; st.push(d); }
    }
    out.push({ n, x: [xa, xb], y: [ya, yb] });
  }
  return out.sort((a, b) => b.n - a.n);
}

/** -> {view:"plan", score, cells, zones:[{id, kind, match}], regions:[..], img:{width, height, data}} */
export function comparePlan(bp, mesh, k, shift, { size = 480, tolerance = 0.1 } = {}) {
  const P = normPlan(bp.plan);
  const all = P.zones.flatMap((z) => z.pts ?? z.path ?? []);
  if (!all.length) throw new Error('compare: the plan has no zones to compare against');
  const x0 = Math.min(...all.map((p) => p[0])) - 1, x1 = Math.max(...all.map((p) => p[0])) + 1, z0 = Math.min(...all.map((p) => p[1])) - 1, z1 = Math.max(...all.map((p) => p[1])) + 1;
  const s = Math.max(x1 - x0, z1 - z0) / size, W = Math.max(8, Math.ceil((x1 - x0) / s)), H = Math.max(8, Math.ceil((z1 - z0) / s));
  const { E, owner, known } = expected(P, W, H, x0, z0, s), T = builtTops(mesh, k, shift, W, H, x0, z0, s);
  const hi = new Uint8Array(W * H), lo = new Uint8Array(W * H), ex = new Uint8Array(W * H);
  const per = new Map();
  let comp = 0, ok = 0;
  for (let c = 0; c < W * H; c++) {
    if (Number.isNaN(E[c])) { if (T[c] > 0.15 && !known[c]) ex[c] = 1; continue; }
    comp++;
    const z = P.zones[owner[c]], r = per.get(z.id) ?? per.set(z.id, { id: z.id, kind: z.kind, n: 0, ok: 0 }).get(z.id);
    r.n++;
    // Z3 (P3): a building zone that names a drawn building (blueprint.buildings) is a footprint and a rough height: the
    // real building has setbacks, a parapet, a pitched roof and a roof kit, so its top is not one flat height. It
    // matches where something at least half as tall and at most half as tall again stands (its own drawing is
    // compared by views:["buildings"]).
    if (z.kind === 'building' && bp.buildings?.[z.building ?? z.id] && T[c] >= E[c] - 0.5 * z.h && T[c] <= E[c] + Math.max(tolerance, 0.5 * z.h)) { ok++; r.ok++; }
    else if (Number.isNaN(T[c]) || T[c] < E[c] - tolerance) lo[c] = 1;
    else if (T[c] > E[c] + tolerance) hi[c] = 1;
    else { ok++; r.ok++; }
  }
  const area = s * s, reg = [];
  for (const [M, what] of [[hi, 'model higher here'], [lo, 'model lower or missing here'], [ex, 'model extra here']]) for (const R of regions(M, W, H)) if (R.n * area >= 0.25) reg.push({ what, x: [r2(x0 + R.x[0] * s), r2(x0 + (R.x[1] + 1) * s)], z: [r2(z0 + R.y[0] * s), r2(z0 + (R.y[1] + 1) * s)], area_m2: r2(R.n * area) });
  reg.sort((a, b) => b.area_m2 - a.area_m2);
  // overlay
  const data = new Uint8ClampedArray(W * H * 4);
  let tmax = 1, tmin = 0;
  for (const v of T) if (!Number.isNaN(v)) { if (v > tmax) tmax = v; if (v < tmin) tmin = v; }
  for (let c = 0; c < W * H; c++) {
    const g = Number.isNaN(T[c]) ? 34 : Math.round(80 + 150 * ((T[c] - tmin) / Math.max(1e-9, tmax - tmin)));
    const col = hi[c] || ex[c] ? [220, 70, 60] : lo[c] ? [60, 110, 230] : [g, g, g];
    data.set([...col, 255], c * 4);
  }
  for (const z of P.zones) {
    const L = z.pts ? [...z.pts, z.pts[0]] : z.path;
    if (!L) continue;
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1], b = L[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / s) + 1;
      for (let j = 0; j <= n; j++) { const x = Math.floor((a[0] + ((b[0] - a[0]) * j) / n - x0) / s), y = Math.floor((a[1] + ((b[1] - a[1]) * j) / n - z0) / s); if (x >= 0 && y >= 0 && x < W && y < H) data.set([20, 22, 26, 255], (y * W + x) * 4); }
    }
  }
  return {
    view: 'plan', score: comp ? r2(ok / comp) : 0, tolerance_m: tolerance, px_m: r2(s),
    zones: [...per.values()].map((r) => ({ id: r.id, kind: r.kind, match: r2(r.ok / Math.max(1, r.n)) })).sort((a, b) => a.match - b.match),
    regions: reg.slice(0, 10), img: { width: W, height: H, data },
    ...planChecks(P, mesh, k, shift), // T1: footprint positions, zone coverage, points, sight lines
  };
}
export { pointAt };
