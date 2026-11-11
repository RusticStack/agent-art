// The "lit" sheet renderer (bench 0.2): renders the DELIVERED .glb (not the workspace model) with the
// engine's software rasterizer (src/raster3d.js), so the sheet shows what a player or a judge would get:
//   - a neutral mid-value backdrop (not the old near-black), bright even key + fill light
//   - every view framed so the asset fills about 75% of its cell (orthographic views are fitted one by one)
//   - a flat round ground with a soft shadow (a ground line in the side views) under objects
//   - a 1.8 m grey mannequin beside the asset in the iso and side views when the brief says it has a real size
//   - interior briefs: eye-level cameras inside (1.7 m above the floor) looking along the space
//   - scene briefs: an aerial view and three eye-level views from standing points on the floor
// Deterministic: fixed cameras, fixed light, no randomness. 2x supersampled and averaged down.
// Interface: see renderers/software.mjs. Extras used by sheet.mjs: viewIds(flags), label(id), header(ctx).
import fs from 'node:fs';
import { makeCamera, renderCamera } from '../../../src/raster3d.js';
import { moodOpts } from '../../../src/modelkit.js';
import { loadScene, figureGroups, groundGroups, shadowGroup } from '../glbscene.mjs';
import { drawText, textW } from '../sheet.mjs';
import { longAxisOf } from '../geom.mjs';
import * as software from './software.mjs';

export const id = 'lit';
/** Share of the cell the asset's larger side fills in a fitted view. */
export const FILL = 0.75;
const SS = 2;
const EYE = 1.7;
const NEAR = 0.04;
const KEY = [-0.5, 0.8, 0.45];
const UP = [0, 1, 0];

const VIEW_SPEC = { iso: 'iso', front: 'front', side: 'side', back: 'back', top: 'top' };
const LABELS = { eye_a: 'inside A, 1.7 m eye', eye_b: 'inside B, 1.7 m eye', eye_c: 'inside C, 1.7 m eye', aerial: 'aerial', eye_1: 'eye level 1', eye_2: 'eye level 2', eye_3: 'eye level 3' };

/** The standard views of a brief (flags: {interior, scene}); the first five are always iso front side back top. */
export function viewIds(flags = {}) {
  const ids = ['iso', 'front', 'side', 'back', 'top'];
  if (flags.interior) ids.push('eye_a', 'eye_b', 'eye_c');
  if (flags.scene) ids.push('aerial', 'eye_1', 'eye_2', 'eye_3');
  return ids;
}
export const label = (v) => LABELS[v] || v;

// ---------------------------------------------------------------------------------------------
// scene preparation (cached on ctx)

const norm3 = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Floor of an interior or a scene: the lowest level where up-facing surface covers a fair share of the footprint; also the up-facing triangle centroids near it. */
function floorOf(sc) {
  const { min, max, size } = sc.bounds;
  const foot = Math.max(1e-6, size[0] * size[2]);
  const tris = [];
  for (const g of sc.groups) {
    if (g.tex.material?.blend) continue;
    for (let f = 0; f + 2 < g.idx.length; f += 3) {
      const a = g.idx[f] * 3, b = g.idx[f + 1] * 3, c = g.idx[f + 2] * 3;
      const ux = g.pos[b] - g.pos[a], uy = g.pos[b + 1] - g.pos[a + 1], uz = g.pos[b + 2] - g.pos[a + 2], vx = g.pos[c] - g.pos[a], vy = g.pos[c + 1] - g.pos[a + 1], vz = g.pos[c + 2] - g.pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
      if (l < 1e-12 || ny / l < 0.9) continue;
      // a big flat triangle (a box top is two) is split into pieces of about 0.5 m2 so that standing points can be anywhere on it
      const split = (p, q, r, area, depth) => {
        if (area <= 0.5 || depth > 6) { tris.push({ y: (p[1] + q[1] + r[1]) / 3, area, x: (p[0] + q[0] + r[0]) / 3, z: (p[2] + q[2] + r[2]) / 3 }); return; }
        const m = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2, (u[2] + v[2]) / 2];
        const pq = m(p, q), qr = m(q, r), rp = m(r, p);
        for (const t of [[p, pq, rp], [pq, q, qr], [rp, qr, r], [pq, qr, rp]]) split(t[0], t[1], t[2], area / 4, depth + 1);
      };
      split([g.pos[a], g.pos[a + 1], g.pos[a + 2]], [g.pos[b], g.pos[b + 1], g.pos[b + 2]], [g.pos[c], g.pos[c + 1], g.pos[c + 2]], l / 2, 0);
    }
  }
  if (!tris.length) return { y: min[1], tris: [] };
  const bin = (y) => Math.round(y / 0.05);
  const hist = new Map();
  for (const t of tris) hist.set(bin(t.y), (hist.get(bin(t.y)) || 0) + t.area);
  // the same rule as scene.mjs: the lowest level whose up-facing area is at least half of the largest level's
  let top = 0, y = min[1];
  for (const a of hist.values()) top = Math.max(top, a);
  for (const k of [...hist.keys()].sort((p, q) => p - q)) { if (hist.get(k) >= 0.5 * top) { y = k * 0.05; break; } }
  void max; void foot;
  return { y, tris: tris.filter((t) => Math.abs(t.y - y) <= 0.3 && t.area > 1e-4) };
}

function prepare(ctx) {
  if (ctx._sc) return ctx._sc;
  if (!ctx.glb || !fs.existsSync(ctx.glb)) throw new Error('the lit renderer needs the delivered .glb (ctx.glb)');
  const sc = loadScene(fs.readFileSync(ctx.glb));
  const b = sc.bounds;
  sc.centre = b.min.map((v, i) => (v + b.max[i]) / 2);
  sc.points = sc.sample(30000);
  sc.radius = Math.max(1e-3, Math.hypot(...b.size) / 2);
  sc.flags = ctx.flags || {};
  sc.long = longAxisOf(b);
  if (sc.flags.interior || sc.flags.scene) sc.floor = floorOf(sc);
  ctx._sc = sc;
  return sc;
}

// ---------------------------------------------------------------------------------------------
// image helpers (RGBA Uint8ClampedArray images)

const lerp3 = (a, b, f) => a.map((v, i) => v + (b[i] - v) * f);
/** Vertical gradient backdrop. */
function backdrop(W, H, top, bottom) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    const c = lerp3(top, bottom, y / Math.max(1, H - 1));
    for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = 255; }
  }
  return { width: W, height: H, data };
}
/** src over dst (dst is opaque); src alpha is 0 or 255 (the rasterizer is binary). */
function over(dst, src) {
  for (let i = 0; i < src.data.length; i += 4) if (src.data[i + 3] > 127) { dst.data[i] = src.data[i]; dst.data[i + 1] = src.data[i + 1]; dst.data[i + 2] = src.data[i + 2]; dst.data[i + 3] = 255; }
}
/** Box blur (radius r px, two passes) of a 0..1 mask. */
function blur(mask, W, H, r) {
  const tmp = new Float32Array(mask.length);
  let a = mask, b = tmp;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < H; y++) { // horizontal
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += a[y * W + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) {
        b[y * W + x] = sum / (2 * r + 1);
        sum += a[y * W + Math.min(W - 1, x + r + 1)] - a[y * W + Math.max(0, x - r)];
      }
    }
    [a, b] = [b, a];
    for (let x = 0; x < W; x++) { // vertical
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += a[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) {
        b[y * W + x] = sum / (2 * r + 1);
        sum += a[Math.min(H - 1, y + r + 1) * W + x] - a[Math.max(0, y - r) * W + x];
      }
    }
    [a, b] = [b, a];
  }
  return a;
}
function downsample(img, k) {
  if (k === 1) return img;
  const W = img.width / k, H = img.height / k;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) { const p = ((y * k + dy) * img.width + x * k + dx) * 4; r += img.data[p]; g += img.data[p + 1]; b += img.data[p + 2]; a += img.data[p + 3]; }
    const n = k * k, o = (y * W + x) * 4;
    data[o] = r / n; data[o + 1] = g / n; data[o + 2] = b / n; data[o + 3] = a / n;
  }
  return { width: W, height: H, data };
}

// ---------------------------------------------------------------------------------------------
// lighting and cameras

const LIGHT = { ...moodOpts([], { ambient: 0.56, ambient_color: '#ffffff', key: { dir: KEY, color: '#fff6ea', strength: 0.62 }, fill: { dir: [0.55, 0.25, -0.5], color: '#dfe6ff', strength: 0.28 }, rim: false, lights: false }), bg: null };
const FLAT = { bg: null, ambient: 1 };
/** A mild tone lift (gamma 0.8) of the asset's pixels so dark materials stay legible. */
const LIFT = Uint8ClampedArray.from({ length: 256 }, (_, i) => Math.round(255 * (i / 255) ** 0.8));

const BACKDROPS = { object: [[184, 188, 194], [150, 154, 162]], scene: [[198, 204, 212], [168, 174, 182]], eye: [[196, 202, 210], [160, 165, 172]] };

/** Distance along `dir` from `look` at which the points fill `fill` of the half-frame (perspective, vertical fov). */
function fitDistance(points, look, dir, fov, fill) {
  const zc = dir; // camera sits at look + dir * d, looking back at look
  const xc = norm3(cross3(UP, zc)), yc = cross3(zc, xc);
  const t = Math.tan((fov / 2) * Math.PI / 180) * fill;
  const need = points.map((p) => { const q = [p[0] - look[0], p[1] - look[1], p[2] - look[2]]; return { x: Math.abs(dot3(q, xc)), y: Math.abs(dot3(q, yc)), s: dot3(q, zc) }; });
  let lo = 1e-3, hi = 1e5;
  for (let i = 0; i < 60; i++) {
    const d = (lo + hi) / 2;
    const ok = need.every((n) => { const z = d - n.s; return z > 1e-3 && Math.max(n.x, n.y) / z <= t; });
    if (ok) hi = d; else lo = d;
  }
  return hi;
}
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dirOf = (yawDeg, pitchDeg) => { const y = (yawDeg * Math.PI) / 180, p = (pitchDeg * Math.PI) / 180; return [Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)]; };

/** Vertices and triangle centres of the geometry between knee and head height over the floor (what a person standing there would bump into). Thinned to a few thousand points. */
function obstaclePoints(sc, floorY) {
  const out = [];
  for (const g of sc.groups) {
    const P = g.pos, I = g.idx;
    for (let f = 0; f + 2 < I.length; f += 3) {
      const a = I[f] * 3, b = I[f + 1] * 3, c = I[f + 2] * 3;
      const lo = Math.min(P[a + 1], P[b + 1], P[c + 1]), hi = Math.max(P[a + 1], P[b + 1], P[c + 1]);
      if (hi <= floorY + 0.2 || lo >= floorY + 1.9) continue;
      out.push([(P[a] + P[b] + P[c]) / 3, 0, (P[a + 2] + P[b + 2] + P[c + 2]) / 3], [P[a], 0, P[a + 2]], [P[b], 0, P[b + 2]], [P[c], 0, P[c + 2]]);
    }
  }
  if (out.length > 6000) { const step = out.length / 6000; return Array.from({ length: 6000 }, (_, i) => out[Math.floor(i * step)]); }
  return out;
}

/** Camera spec + extras for a view id. -> {cam (for size RS), kind, figureAt?, ground?} */
function planView(sc, vid, RS, S) {
  const fl = sc.flags;
  const margin = Math.round((RS * (1 - FILL)) / 2);
  const c = sc.centre, b = sc.bounds;
  if (VIEW_SPEC[vid]) {
    let fit = sc.points;
    let fig = null;
    const wantFigure = fl.figure && (vid === 'iso' || vid === 'side');
    const groundY = b.min[1];
    if (wantFigure) {
      const cam0 = makeCamera(VIEW_SPEC[vid], RS, RS, sc.points, { margin });
      const xc = cam0.basis[0];
      const h = norm3([xc[0], 0, xc[2]]);
      let ext = 0;
      for (const p of sc.points) ext = Math.max(ext, (p[0] - c[0]) * h[0] + (p[2] - c[2]) * h[2]);
      const gap = Math.max(0.6, 0.06 * Math.max(...b.size));
      const fx = c[0] + h[0] * (ext + gap), fz = c[2] + h[2] * (ext + gap);
      fig = { x: fx, z: fz, y: groundY };
      fit = [...sc.points, [fx - 0.3, groundY, fz], [fx + 0.3, groundY + 1.8, fz]];
    }
    const cam = makeCamera(VIEW_SPEC[vid], RS, RS, fit, { margin });
    return { cam, kind: 'object', fig, ground: fl.ground !== false && vid !== undefined };
  }
  const near = NEAR;
  if (vid === 'aerial') {
    const fov = 40, dir = dirOf(35, 38), d = fitDistance(sc.points, c, dir, fov, FILL);
    return { cam: makeCamera({ pos: c.map((v, i) => v + dir[i] * d), look: c, fov }, RS, RS, [], { near }), kind: 'scene' };
  }
  if (/^eye_[abc]$/.test(vid)) {
    const L = sc.long, W = L === 0 ? 2 : 0, len = b.size[L], wid = b.size[W];
    const eyeY = Math.min((sc.floor?.y ?? b.min[1]) + EYE, b.max[1] - 0.15);
    const at = (l, w) => { const p = [0, eyeY, 0]; p[L] = l; p[W] = w; return p; };
    const inset = Math.max(0.5, Math.min(1.2, 0.06 * len)), mid = (b.min[W] + b.max[W]) / 2;
    let pos, look;
    if (vid === 'eye_a') { pos = at(b.min[L] + inset, mid); look = at(b.max[L], mid); }
    else if (vid === 'eye_b') { pos = at(b.max[L] - inset, mid); look = at(b.min[L], mid); }
    else { pos = at(b.min[L] + 0.4 * len, mid - 0.28 * wid); look = at(b.min[L] + 0.95 * len, mid + 0.3 * wid); }
    look[1] = eyeY - 0.1;
    return { cam: makeCamera({ pos, look, fov: 78 }, RS, RS, [], { near }), kind: 'eye' };
  }
  if (/^eye_[123]$/.test(vid)) {
    const k = Number(vid.slice(4)) - 1;
    const tris = sc.floor?.tris?.length ? sc.floor.tris : null;
    let fcx = c[0], fcz = c[2], R = Math.hypot(b.size[0], b.size[2]) / 2;
    if (tris) {
      let a = 0; fcx = 0; fcz = 0;
      for (const t of tris) { a += t.area; fcx += t.x * t.area; fcz += t.z * t.area; }
      fcx /= a; fcz /= a;
      R = Math.max(...tris.map((t) => Math.hypot(t.x - fcx, t.z - fcz)));
    }
    // a vista: most of the scene lies away from the floor (a terrace looking out at a skyline); then the three views stand on the floor and look out toward it
    let mx = 0, mz = 0;
    for (const p of sc.points) { mx += p[0]; mz += p[2]; }
    mx /= sc.points.length; mz /= sc.points.length;
    const vx = mx - fcx, vz = mz - fcz, vd = Math.hypot(vx, vz), vista = vd > 0.6 * R;
    const a0 = Math.atan2(vz, vx);
    if (process.env.BENCH3D_DEBUG) console.error(`eye ${vid}: floor centre ${fcx.toFixed(1)},${fcz.toFixed(1)} R ${R.toFixed(1)} scene centroid ${mx.toFixed(1)},${mz.toFixed(1)} vista ${vista}`);
    const th = vista ? a0 + (k - 1) * 0.9 : ((25 + k * 120) * Math.PI) / 180;
    const tx = fcx + (vista ? 0.5 : 0.55) * R * Math.cos(th), tz = fcz + (vista ? 0.5 : 0.55) * R * Math.sin(th);
    let sx = tx, sz = tz;
    const fy = sc.floor?.y ?? b.min[1];
    if (tris) {
      // the standing point: the floor spot nearest the target that has clear space around it (nothing from knee to head within 1.5 m, relaxed to 0.8 m)
      const obstacles = sc.obstacles || (sc.obstacles = obstaclePoints(sc, fy));
      const ranked = tris.map((t) => ({ t, d: Math.hypot(t.x - tx, t.z - tz) })).sort((p, q) => p.d - q.d);
      const clear = (t, r) => !obstacles.some((p) => Math.hypot(p[0] - t.x, p[2] - t.z) < r);
      let pick = null;
      for (const r of [1.5, 0.8, 0.4]) {
        const near = ranked.filter((e) => e.d <= ranked[0].d + 0.35 * R).slice(0, 600);
        pick = near.find((e) => clear(e.t, r)) || ranked.slice(0, 2000).find((e) => clear(e.t, r)) || null;
        if (pick) break;
      }
      const t = (pick || ranked[0]).t;
      sx = t.x; sz = t.z;
    }
    const y = fy + EYE;
    const th2 = th + Math.PI / 2;
    let look = [fcx + 0.2 * R * Math.cos(th2), y - 0.25, fcz + 0.2 * R * Math.sin(th2)];
    if (vista) {
      const ak = a0 + (k - 1) * 0.35, ahead = Math.min(vd, 40);
      look = [sx + ahead * Math.cos(ak), y + 0.12 * ahead, sz + ahead * Math.sin(ak)];
    }
    return { cam: makeCamera({ pos: [sx, y, sz], look, fov: 72 }, RS, RS, [], { near }), kind: 'eye' };
  }
  throw new Error(`unknown view ${vid}`);
}

/**
 * The rasterizer drops every triangle with a vertex behind the near plane instead of clipping it, which
 * would punch holes in the long walls seen from inside. Clip against the camera's near plane here
 * (positions, normals and uvs interpolated). Groups with nothing straddling are returned as they are.
 */
function clipNear(groups, cam, near) {
  const fwd = cam.basis[2].map((v) => -v), eye = cam.pos;
  const depth = (g, i) => (g.pos[i * 3] - eye[0]) * fwd[0] + (g.pos[i * 3 + 1] - eye[1]) * fwd[1] + (g.pos[i * 3 + 2] - eye[2]) * fwd[2];
  return groups.map((g) => {
    let straddle = false;
    for (let f = 0; f + 2 < g.idx.length && !straddle; f += 3) {
      const a = depth(g, g.idx[f]) >= near, b = depth(g, g.idx[f + 1]) >= near, c = depth(g, g.idx[f + 2]) >= near;
      straddle = !(a === b && b === c);
    }
    if (!straddle) return g;
    const pos = [], nrm = [], uv = [];
    const push = (v) => { pos.push(v[0], v[1], v[2]); nrm.push(v[3], v[4], v[5]); uv.push(v[6], v[7]); };
    const vert = (i) => [g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2], g.nrm[i * 3], g.nrm[i * 3 + 1], g.nrm[i * 3 + 2], g.uv[i * 2], g.uv[i * 2 + 1]];
    const dep = (v) => (v[0] - eye[0]) * fwd[0] + (v[1] - eye[1]) * fwd[1] + (v[2] - eye[2]) * fwd[2];
    for (let f = 0; f + 2 < g.idx.length; f += 3) {
      const tri = [vert(g.idx[f]), vert(g.idx[f + 1]), vert(g.idx[f + 2])];
      const poly = [];
      for (let k = 0; k < 3; k++) {
        const p = tri[k], q = tri[(k + 1) % 3], dp = dep(p), dq = dep(q);
        if (dp >= near) poly.push(p);
        if ((dp >= near) !== (dq >= near)) { const t = (near - dp) / (dq - dp); poly.push(p.map((x, j) => x + (q[j] - x) * t)); }
      }
      for (let k = 1; k + 1 < poly.length; k++) { push(poly[0]); push(poly[k]); push(poly[k + 1]); }
    }
    const n = pos.length / 3;
    return { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: Uint32Array.from({ length: n }, (_, i) => i), tex: g.tex };
  });
}

/** The lit asset layer (transparent background): near-plane clipped for perspective cameras, tone lifted. */
function drawAsset(groups, cam, RS) {
  const A = renderCamera(cam.perspective ? clipNear(groups, cam, NEAR * 1.05) : groups, cam, RS, RS, LIGHT);
  for (let i = 0; i < A.data.length; i += 4) if (A.data[i + 3] > 127) { A.data[i] = LIFT[A.data[i]]; A.data[i + 1] = LIFT[A.data[i + 1]]; A.data[i + 2] = LIFT[A.data[i + 2]]; }
  return A;
}

/** Render one planned view to an S x S image. */
function renderPlanned(sc, plan, S) {
  const RS = S * SS;
  const [top, bottom] = BACKDROPS[plan.kind] || BACKDROPS.object;
  const img = backdrop(RS, RS, top, bottom);
  const { cam } = plan;
  let casters = sc.groups;
  let figGroups = [];
  if (plan.fig) { figGroups = figureGroups(plan.fig.x, plan.fig.y, plan.fig.z); casters = [...sc.groups, ...figGroups]; }
  if (plan.kind === 'object' && plan.ground) {
    const b = sc.bounds, c = sc.centre;
    let rmax = 0;
    for (const p of sc.points) rmax = Math.max(rmax, Math.hypot(p[0] - c[0], p[2] - c[2]));
    if (plan.fig) rmax = Math.max(rmax, Math.hypot(plan.fig.x - c[0], plan.fig.z - c[2]) + 0.4);
    const R = rmax * 1.15 + 0.04 * Math.max(...b.size), gy = b.min[1], thick = Math.max(0.02, 0.03 * Math.max(...b.size));
    const G = renderCamera(groundGroups(c[0], gy, c[2], R, thick), cam, RS, RS, FLAT);
    over(img, G);
    const onGround = new Uint8Array(RS * RS);
    for (let i = 0; i < onGround.length; i++) onGround[i] = G.data[i * 4 + 3] > 127 ? 1 : 0;
    const dark = new Float32Array(RS * RS);
    for (const [L, strength, r] of [[norm3(KEY), 0.3, Math.round(RS * 0.008)], [UP, 0.3, Math.round(RS * 0.028)]]) {
      const M = renderCamera([shadowGroup(casters, gy, L)], cam, RS, RS, FLAT);
      const mask = new Float32Array(RS * RS);
      for (let i = 0; i < mask.length; i++) mask[i] = M.data[i * 4 + 3] > 127 ? 1 : 0;
      const bl = blur(mask, RS, RS, Math.max(1, r));
      for (let i = 0; i < dark.length; i++) dark[i] = Math.max(dark[i], bl[i] * strength) + 0.4 * Math.min(dark[i], bl[i] * strength);
    }
    for (let i = 0; i < dark.length; i++) {
      if (!onGround[i]) continue;
      const f = 1 - Math.min(0.62, dark[i]);
      img.data[i * 4] *= f; img.data[i * 4 + 1] *= f; img.data[i * 4 + 2] *= f;
    }
  }
  over(img, drawAsset([...sc.groups, ...figGroups], cam, RS));
  const out = downsample(img, SS);
  if (plan.fig) {
    const p = cam.project([plan.fig.x, plan.fig.y, plan.fig.z]);
    const sx = Math.round(p[0] / SS), sy = Math.round(p[1] / SS);
    const text = '1.8 M', w = textW(text, 2);
    drawText(out, text, Math.max(2, Math.min(S - w - 2, sx - Math.floor(w / 2))), Math.max(2, Math.min(S - 14, sy + 8)), 2, [52, 56, 64, 255]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// interface

export async function views(ctx, ids) {
  const sc = prepare(ctx);
  const out = new Map();
  for (const vid of ids) {
    try { out.set(vid, renderPlanned(sc, planView(sc, vid, ctx.size * SS, ctx.size), ctx.size)); } catch (e) { if (process.env.BENCH3D_DEBUG) console.error(`lit view ${vid}: ${e.stack}`); }
  }
  return out;
}

/** A close-up through a placed camera (target.camera in model px: divided by ctx.ppu to metres). */
export async function detail(ctx, target = {}) {
  if (!target.camera) return null;
  const sc = prepare(ctx);
  const k = 1 / (ctx.ppu || 1), cm = target.camera;
  const RS = ctx.size * SS;
  const look = cm.look.map((v) => v * k);
  let pos = cm.pos.map((v) => v * k);
  if (sc.flags.interior) {
    // inside a room the placed camera may sit outside the walls (the target is far from where it was best seen): pull it in along its ray
    const b = sc.bounds, m = 0.3;
    const inside = (p) => p.every((v, i) => v >= b.min[i] + m && v <= b.max[i] - m);
    for (let i = 0; i < 40 && !inside(pos); i++) pos = pos.map((v, j) => look[j] + (v - look[j]) * 0.9);
    pos = pos.map((v, i) => Math.min(b.max[i] - m, Math.max(b.min[i] + m, v)));
  }
  const cam = makeCamera({ pos, look, fov: cm.fov || 40 }, RS, RS, [], { near: NEAR });
  const img = backdrop(RS, RS, ...BACKDROPS.object);
  over(img, drawAsset(sc.groups, cam, RS));
  return downsample(img, SS);
}

export const atlas = software.atlas;

/** Extra header text: the delivered size in metres. */
export function header(ctx) {
  const b = prepare(ctx).bounds.size;
  return `${b.map((v) => (v >= 10 ? v.toFixed(0) : v.toFixed(2))).join(' x ')} m`;
}
