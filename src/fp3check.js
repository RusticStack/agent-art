// fp3 critique (plan-fp.md section 9). This file starts with the still-image style metrics
// (S1-S5, S11-S14 basis) used by the step 2 look gate; the full rule table joins it in step 9.
import { MATS, DARKS } from './fp3style.js';
import { parseColor } from './color.js';

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const DARK_SET = new Set(DARKS.map((h) => { const c = parseColor(h); return (c[0] << 16) | (c[1] << 8) | c[2]; }));

/** Style metrics of one stylised still (S = stylize() result, G = its G-buffer). classes: gun = 3, 4. */
export function styleMetrics(G, S, o = {}) {
  const { W, H } = G, N = W * H, d = S.rgba, gun = o.gun || [3, 4];
  const col = (p) => (d[p * 4] << 16) | (d[p * 4 + 1] << 8) | d[p * 4 + 2];
  const isGun = (p) => S.mat[p] >= 0 && gun.includes(G.cls[p]);
  const colors = new Set();
  let gunN = 0, diff = 0, orphans = 0; const why = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < N; p++) {
    if (S.mat[p] < 0) continue;
    colors.add(col(p));
    if (!isGun(p)) continue;
    gunN++;
    const x = p % W, y = (p / W) | 0;
    if ((x < W - 1 && isGun(p + 1) && col(p + 1) !== col(p)) || (y < H - 1 && isGun(p + W) && col(p + W) !== col(p))) diff++;
    let same = false;
    for (const j of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) if (j >= 0 && S.mat[j] >= 0 && col(j) === col(p)) same = true;
    if (!same) { orphans++; why[S.flags[p] & 7]++; }
  }
  // S2 largest single-colour region / S12 small clusters (4-connected, gun)
  const seen = new Uint8Array(N);
  let largest = 0, crumbs = 0;
  for (let p = 0; p < N; p++) {
    if (seen[p] || !isGun(p)) continue;
    const c = col(p), st = [p]; seen[p] = 1; let n = 0, exempt = false;
    while (st.length) {
      const q = st.pop(); n++;
      if (S.flags[q] & 7) exempt = true;
      const x = q % W, y = (q / W) | 0;
      for (const j of [x > 0 ? q - 1 : -1, x < W - 1 ? q + 1 : -1, y > 0 ? q - W : -1, y < H - 1 ? q + W : -1]) if (j >= 0 && !seen[j] && isGun(j) && col(j) === c) { seen[j] = 1; st.push(j); }
    }
    largest = Math.max(largest, n);
    if (n <= 2 && !exempt) crumbs += n;
  }
  // S5 shadow-side outline coverage, S8 value range
  const L = [];
  for (let p = 0; p < N; p++) if (S.mat[p] >= 0) L.push(lum(d[p * 4], d[p * 4 + 1], d[p * 4 + 2]));
  L.sort((a, b) => a - b);
  const pct = (q) => L[Math.min(L.length - 1, Math.floor(q * L.length))] ?? 0;
  // S11 run lengths along rows inside parts wider than 12 px; colours per part
  const runs = [], partCols = new Map();
  for (let y = 0; y < H; y++) {
    let run = 0;
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (isGun(p)) { const k = G.part[p]; if (!partCols.has(k)) partCols.set(k, new Set()); if (!(S.flags[p] & 3)) partCols.get(k).add(col(p)); }
      const cont = x > 0 && isGun(p) && isGun(p - 1) && G.part[p] === G.part[p - 1] && col(p) === col(p - 1);
      if (cont) run++; else { if (run) runs.push(run); run = isGun(p) ? 1 : 0; }
    }
    if (run) runs.push(run);
  }
  runs.sort((a, b) => a - b);
  const maxPartCols = Math.max(0, ...[...partCols.values()].map((s) => s.size));
  // S14 texel footprint
  let tex = 0, texN = 0;
  for (let p = 0; p < N; p++) {
    if (S.mat[p] < 0 || MATS[S.mat[p]].flat) continue;
    const fp = (o.texel * 2 ** S.lod[p]) / (G.depth[p] / G.cam.f);
    texN++; if (fp >= 0.7 && fp <= 1.4) tex++;
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return {
    colors: colors.size, darks_present: [...DARK_SET].filter((c) => colors.has(c)).length,
    S2_largest: r3(largest / Math.max(1, gunN)), S3_density: r3(diff / Math.max(1, gunN)), S4_orphans: r3(orphans / Math.max(1, gunN)), S4_by_flag: why.join('/'),
    S8_span: Math.round(pct(0.95) - pct(0.05)), S11_median_run: runs[Math.floor(runs.length / 2)] ?? 0, S11_max_part_colors: maxPartCols,
    S12_crumbs: r3(crumbs / Math.max(1, gunN)), S14_texel: o.texel ? r3(tex / Math.max(1, texN)) : null, gun_px: gunN,
  };
}
