// X3: the key light of a reference image seen through a fitted camera (preview {match} with a placed view). Pure maths
// on the model's triangles and the reference pixels (unit-tested on made-up scenes rendered in the test):
// - cast shadow: with a ground plane (y), the model's triangles are projected along a candidate light direction onto
//   the ground and through the camera; the direction whose predicted shadow best overlaps the dark ground in the
//   reference wins (a search over the sphere, then refined);
// - facet shading: luminance of each visible face against its normal, lum = a_m + b_m * max(0, n . L) fitted per
//   material (a different paint colour does not bend the direction: each material gets its own a and b);
// - both: averaged when they agree, else the more confident one, with a note.
// Also measured: key / fill ratio (lit ground against shadowed ground, or a + b against a), shadow softness (how many
// boundary pixels are half-dark), highlight streaks on top faces (a roughness suggestion).
import { camOf } from '../model/formcam.js';

const lumOf = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
const D2R = Math.PI / 180;
/** The env sun convention: azimuth / elevation (deg) -> the unit direction toward the light. */
export const dirOf = (az, el) => [Math.cos(el * D2R) * Math.sin(az * D2R), Math.sin(el * D2R), Math.cos(el * D2R) * Math.cos(az * D2R)];
/** Angle in degrees between two light directions given as {azimuth, elevation}. */
export function angleBetween(a, b) {
  const p = dirOf(a.azimuth, a.elevation), q = dirOf(b.azimuth, b.elevation);
  return Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))) / D2R;
}

/** Triangles of a built mesh (internal units, overlays left out) with the material group index of each. -> {T, G} */
export function trisWithGroups(mesh) {
  let n = 0;
  for (const g of mesh.groups.values()) if (!g.overlay) n += g.idx.length / 3;
  const T = new Float64Array(n * 9), G = new Int32Array(n);
  let o = 0, t = 0, gi = 0;
  for (const g of mesh.groups.values()) {
    if (g.overlay) continue;
    for (let i = 0; i < g.idx.length; i++) { const v = g.idx[i] * 3; for (let c = 0; c < 3; c++) T[o++] = g.pos[v + c]; }
    for (let k = 0; k < g.idx.length / 3; k++) G[t++] = gi;
    gi++;
  }
  return { T, G };
}

/** Rasterise triangles through a camera: nearest triangle id per pixel and each triangle's normal (the side the camera sees). */
export function rasterFaces(T, cam, W, H) {
  const n = T.length / 9, zb = new Float64Array(W * H).fill(Infinity), id = new Int32Array(W * H).fill(-1), N = new Float64Array(n * 3);
  for (let t = 0; t < n; t++) {
    const o = t * 9, A = [T[o], T[o + 1], T[o + 2]], B = [T[o + 3], T[o + 4], T[o + 5]], C = [T[o + 6], T[o + 7], T[o + 8]];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    let nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
    const nl = Math.hypot(nx, ny, nz); if (nl < 1e-12) continue;
    nx /= nl; ny /= nl; nz /= nl;
    if (nx * (cam.pos[0] - A[0]) + ny * (cam.pos[1] - A[1]) + nz * (cam.pos[2] - A[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
    N[t * 3] = nx; N[t * 3 + 1] = ny; N[t * 3 + 2] = nz;
    const p = [cam.project(A), cam.project(B), cam.project(C)];
    if (p.some((q) => !q)) continue;
    fillTri(p, W, H, (q, z) => { if (z < zb[q]) { zb[q] = z; id[q] = t; } });
  }
  return { id, N, zb };
}
/** Scan-fill one projected triangle [[u, v, z] x3]: put(pixel index, z) for each covered pixel centre. */
export function fillTri(p, W, H, put) {
  const d = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
  if (Math.abs(d) < 1e-9) return;
  const x0 = Math.max(0, Math.floor(Math.min(p[0][0], p[1][0], p[2][0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(p[0][0], p[1][0], p[2][0])));
  const y0 = Math.max(0, Math.floor(Math.min(p[0][1], p[1][1], p[2][1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(p[0][1], p[1][1], p[2][1])));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const px = x + 0.5, py = y + 0.5;
    const w0 = ((p[1][0] - px) * (p[2][1] - py) - (p[2][0] - px) * (p[1][1] - py)) / d, w1 = ((p[2][0] - px) * (p[0][1] - py) - (p[0][0] - px) * (p[2][1] - py)) / d, w2 = 1 - w0 - w1;
    if (w0 < 0 || w1 < 0 || w2 < 0) continue;
    put(y * W + x, w0 * (p[0][2] ?? 0) + w1 * (p[1][2] ?? 0) + w2 * (p[2][2] ?? 0));
  }
}
/** The reference sampled at the analysis size: luminance 0..1 per pixel (NaN where transparent). */
export function sampleRef(ref, W, H) {
  const L = new Float64Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const rx = Math.min(ref.width - 1, Math.floor(((x + 0.5) * ref.width) / W)), ry = Math.min(ref.height - 1, Math.floor(((y + 0.5) * ref.height) / H)), ri = (ry * ref.width + rx) * 4;
    L[y * W + x] = ref.data[ri + 3] < 128 ? NaN : lumOf(ref.data, ri) / 255;
  }
  return L;
}
export const sizeFor = (ref, size) => { const s = Math.min(1, size / Math.max(ref.width, ref.height)); return [Math.max(8, Math.round(ref.width * s)), Math.max(8, Math.round(ref.height * s))]; };
/** A search over the sphere (elevations el0..el1), then a refinement: score(az, el) -> number | null (higher is better). */
export function searchSphere(score, el0, el1, step = 10) {
  const all = [];
  let best = null;
  for (let el = el0; el <= el1; el += step) for (let az = 0; az < 360; az += step) { const s = score(az, el); if (s === null) continue; all.push({ az, el, s }); if (!best || s > best.s) best = { az, el, s }; }
  if (!best) return null;
  for (let st = step / 2; st >= 1; st /= 2) {
    let moved = true;
    while (moved) {
      moved = false;
      for (const [da, de] of [[st, 0], [-st, 0], [0, st], [0, -st], [st, st], [-st, -st], [st, -st], [-st, st]]) {
        const az = (best.az + da + 360) % 360, el = Math.max(el0, Math.min(el1, best.el + de)), s = score(az, el);
        if (s !== null && s > best.s + 1e-9) { best = { az, el, s }; moved = true; }
      }
    }
  }
  // the best score among directions far (over 30 deg) from the winner: a close second means an ambiguous estimate
  let second = -Infinity;
  for (const c of all) if (angleBetween({ azimuth: c.az, elevation: c.el }, { azimuth: best.az, elevation: best.el }) > 30) second = Math.max(second, c.s);
  return { ...best, second };
}
export const level = (c) => (c >= 0.5 ? 'high' : c >= 0.25 ? 'medium' : 'low');

/**
 * The key light from the model's cast shadow on a ground plane. T = triangles (the camera's units), view = a placed
 * camera {pos, look, up?, fov, offset?}, ref = the reference image, ground = the plane's height (same units).
 * -> {azimuth, elevation, confidence, confidence_level, overlap, softness, key_fill, shadow_px, ground_px} | {why}
 */
export function lightFromShadow(T, view, ref, ground, size = 160) {
  const [W, H] = sizeFor(ref, size), cam = camOf({ ...view, size: [W, H] }), n = T.length / 9;
  const { id } = rasterFaces(T, cam, W, H), L = sampleRef(ref, W, H);
  // the model's footprint (xz) bounds the ground looked at: 4 x its radius around its centre
  let mnx = Infinity, mxx = -Infinity, mnz = Infinity, mxz = -Infinity, top = -Infinity;
  for (let i = 0; i < T.length; i += 3) { mnx = Math.min(mnx, T[i]); mxx = Math.max(mxx, T[i]); mnz = Math.min(mnz, T[i + 2]); mxz = Math.max(mxz, T[i + 2]); top = Math.max(top, T[i + 1]); }
  if (!(top > ground)) return { why: 'the model does not rise above the ground plane' };
  const cxm = (mnx + mxx) / 2, czm = (mnz + mxz) / 2, R = Math.max(mxx - mnx, mxz - mnz, top - ground) * 2.5;
  const gpix = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const q = y * W + x; if (id[q] >= 0 || Number.isNaN(L[q])) continue;
    const r = cam.ray(x + 0.5, y + 0.5); if (r[1] > -1e-6) continue;
    const t = (ground - cam.pos[1]) / r[1]; if (!(t > 0)) continue;
    const px = cam.pos[0] + r[0] * t, pz = cam.pos[2] + r[2] * t;
    if (Math.hypot(px - cxm, pz - czm) > R) continue;
    gpix.push(q);
  }
  if (gpix.length < 80) return { why: `too little ground plane in view (${gpix.length} px at ${W}x${H})` };
  const gl = gpix.map((q) => L[q]).sort((a, b) => a - b), lit = gl[Math.floor(gl.length * 0.75)];
  if (!(lit > 0.04)) return { why: 'the ground is too dark to see a shadow on it' };
  const S = new Uint8Array(W * H), isG = new Uint8Array(W * H);
  let ns = 0;
  for (const q of gpix) { isG[q] = 1; if (L[q] < lit * 0.62) { S[q] = 1; ns++; } }
  if (ns < Math.max(12, gpix.length * 0.004)) return { why: 'no cast shadow on the ground (the ground is evenly lit)' };
  const P = new Uint8Array(W * H);
  const predict = (az, el) => {
    P.fill(0);
    const d = dirOf(az, el);
    for (let t = 0; t < n; t++) {
      const o = t * 9, pts = [];
      for (let k = 0; k < 3; k++) {
        const X = [T[o + k * 3], T[o + k * 3 + 1], T[o + k * 3 + 2]], h = Math.max(0, X[1] - ground) / d[1];
        const pr = cam.project([X[0] - d[0] * h, ground, X[2] - d[2] * h]); if (!pr) break; pts.push(pr);
      }
      if (pts.length === 3) fillTri(pts, W, H, (q) => { P[q] = 1; });
    }
  };
  const score = (az, el) => {
    predict(az, el);
    let inter = 0, uni = 0;
    for (const q of gpix) { const a = P[q], b = S[q]; if (a && b) inter++; if (a || b) uni++; }
    return uni ? inter / uni : 0;
  };
  const best = searchSphere(score, 8, 85, 10);
  if (!best || best.s < 0.08) return { why: `no light direction casts the shadow seen on the ground (best overlap ${best ? best.s.toFixed(2) : 0})` };
  predict(best.az, best.el);
  // softness: half-dark pixels on the predicted shadow's edge; key / fill: lit ground against the shadow core
  let sh = 0, shn = 0;
  for (const q of gpix) if (P[q] && S[q]) { sh += L[q]; shn++; }
  const dark = shn ? sh / shn : lit * 0.3;
  let edge = 0, half = 0;
  for (const q of gpix) {
    const x = q % W, y = (q - x) / W; if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) continue;
    const e = P[q] !== P[q - 1] || P[q] !== P[q + 1] || P[q] !== P[q - W] || P[q] !== P[q + W];
    for (const k of e ? [q - 1, q, q + 1] : []) { if (!isG[k]) continue; edge++; const f = (L[k] - dark) / Math.max(1e-6, lit - dark); if (f > 0.2 && f < 0.8) half++; }
  }
  const conf = Math.max(0, Math.min(1, best.s * 1.4 * Math.min(1, ((best.s - Math.max(0, best.second)) / best.s) * 3)));
  return {
    azimuth: +best.az.toFixed(1), elevation: +best.el.toFixed(1), confidence: +conf.toFixed(2), confidence_level: level(conf),
    overlap: +best.s.toFixed(3), softness: edge ? +Math.min(1, (half / edge) * 1.5).toFixed(2) : null,
    key_fill: dark > 0.004 ? +Math.min(30, lit / dark).toFixed(2) : null, shadow_px: ns, ground_px: gpix.length,
  };
}

/**
 * The key light from facet shading (INT4, X3: per material). T, view, ref as lightFromShadow; G = material index per
 * triangle (optional: one material). -> {azimuth, elevation, confidence, confidence_level, r2, pixels, key_fill,
 * streaks:{top_faces, with_streaks}} | {why}
 */
export function lightFromFacets(T, view, ref, G = null, size = 200) {
  const [W, H] = sizeFor(ref, size), cam = camOf({ ...view, size: [W, H] }), n = T.length / 9;
  const { id, N } = rasterFaces(T, cam, W, H), L = sampleRef(ref, W, H);
  const cnt = new Float64Array(n), sum = new Float64Array(n), px = new Map();
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const q = y * W + x, t = id[q];
    if (t < 0 || id[q - 1] !== t || id[q + 1] !== t || id[q - W] !== t || id[q + W] !== t || Number.isNaN(L[q])) continue;
    cnt[t]++; sum[t] += L[q];
    if (N[t * 3 + 1] > 0.7) { if (!px.has(t)) px.set(t, []); px.get(t).push(L[q]); }
  }
  // faces grouped per material; a material seen from fewer than 2 directions carries no direction
  const mats = new Map();
  let total = 0;
  for (let t = 0; t < n; t++) if (cnt[t]) {
    const g = G ? G[t] : 0; if (!mats.has(g)) mats.set(g, { F: [], dirs: new Set() });
    const m = mats.get(g); m.F.push({ w: cnt[t], m: sum[t] / cnt[t], nx: N[t * 3], ny: N[t * 3 + 1], nz: N[t * 3 + 2] });
    m.dirs.add(`${Math.round(N[t * 3] * 4)},${Math.round(N[t * 3 + 1] * 4)},${Math.round(N[t * 3 + 2] * 4)}`);
  }
  const groups = [...mats.values()].filter((m) => m.dirs.size >= 2);
  for (const m of groups) for (const f of m.F) total += f.w;
  if (total < 60 || !groups.some((m) => m.dirs.size >= 3)) return { why: `too few lit faces seen through the camera (${total} px over ${groups.length} materials)` };
  let sst = 0;
  for (const m of groups) { let mw = 0, mm = 0; for (const f of m.F) { mw += f.w; mm += f.w * f.m; } mm /= mw; for (const f of m.F) sst += f.w * (f.m - mm) ** 2; }
  if (sst < 1e-6 * total) return { why: 'the faces are evenly lit (no shading to read a direction from)' };
  const fitAt = (az, el) => {
    const D = dirOf(az, el);
    let sse = 0, A = 0, B = 0, wsum = 0, ok = false;
    for (const m of groups) {
      let s0 = 0, s1 = 0, s11 = 0, sy = 0, s1y = 0;
      for (const f of m.F) { const d = Math.max(0, f.nx * D[0] + f.ny * D[1] + f.nz * D[2]); s0 += f.w; s1 += f.w * d; s11 += f.w * d * d; sy += f.w * f.m; s1y += f.w * d * f.m; }
      const det = s0 * s11 - s1 * s1;
      let a = sy / s0, b = 0;
      if (det > 1e-9 * s0 * s0) { b = (s0 * s1y - s1 * sy) / det; a = (sy - b * s1) / s0; }
      if (b < 0) { b = 0; a = sy / s0; } else if (b > 0) ok = true;
      for (const f of m.F) { const d = Math.max(0, f.nx * D[0] + f.ny * D[1] + f.nz * D[2]); sse += f.w * (f.m - a - b * d) ** 2; }
      A += a * s0; B += b * s0; wsum += s0;
    }
    return ok ? { sse, a: A / wsum, b: B / wsum } : null;
  };
  let last = null;
  const best = searchSphere((az, el) => { const r = fitAt(az, el); return r ? -r.sse : null; }, -80, 85, 10);
  if (!best) return { why: 'no light direction explains the shading' };
  last = fitAt(best.az, best.el);
  const r2 = Math.max(0, 1 - last.sse / sst), r2second = Number.isFinite(best.second) ? Math.max(0, 1 + best.second / sst) : 0;
  if (r2 < 0.2) return { why: `the shading does not follow one light (fit r2 ${r2.toFixed(2)})` };
  const conf = Math.max(0, Math.min(1, r2 * Math.min(1, (r2 - r2second) * 4 + 0.2)));
  // highlight streaks: top faces whose brightest pixels stand well above the face's mean
  let topF = 0, streak = 0;
  for (const v of px.values()) { if (v.length < 12) continue; topF++; v.sort((a, b) => a - b); const mn = v.reduce((s, x) => s + x, 0) / v.length, p95 = v[Math.floor(v.length * 0.95)]; if (p95 > 0.6 && p95 > mn * 1.45) streak++; }
  return {
    azimuth: +(((best.az % 360) + 360) % 360).toFixed(1), elevation: +best.el.toFixed(1), confidence: +conf.toFixed(2), confidence_level: level(conf),
    r2: +r2.toFixed(3), pixels: total, key_fill: last.a > 0.004 ? +Math.min(30, (last.a + last.b) / last.a).toFixed(2) : null,
    streaks: { top_faces: topF, with_streaks: streak },
  };
}

/**
 * The light estimate of a reference through a fitted camera: cast shadow (when ground is a number) and facet shading,
 * combined. highlight = measureImage's highlight {color, kelvin}. -> {direction?, confidence, from, key_fill,
 * softness, kelvin, color, material, not_estimated:[...], shadow?, shading?}
 */
export function estimateLight(T, view, ref, { ground = null, G = null, highlight = null, shadow = null } = {}) {
  // X6: shadow = a cast-shadow estimate made elsewhere (lightground.js: the ground is a part of the model)
  const sh = shadow ?? (ground === null || ground === undefined ? { why: 'no ground plane: give ground:<y> (or a set), or ground:"<part id>" / a part with ground:true, to read the cast shadow' } : lightFromShadow(T, view, ref, Number(ground)));
  const fa = lightFromFacets(T, view, ref, G);
  const not = [], notes = [];
  let dir = null, from = null, conf = 0;
  const okS = sh.azimuth !== undefined, okF = fa.azimuth !== undefined;
  if (okS && okF) {
    const ang = angleBetween(sh, fa);
    if (ang < 25) {
      const ws = sh.confidence + 1e-3, wf = fa.confidence + 1e-3, a = dirOf(sh.azimuth, sh.elevation), b = dirOf(fa.azimuth, fa.elevation);
      const v = a.map((x, k) => x * ws + b[k] * wf), l = Math.hypot(...v);
      dir = { azimuth: +((((Math.atan2(v[0], v[2]) / D2R) % 360) + 360) % 360).toFixed(1), elevation: +(Math.asin(v[1] / l) / D2R).toFixed(1) };
      from = 'cast shadow + facet shading'; conf = Math.min(1, Math.max(sh.confidence, fa.confidence) + 0.15);
    } else {
      const pick = sh.confidence >= fa.confidence ? sh : fa;
      dir = { azimuth: pick.azimuth, elevation: pick.elevation }; from = pick === sh ? 'cast shadow' : 'facet shading'; conf = pick.confidence * 0.8;
      notes.push(`cast shadow and facet shading disagree by ${Math.round(ang)} deg: the ${from} estimate was kept (confidence ${pick.confidence} vs ${(pick === sh ? fa : sh).confidence})`);
    }
  } else if (okS) { dir = { azimuth: sh.azimuth, elevation: sh.elevation }; from = 'cast shadow'; conf = sh.confidence; }
  else if (okF) { dir = { azimuth: fa.azimuth, elevation: fa.elevation }; from = 'facet shading'; conf = fa.confidence; }
  if (!okS) not.push(`cast shadow: ${sh.why}`);
  if (!okF) not.push(`facet shading: ${fa.why}`);
  if (!dir) not.push('key direction: neither the shadow nor the shading named one');
  const keyFill = (okS && sh.key_fill) || (okF && fa.key_fill) || null;
  if (!keyFill) not.push('key / fill ratio');
  const softness = okS ? sh.softness : null;
  if (softness === null) not.push('shadow softness (needs a cast shadow on the ground)');
  let material = null;
  if (okF && fa.streaks.top_faces >= 2) {
    const share = fa.streaks.with_streaks / fa.streaks.top_faces;
    material = share >= 0.3 ? { roughness: 0.25, note: `highlight streaks on ${fa.streaks.with_streaks} of ${fa.streaks.top_faces} top faces: lower roughness to 0.2-0.3 (or a clearcoat) on those materials` }
      : { roughness: 0.6, note: `no highlight streaks on top faces (${fa.streaks.top_faces} seen): matte, roughness 0.5-0.7` };
  } else not.push('specular / roughness (fewer than 2 top faces seen)');
  return {
    ...(dir ? { direction: dir } : {}), confidence: +conf.toFixed(2), confidence_level: level(conf), from,
    key_fill: keyFill, softness, ...(highlight ? { kelvin: highlight.kelvin, color: highlight.color } : {}), ...(material ? { material } : {}),
    ...(dir ? { direction_dir: dirOf(dir.azimuth, dir.elevation).map((v) => +v.toFixed(3)) } : {}), ...(sh.falloff ? { falloff: sh.falloff } : {}), ...(sh.receiver ? { receiver: sh.receiver } : {}),
    not_estimated: not, notes, shadow: sh, shading: fa,
  };
}
