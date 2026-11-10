// Spike S4 shared pieces: triangle soup from the in-house facets, and the method-independent
// metrics (computed from final per-corner UVs only, so every method is judged the same way).
//
// Soup: welded positions per source part (never across parts: welding two touching closed parts
// makes non-manifold edges that xatlas has to repair). Tris keep the in-house facet order.
//   soupOf(topo) -> { P: Float64Array(3n), T: Int32Array(3m), triFacet: Int32Array(m), triLocal: Int32Array(m) }
//
// A "result" is { W, H, uv: Float64Array(6m) (texels, per tri corner), chart: Int32Array(m) }.
//   metricsOf(soup, result, { density }) -> chart count, area fill, raster coverage + overlap,
//   stretch (angle + area, mean / p95 / max), density error, flipped tris, vertices after seam splits.
import crypto from 'node:crypto';

// per-triangle stretch values are capped here so a handful of collapsed triangles cannot swamp a mean
const CAP = 1000;
// model px^2 (= texels at density 1) below which a triangle is sub-texel detail: xatlas rounds such charts up to whole texels
const BIG_TRI = 4;
const vkey = (p) => `${Math.round(p[0] * 1000)},${Math.round(p[1] * 1000)},${Math.round(p[2] * 1000)}`;

export function soupOf(topo) {
  const idOf = new Map(), P = [];
  const T = [], triFacet = [], triLocal = [];
  for (const F of topo.facets) {
    const part = F.pi ?? 'x';
    const vid = F.pos.map((p) => {
      const k = `${part}|${vkey(p)}`;
      let i = idOf.get(k);
      if (i === undefined) { i = P.length / 3; idOf.set(k, i); P.push(p[0], p[1], p[2]); }
      return i;
    });
    F.tris.forEach((t, ti) => {
      const a = vid[t[0]], b = vid[t[1]], c = vid[t[2]];
      if (a === b || b === c || a === c) return;
      T.push(a, b, c); triFacet.push(F.id); triLocal.push(ti);
    });
  }
  return { P: Float64Array.from(P), T: Int32Array.from(T), triFacet: Int32Array.from(triFacet), triLocal: Int32Array.from(triLocal), nv: P.length / 3, nt: T.length / 3 };
}

const pct = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0);

/** Distortion + fill metrics of a result. density = target texels per model px (1 / texel). */
export function metricsOf(soup, res, { density = 1 } = {}) {
  const { P, T, nt } = soup, { W, H, uv, chart } = res;
  const angle = [], area = [], angleBig = [], areaBig = [], wAngle = [], wArea = [], det = new Float64Array(nt);
  let sUV = 0, s3D = 0, skipped = 0;
  const rows = [];
  for (let s = 0; s < nt; s++) {
    const a = T[s * 3] * 3, b = T[s * 3 + 1] * 3, c = T[s * 3 + 2] * 3;
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const l1 = Math.hypot(...e1), cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const A3 = Math.hypot(...cr) / 2;
    if (A3 < 1e-9 || l1 < 1e-9) { skipped++; rows.push(null); continue; }
    // 3D triangle in its own frame: p0=(0,0) p1=(l1,0) p2=(x2,y2)
    const x2 = (e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / l1, y2 = (2 * A3) / l1;
    const u0 = uv[s * 6], v0 = uv[s * 6 + 1];
    const q1 = [uv[s * 6 + 2] - u0, uv[s * 6 + 3] - v0], q2 = [uv[s * 6 + 4] - u0, uv[s * 6 + 5] - v0];
    // J maps frame coords -> uv: J * [l1 x2; 0 y2] = [q1 q2]
    const J00 = q1[0] / l1, J10 = q1[1] / l1;
    const J01 = (q2[0] - J00 * x2) / y2, J11 = (q2[1] - J10 * x2) / y2;
    const d = J00 * J11 - J01 * J10;
    det[s] = d;
    const f2 = J00 * J00 + J01 * J01 + J10 * J10 + J11 * J11, dd = d * d;
    const disc = Math.sqrt(Math.max(0, f2 * f2 - 4 * dd));
    const s1 = Math.sqrt((f2 + disc) / 2), s2 = Math.sqrt(Math.max(0, (f2 - disc) / 2));
    rows.push({ s1, s2, d: Math.abs(d), A3 });
    sUV += Math.abs(d) * A3; s3D += A3;
  }
  // global texel density achieved (uv area / 3D area)^0.5 vs the requested one
  const dens = Math.sqrt(sUV / Math.max(1e-12, s3D));
  for (const r of rows) {
    if (!r) continue;
    const an = Math.min(CAP, r.s2 > 1e-12 ? r.s1 / r.s2 : CAP);
    angle.push(an);
    const ar = r.d / (dens * dens), av = Math.min(CAP, ar > 1e-12 ? Math.max(ar, 1 / ar) : CAP);
    area.push(av);
    wAngle.push(an * r.A3); wArea.push(av * r.A3);
    if (r.A3 >= BIG_TRI) { angleBig.push(an); areaBig.push(av); } // triangles of at least ~2x2 texels: the ones that show on screen
  }
  // flipped: tris whose orientation differs from the majority of their chart
  const pos = new Map(), neg = new Map();
  for (let s = 0; s < nt; s++) { const m = det[s] >= 0 ? pos : neg; m.set(chart[s], (m.get(chart[s]) || 0) + 1); }
  let flips = 0;
  for (const k of new Set([...pos.keys(), ...neg.keys()])) flips += Math.min(pos.get(k) || 0, neg.get(k) || 0);
  const sa = [...angleBig].sort((x, y) => x - y), sr = [...areaBig].sort((x, y) => x - y);
  const sortedA = [...angle].sort((x, y) => x - y), sortedR = [...area].sort((x, y) => x - y);
  // vertices after seam splits: unique (position id, u, v)
  const vs = new Set();
  for (let s = 0; s < nt; s++) for (let k = 0; k < 3; k++) vs.add(`${T[s * 3 + k]}|${Math.round(uv[s * 6 + k * 2] * 100)}|${Math.round(uv[s * 6 + k * 2 + 1] * 100)}`);
  // raster: texel centres covered, and covered more than once
  let covered = 0, multi = 0, sumArea = 0;
  const cover = new Uint8Array(W * H), chartRaster = new Int32Array(W * H).fill(-1);
  for (let s = 0; s < nt; s++) {
    const x0 = uv[s * 6], y0 = uv[s * 6 + 1], x1 = uv[s * 6 + 2], y1 = uv[s * 6 + 3], x2 = uv[s * 6 + 4], y2 = uv[s * 6 + 5];
    const ar = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    sumArea += Math.abs(ar) / 2;
    if (Math.abs(ar) < 1e-12) continue;
    const ix0 = Math.max(0, Math.floor(Math.min(x0, x1, x2))), ix1 = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
    const iy0 = Math.max(0, Math.floor(Math.min(y0, y1, y2))), iy1 = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let j = iy0; j <= iy1; j++) for (let i = ix0; i <= ix1; i++) {
      const qx = i + 0.5, qy = j + 0.5;
      const l0 = ((x1 - qx) * (y2 - qy) - (x2 - qx) * (y1 - qy)) / ar, l1 = ((x2 - qx) * (y0 - qy) - (x0 - qx) * (y2 - qy)) / ar, l2 = 1 - l0 - l1;
      if (l0 < 1e-6 || l1 < 1e-6 || l2 < 1e-6) continue; // strictly inside: shared edges are not overlap
      const k = j * W + i;
      if (cover[k] === 0) { cover[k] = 1; covered++; chartRaster[k] = chart[s]; } else { cover[k] = 2; }
    }
  }
  for (let k = 0; k < cover.length; k++) if (cover[k] === 2) multi++;
  const gap = minChartGap(res, cover, chartRaster);
  const pow2 = (v) => { let p = 1; while (p < v) p *= 2; return p; };
  return {
    atlas: [W, H],
    charts: new Set(chart).size,
    fill: +(sumArea / (W * H)).toFixed(4),
    fill_pow2: +(sumArea / (pow2(W) * pow2(H))).toFixed(4),
    min_chart_gap_texels: gap,
    texel_coverage: +(covered / (W * H)).toFixed(4),
    overlap_texels: multi,
    stretch_angle: { mean: +mean(angle).toFixed(4), area_weighted_mean: +(wAngle.reduce((a, b) => a + b, 0) / s3D).toFixed(4), p95: +pct(sortedA, 0.95).toFixed(4), p99: +pct(sortedA, 0.99).toFixed(4), max: +(sortedA[sortedA.length - 1] ?? 0).toFixed(3) },
    stretch_area: { mean: +mean(area).toFixed(4), area_weighted_mean: +(wArea.reduce((a, b) => a + b, 0) / s3D).toFixed(4), p95: +pct(sortedR, 0.95).toFixed(4), p99: +pct(sortedR, 0.99).toFixed(4), max: +(sortedR[sortedR.length - 1] ?? 0).toFixed(3) },
    stretch_visible: { tris: angleBig.length, angle_mean: +mean(angleBig).toFixed(4), angle_p95: +pct(sa, 0.95).toFixed(4), area_mean: +mean(areaBig).toFixed(4), area_p95: +pct(sr, 0.95).toFixed(4), area_max: +(sr[sr.length - 1] ?? 0).toFixed(3) },
    frac_stretch_over_2: +(angle.reduce((n, v, i) => n + (v > 2 || area[i] > 2 ? 1 : 0), 0) / Math.max(1, angle.length)).toFixed(4),
    density: +dens.toFixed(4), density_target: density,
    flipped: flips, vertices: vs.size, vertices_in: soup.nv, triangles: nt, degenerate_skipped: skipped,
    surface_px2: +s3D.toFixed(1),
  };
}

/** Stable hash of a result (atlas size + UVs at 1e-3 texel). */
export function hashResult(res) {
  const h = crypto.createHash('sha1');
  h.update(`${res.W}x${res.H}|${res.chart.length}|`);
  const q = new Int32Array(res.uv.length);
  for (let i = 0; i < q.length; i++) q[i] = Math.round(res.uv[i] * 1000);
  h.update(Buffer.from(q.buffer));
  h.update(Buffer.from(res.chart.buffer, res.chart.byteOffset, res.chart.byteLength));
  return h.digest('hex').slice(0, 16);
}

/** Smallest axis-aligned empty gap (texels) between texels of two different charts, 0..8 (8 = none within 8). */
function minChartGap(res, cover, chartRaster) {
  const { W, H } = res;
  let best = 9;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const c = chartRaster[j * W + i];
    if (c < 0) continue;
    for (let d = 1; d < best; d++) {
      const hit = (x, y) => x >= 0 && y >= 0 && x < W && y < H && chartRaster[y * W + x] >= 0 && chartRaster[y * W + x] !== c;
      if (hit(i + d, j) || hit(i, j + d)) { best = d; break; }
    }
  }
  return best - 1; // empty texels between the two charts
}
