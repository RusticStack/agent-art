// Place critique (package E8), part 4: the plan of the place for a weak model, as a small text grid (at most 36 x 16
// characters, top view, north = -z up) and as an annotated plan image drawn by the place preview's own plan shot.
import { heightAt, nearestOnPolyline, pointInPoly } from '../geom.js';
import { renderPlan, planScale } from '../../placeview.js';
import { FONT, FONT_H } from '../../doc.js';

const r2 = (v) => +(+v).toFixed(2);
export const MAP_W = 36, MAP_H = 16;
export const MAP_KEY = ". floor  = path  o open  # structure  + roof over the floor  ^ raised  T plant  t scattered plants  * scatter  h seat  b prop  l lamp  @ landmark  E entrance  1-9 finding";
/** How a map cell maps to metres (the at_m of a finding lands in the cell it names). */
export const MAP_GRID = 'cell (col, row) spans x = origin_m[0] + col * cell_m[0], z = origin_m[1] + row * cell_m[1] (row 0 = north, -z)';

/** The text plan: {rows, cell_m, origin_m, key}. findings: [{n, at}] (internal [x, z]). */
export function planText(P, findings = []) {
  const { S, upm, floor: F } = P;
  const x0 = F.x0, z0 = F.z0, ex = F.nx * F.c, ez = F.nz * F.c;
  const W = Math.max(8, Math.min(MAP_W, Math.round(MAP_W * (ex >= ez ? 1 : ex / ez)))), H = Math.max(4, Math.min(MAP_H, Math.round((W * ez) / (ex || 1) / 2)));
  const sx = ex / W, sz = ez / H;
  const rows = Array.from({ length: H }, () => Array(W).fill(' '));
  const put = (x, z, ch) => { const i = Math.floor((x - x0) / sx), j = Math.floor((z - z0) / sz); if (i >= 0 && j >= 0 && i < W && j < H) rows[j][i] = ch; };
  const grounds = P.objs.filter((x) => x.kind === 'ground' || x.kind === 'deck').map((x) => S.tsOf(x.o));
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = x0 + (i + 0.5) * sx, z = z0 + (j + 0.5) * sz;
    const q = Math.floor((x - F.x0) / F.c) + Math.floor((z - F.z0) / F.c) * F.nx;
    if (q >= 0 && q < F.nx * F.nz && !Number.isNaN(F.floor[q])) rows[j][i] = F.levels[q].length > 1 || F.floor[q] > F.base + 1.0 * upm ? '^' : '.';
    // the ground model's own roofs and canopies (a one-model place)
    for (const ts of grounds) { const h = heightAt(ts, x, z); if (h && h.y > F.base + 2.2 * upm && !(q >= 0 && F.levels[q] && F.levels[q].some((y) => Math.abs(y - h.y) < 0.5 * upm))) rows[j][i] = '+'; }
    for (const op of S.spec.open) if (op.poly ? pointInPoly(x, z, op.poly) : nearestOnPolyline(x, z, op.path.pts).d <= op.path.width / 2) rows[j][i] = 'o';
  }
  for (const sc of P.scat) for (const q of sc.s.inst) { const i = Math.floor((q.x - x0) / sx), j = Math.floor((q.z - z0) / sz); if (i >= 0 && j >= 0 && i < W && j < H && '.^ o'.includes(rows[j][i])) rows[j][i] = sc.kind === 'vegetation' ? 't' : '*'; }
  // paths over the scatter marks, sampled along the centre line (a path narrower than a map cell still shows)
  for (const pth of S.spec.paths) {
    if (!(pth.width > 0)) continue;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const x = x0 + (i + 0.5) * sx, z = z0 + (j + 0.5) * sz; if (nearestOnPolyline(x, z, pth.pts).d <= pth.width / 2 && rows[j][i] !== ' ') rows[j][i] = '='; }
    const st = Math.min(sx, sz) / 2;
    for (let a = 1; a < pth.pts.length; a++) {
      const [ax, az] = pth.pts[a - 1], [bx, bz] = pth.pts[a], L = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.ceil(L / st));
      for (let t = 0; t <= m; t++) { const px = ax + ((bx - ax) * t) / m, pz = az + ((bz - az) * t) / m, i = Math.floor((px - x0) / sx), j = Math.floor((pz - z0) / sz); if (i >= 0 && j >= 0 && i < W && j < H && rows[j][i] !== ' ') rows[j][i] = '='; }
    }
  }
  const order = [...P.near].filter((x) => !['ground', 'backdrop', 'figure'].includes(x.kind)).sort((a, b) => b.w * b.d - a.w * a.d);
  // objects as seen from above: their triangles sampled at half a map cell (a canopy on columns, not its box)
  const s = Math.min(sx, sz) / 2;
  for (const x of order) {
    const ch = x.kind === 'structure' ? '#' : x.kind === 'deck' ? '^' : x.kind === 'vegetation' ? 'T' : x.kind === 'light' ? 'l' : x.sc?.[0] === 'bench' ? 'h' : 'b';
    if (x.w * x.d * upm * upm < sx * sz) { put((x.box.min[0] + x.box.max[0]) / 2, (x.box.min[2] + x.box.max[2]) / 2, ch); continue; }
    const t = S.tsOf(x.o).t, over = F.base + 2.2 * upm;
    for (let o = 0; o < t.length; o += 9) {
      // a roof or canopy people walk under: '+'; walls, columns and solid bodies: '#'
      const c0 = ch === '#' && Math.min(t[o + 1], t[o + 4], t[o + 7]) > over ? '+' : ch;
      const L = Math.max(Math.hypot(t[o + 3] - t[o], t[o + 5] - t[o + 2]), Math.hypot(t[o + 6] - t[o], t[o + 8] - t[o + 2]));
      const mm = Math.max(1, Math.min(16, Math.ceil(L / s)));
      for (let a = 0; a <= mm; a++) for (let b = 0; b <= mm - a; b++) { const u = a / mm, v = b / mm, w = 1 - u - v, px = t[o] * w + t[o + 3] * u + t[o + 6] * v, pz = t[o + 2] * w + t[o + 5] * u + t[o + 8] * v; if (c0 === '+') { const i = Math.floor((px - x0) / sx), j = Math.floor((pz - z0) / sz); if (i >= 0 && j >= 0 && i < W && j < H && rows[j][i] === '#') continue; } put(px, pz, c0); }
    }
  }
  for (const L of P.landmarks.slice(0, 3)) put(L.x, L.z, '@');
  for (const e of P.entrances) put(e.x, e.z, 'E');
  for (const f of findings) if (f.at && f.n <= 9) put(f.at[0], f.at[1], String(f.n));
  return { rows: rows.map((r) => r.join('').replace(/\s+$/, '')), cell_m: [r2(sx / upm), r2(sz / upm)], origin_m: [r2(x0 / upm), r2(z0 / upm)] };
}

/**
 * The annotated plan image: the place preview's plan shot (top, orthographic, scale bar, north arrow) with a numbered
 * red ring at every finding that has a place. groups = the merged scene (internal units), an = its analysis.
 */
export function planImage(groups, an, P, findings, size = 512) {
  const fit = [[an.box.min[0], an.y0, an.box.min[1]], [an.box.max[0], an.y0, an.box.min[1]], [an.box.max[0], an.y0, an.box.max[1]], [an.box.min[0], an.y0, an.box.max[1]]];
  const img = renderPlan(groups, { fit }, size, P.upm);
  const k = planScale(fit, size), cx = (an.box.min[0] + an.box.max[0]) / 2, cz = (an.box.min[1] + an.box.max[1]) / 2;
  const { width: W, height: H, data } = img;
  const set = (x, y, c) => { if (x < 0 || y < 0 || x >= W || y >= H) return; data[(y * W + x) * 4] = c[0]; data[(y * W + x) * 4 + 1] = c[1]; data[(y * W + x) * 4 + 2] = c[2]; data[(y * W + x) * 4 + 3] = 255; };
  const red = [230, 40, 40], white = [255, 255, 255], dark = [12, 12, 16];
  for (const f of findings) {
    if (!f.at) continue;
    const px = Math.round(size / 2 + (f.at[0] - cx) * k), py = Math.round(size / 2 + (f.at[1] - cz) * k);
    for (let a = 0; a < 64; a++) { const t = (a / 64) * Math.PI * 2; for (const r of [9, 10]) set(Math.round(px + r * Math.cos(t)), Math.round(py + r * Math.sin(t)), r === 9 ? red : dark); }
    const s = String(f.n);
    let ox = px - Math.floor((s.length * 4) / 2);
    for (const ch of s) {
      const g = FONT[ch] || FONT['?'];
      for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') { for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) set(ox + gx + dx, py - 2 + gy + dy, dark); }
      for (let gy = 0; gy < FONT_H; gy++) for (let gx = 0; gx < g[gy].length; gx++) if (g[gy][gx] === '1') set(ox + gx, py - 2 + gy, white);
      ox += g[0].length + 1;
    }
  }
  return img;
}
