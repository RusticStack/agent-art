// Throwaway dev renders for the fp3 steps (plan-fp.md section 12): node scripts/fp3-dev.js <step> [outDir]
// Writes PNGs to C:\dev-overflow\claude-tmp\fp3\steps\ (never into the repo).
import fs from 'node:fs';
import path from 'node:path';
import { encodePNG } from '../src/png.js';
import { gunModel } from '../src/fpkit.js';
import { buildRig } from '../src/fpsweep.js';
import { cam3, rasterG, drawableOfNodes, m34 } from '../src/fp3raster.js';
import { stylize, autoTexel, STYLE3, rebuildRamps, paletteOf, mergePalette, MATS, mat3 } from '../src/fp3style.js';
import { placeHip, hipRotation } from '../src/fp3anim.js';
import { styleMetrics } from '../src/fp3check.js';
import { FONT, FONT_H } from '../src/fonts.js';

const OUT = process.argv[3] || 'C:/dev-overflow/claude-tmp/fp3/steps';
fs.mkdirSync(OUT, { recursive: true });
const save = (name, img) => { fs.writeFileSync(path.join(OUT, name), encodePNG(img.width, img.height, img.data)); console.log('wrote', name, img.width + 'x' + img.height); };

// ---------- image helpers ----------
export const img = (w, h, bg) => { const d = new Uint8ClampedArray(w * h * 4); if (bg) for (let i = 0; i < w * h; i++) d.set(bg, i * 4); return { width: w, height: h, data: d }; };
export function blit(dst, src, X, Y, k = 1) {
  for (let y = 0; y < src.height * k; y++) for (let x = 0; x < src.width * k; x++) {
    const s = (((y / k) | 0) * src.width + ((x / k) | 0)) * 4, X2 = X + x, Y2 = Y + y;
    if (X2 < 0 || Y2 < 0 || X2 >= dst.width || Y2 >= dst.height || src.data[s + 3] < 128) continue;
    dst.data.set([src.data[s], src.data[s + 1], src.data[s + 2], 255], (Y2 * dst.width + X2) * 4);
  }
}
export function text(dst, s, X, Y, col = [230, 230, 230, 255], k = 2) {
  let cx = X;
  for (const ch of String(s).toUpperCase()) {
    const g = FONT[ch] || FONT[' '];
    if (g) g.forEach((row, ry) => { for (let rx = 0; rx < row.length; rx++) if (row[rx] === '1' || row[rx] === '#') for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const x = cx + rx * k + a, y = Y + ry * k + b; if (x < dst.width && y < dst.height) dst.data.set(col, (y * dst.width + x) * 4); } });
    cx += ((g?.[0]?.length ?? 3) + 1) * k;
  }
}
const rgbaOf = (W, H, data) => ({ width: W, height: H, data });

// ---------- scenes ----------
function kitShotgun() { const def = gunModel('shotgun', { name: 'kit_shotgun' }); return { def, rig: buildRig(null, def) }; }
function hip(rig, def, W, H, place = {}) {
  const at = (M) => drawableOfNodes(rig.info, M, undefined, { hide: def.fp?.sweep_hide });
  return placeHip(at, [W, H], place, { muzzle: def.sockets.muzzle.at });
}

function step1() {
  const { def, rig } = kitShotgun();
  const W = 384, H = 216, h = hip(rig, def, W, H);
  const cam = cam3(W, H, h.fov);
  const t0 = performance.now();
  const G = rasterG(drawableOfNodes(rig.info, m34(h.R, h.P)), cam, { ss: 2 });
  const t1 = performance.now();
  const G1 = rasterG(drawableOfNodes(rig.info, m34(h.R, h.P)), cam, { ss: 1 });
  const t2 = performance.now();
  console.log(`hip depth ${h.depth.toFixed(1)} extent ${h.extent.toFixed(3)} slope ${h.slope} toe ${h.toe_in} pitch ${h.pitch}; raster ss2 ${(t1 - t0).toFixed(0)} ms, ss1 ${(t2 - t1).toFixed(0)} ms`);
  const out = img(W * 2 + 12, H + 20, [24, 26, 32, 255]);
  const nm = img(W, H), dm = img(W, H);
  let zmin = Infinity, zmax = 0;
  for (let p = 0; p < W * H; p++) if (G.mat[p] >= 0) { zmin = Math.min(zmin, G.depth[p]); zmax = Math.max(zmax, G.depth[p]); }
  for (let p = 0; p < W * H; p++) {
    if (G.mat[p] < 0) continue;
    nm.data.set([128 + 127 * G.nrm[p * 3], 128 + 127 * G.nrm[p * 3 + 1], 128 + 127 * G.nrm[p * 3 + 2], 255], p * 4);
    const v = 255 - Math.round((220 * (G.depth[p] - zmin)) / (zmax - zmin || 1));
    dm.data.set([v, v, v, 255], p * 4);
  }
  blit(out, nm, 0, 20); blit(out, dm, W + 12, 20);
  text(out, `normals  depth ${zmin.toFixed(0)}-${zmax.toFixed(0)} cm  ss2 ${(t1 - t0).toFixed(0)} ms  ss1 ${(t2 - t1).toFixed(0)} ms`, 4, 4);
  save('s1_gbuffer.png', out);
}

/** Test objects: finger-sized capsules (r 0.9) and a 40 cm pipe receding to ~80 cm. */
function testObjects() {
  const parts = [], skin = '#c48a66';
  for (let i = 0; i < 4; i++) {
    const y = i * 2.1 - 3, len = [6.5, 7.2, 6.8, 5.4][i];
    parts.push({ type: 'cylinder', r: 0.9, h: len, segments: 12, rotate: [0, 0, 90], at: [len / 2, y, -30], texture: skin });
    parts.push({ type: 'dome', r: 0.9, sphere: true, segments: 12, at: [-len / 2, y, -30], texture: skin });
  }
  parts.push({ type: 'cylinder', r: 1.35, h: 40, segments: 16, rotate: [-90, 0, 0], at: [-2, -9, -40], texture: '#8a9096' });
  return { name: 'objs', parts, scale: 100, grid: 1, origin: 'auto' };
}

function styleSheet(variants, name, W = 384, H = 216, k = 3, crop = null) {
  const { def, rig } = kitShotgun();
  const h = hip(rig, def, W, H);
  const cam = cam3(W, H, h.fov), texel = autoTexel(h.depth, cam.f);
  const objs = buildRig(null, testObjects());
  const cells = [];
  for (const v of variants) {
    if (v.registry) { Object.assign(STYLE3, v.registry); rebuildRamps(); }
    const G = rasterG(drawableOfNodes(rig.info, m34(h.R, h.P)), cam, { ss: v.ss ?? 2 });
    const S = stylize(G, { texel, wear: v.wear, off: v.off, light: v.light });
    const Go = rasterG(drawableOfNodes(objs.info, m34(hipRotation(0, 0, 0), [-12, 3, 0]), undefined, { cls: () => 3 }).map((d) => ({ ...d, cls: MATS[d.mat[0]]?.family === 'skin' ? 2 : 3 })), cam, { ss: v.ss ?? 2 });
    const So = stylize(Go, { texel, wear: v.wear, off: v.off });
    const m = styleMetrics(G, S, { texel });
    cells.push({ label: v.label, S, So, m });
    if (v.registry) { Object.assign(STYLE3, { sharedDarks: 2 }); rebuildRamps(); }
  }
  const cw = crop ? crop[2] * k : W * k, ch = crop ? crop[3] * k : H * k;
  const out = img(cw * Math.min(2, cells.length) + 12, (ch + 26) * Math.ceil(cells.length / 2) * 1, [43, 47, 56, 255]);
  cells.forEach((c, i) => {
    const X = (i % 2) * (cw + 12), Y = Math.floor(i / 2) * (ch + 26);
    const src = rgbaOf(W, H, c.S.rgba), so = rgbaOf(W, H, c.So.rgba);
    const cut = (im) => { if (!crop) return im; const o = img(crop[2], crop[3]); for (let y = 0; y < crop[3]; y++) for (let x = 0; x < crop[2]; x++) { const s = ((y + crop[1]) * W + x + crop[0]) * 4; o.data.set(im.data.slice(s, s + 4), (y * crop[2] + x) * 4); } return o; };
    blit(out, cut(so), X, Y + 26, k); blit(out, cut(src), X, Y + 26, k);
    text(out, `${c.label}  colours ${c.m.colors}`, X + 4, Y + 6);
  });
  save(name, out);
  return cells;
}

function step2() {
  const W = 384, H = 216;
  const wear7 = { level: 0.7, rust: 0.6, edge: 0.8, grime: 0.5, scratches: 0.5, seed: 7 };
  const main = styleSheet([{ label: 'wear 0' }, { label: 'wear 0.7', wear: wear7 }], 's2_style.png', W, H, 3, [40, 64, 344, 152]);
  styleSheet([{ label: 'wear 0', wear: undefined }, { label: 'wear 0.7', wear: wear7 }], 's2_style_1x.png', W, H, 1);
  styleSheet([
    { label: 'final', wear: wear7 },
    { label: 'no texel lod', wear: wear7, off: { lod: true } },
    { label: 'no cleanup', wear: wear7, off: { cleanup: true } },
    { label: 'no small-form cap', wear: wear7, off: { cap: true } },
    { label: 'no shared darks', wear: wear7, registry: { sharedDarks: 0 } },
    { label: 'ss 1', wear: wear7, ss: 1 },
  ], 's2_ablation.png', W, H, 2, [150, 70, 234, 146]);
  const metrics = Object.fromEntries(main.map((c) => [c.label, c.m]));
  fs.writeFileSync(path.join(OUT, 's2_metrics.json'), JSON.stringify(metrics, null, 1));
  console.log(JSON.stringify(metrics));
}

/** A scrap pump gun mock-up built from plain parts: shows the fp3 materials together (not the step 3 kit). */
function mockGun() {
  const h = (n) => MATS[mat3(n)].hex;
  const B = (c, sz, m, o = {}) => ({ type: 'box', w: sz[0], h: sz[1], d: sz[2], at: [c[0], c[1] - sz[1] / 2, c[2]], texture: h(m), ...o });
  const C = (x, y, z0, z1, r, m, o = {}) => ({ type: 'cylinder', r, h: z0 - z1, segments: r >= 1 ? 16 : 12, rotate: [-90, 0, 0], at: [x, y, z0], texture: h(m), ...o });
  const bu = 4.6, parts = [
    B([0, 1.6, -8], [3.8, 6.2, 24], 'paint_od', { bevel: 0.4 }),
    B([1.92, 2.2, -10], [0.04, 2.2, 6.5], 'steel_dark'), B([1.96, 3.35, -10], [0.12, 0.2, 6.9], 'paint_od'), B([1.96, 1.05, -10], [0.12, 0.2, 6.9], 'paint_od'),
    B([-1.96, 1.4, -5], [0.25, 3, 5], 'steel_bare', { bevel: 0.08 }),
    ...[[-1, 1], [-8, 0.6], [-15, 1]].flatMap(([z, y]) => [C(2.0, y, z + 0.28, z - 0.28, 0.28, 'steel_bare', { rotate: [0, 0, 90], at: [1.9, y, z], h: 0.4 }), C(-2.0, y, z + 0.28, z - 0.28, 0.28, 'steel_bare', { rotate: [0, 0, 90], at: [-2.3, y, z], h: 0.4 })]),
    C(0, bu, -20, -66, 1.35, 'pipe_galv'), C(0, bu, -65.4, -66.05, 0.98, 'bore_dark'),
    C(0, bu, -48, -55, 1.47, 'duct_tape'), C(0, bu, -61, -62.2, 1.5, 'steel_bare'),
    C(0, bu - 2.6, -20, -60, 1.2, 'steel_blued'),
    C(0, bu - 2.4, -26, -41, 2.3, 'wood_pale'), ...[0, 1, 2, 3, 4].map((i) => C(0, bu - 2.4, -28 - i * 2.6, -28.6 - i * 2.6, 2.36, 'wood_charred')),
    B([0, -4, 1.6], [3.3, 10.5, 3.6], 'wood_walnut', { rotate: [-22, 0, 0], pivot: [0, 10.5, 0], bevel: 0.45 }),
    B([0, -5.2, 1.9], [3.5, 3, 3.9], 'rag_cloth', { rotate: [-22, 0, 0], pivot: [0, 4, 0] }),
    B([0, -0.4, -2.3], [0.4, 1.8, 0.5], 'steel_bare'),
    { type: 'box', w: 0.4, h: 0.4, d: 7, at: [0, -2.3, -4.3], texture: h('steel_dark') },
    B([0, bu + 1.4, -64.5], [0.5, 0.5, 0.5], 'brass'),
  ];
  return { name: 'mock', parts, scale: 100, grid: 1, origin: 'auto', sockets: { muzzle: { at: [0, bu, -66] } } };
}
function stepMock() {
  const def = mockGun(), r = buildRig(null, def), W = 384, H = 216;
  const h = hip(r, def, W, H), cam = cam3(W, H, h.fov), texel = autoTexel(h.depth, cam.f);
  const G = rasterG(drawableOfNodes(r.info, m34(h.R, h.P)), cam);
  const wear = { level: 0.7, rust: 0.6, edge: 0.8, grime: 0.5, scratches: 0.5, seed: 7 };
  const S0 = stylize(G, { texel }), S7 = stylize(G, { texel, wear });
  const out = img(W * 2 + 12, H + 20, [43, 47, 56, 255]);
  blit(out, rgbaOf(W, H, S0.rgba), 0, 20); blit(out, rgbaOf(W, H, S7.rgba), W + 12, 20);
  text(out, 'mock scrap pump, wear 0', 4, 4); text(out, 'wear 0.7', W + 16, 4);
  save('s2_mock_1x.png', out);
  const crop = [140, 70, 244, 146], k = 3, o3 = img(crop[2] * k, crop[3] * k, [43, 47, 56, 255]);
  const c = img(crop[2], crop[3]);
  for (let y = 0; y < crop[3]; y++) for (let x = 0; x < crop[2]; x++) { const q = ((y + crop[1]) * W + x + crop[0]) * 4; c.data.set(S7.rgba.slice(q, q + 4), (y * crop[2] + x) * 4); }
  blit(o3, c, 0, 0, k);
  save('s2_mock_3x.png', o3);
  console.log('mock', JSON.stringify(styleMetrics(G, S7, { texel })), 'slope', h.slope);
}

function stepPlace() {
  const def = mockGun(), r = buildRig(null, def), W = 384, H = 216;
  const V = [{ toe_in: 4, depth: 34 }, { toe_in: 10, depth: 30 }, { toe_in: 14, depth: 28, pitch: 4 }, { toe_in: 18, depth: 26, pitch: 5, cant: 9 }];
  const out = img(W * 2 + 12, (H + 20) * 2, [43, 47, 56, 255]);
  V.forEach((v, i) => {
    const h = hip(r, def, W, H, v), cam = cam3(W, H, h.fov), texel = autoTexel(h.depth, cam.f);
    const S = stylize(rasterG(drawableOfNodes(r.info, m34(h.R, h.P)), cam), { texel, wear: { level: 0.7, rust: 0.6, edge: 0.8, grime: 0.5, scratches: 0.5, seed: 7 } });
    const X = (i % 2) * (W + 12), Y = Math.floor(i / 2) * (H + 20);
    blit(out, rgbaOf(W, H, S.rgba), X, Y + 20); text(out, JSON.stringify(v).replace(/[{}"]/g, '') + ' ext ' + h.extent.toFixed(2), X + 4, Y + 4);
  });
  save('s2_place.png', out);
}

// ---------- step 4: hands (hip still, debug, hands only, hand-sides sheet) ----------
async function step4() {
  const { Engine } = await import('../src/engine.js');
  const O = await import('../src/fp3ops.js');
  const Hd = await import('../src/fp3hand.js');
  const { visibleSides } = await import('../src/fp3check.js');
  const { modelDefs } = await import('../src/modelops.js');
  const e = new Engine({ home: path.join(OUT, '_home') });
  const spec = JSON.parse(fs.readFileSync(new URL('../test/fixtures/fp3_rattlepipe.json', import.meta.url), 'utf8'));
  e.run('fp_gun', { ...spec, preview: false });
  const rd = e.run('fp_hold', { name: spec.name, debug: true });
  fs.writeFileSync(path.join(OUT, 's4_hip_debug.png'), rd.image); console.log('wrote s4_hip_debug.png', JSON.stringify(rd.checks));
  const def = modelDefs(e).get(spec.name), { st, hands, look } = O.holdScene(e, def, def.fp.view3 || {});
  const W = st.Gc.W, H = st.Gc.H, BG = [43, 47, 56, 255];
  const hip = img(W * 3, H * 3, BG); blit(hip, rgbaOf(W, H, st.S.rgba), 0, 0, 3); save('s4_hip.png', hip);
  const Sh = stylize(st.Gh, { texel: st.texel });
  const ho = img(W * 2, H * 2, BG); blit(ho, rgbaOf(W, H, Sh.rgba), 0, 0, 2); text(ho, 'HANDS ONLY (HIP CAMERA, GUN HIDDEN)', 6, 6); save('s4_hands_only.png', ho);
  // hand-sides sheet: each hand in its solved hip pose, from the palm, back, thumb and pinky sides
  const C = 150, out = img(C * 4 + 30, (C + 26) * 2 + 18 + 2 * (H + 22), [30, 33, 40, 255]);
  const views = [['PALM VIEW', [0, 0, 1]], ['BACK VIEW', [0, 0, -1]], ['THUMB SIDE', [1, 0, 0]], ['PINKY SIDE', [-1, 0, 0]]];
  const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], nz = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };
  ['R', 'L'].forEach((side, row) => {
    const h = hands[side], mesh = Hd.handMesh(h.joints, look, side), m = side === 'L' ? -1 : 1;
    const Y0 = row * (C + 26);
    text(out, `${side === 'R' ? 'RIGHT' : 'LEFT'} HAND (${h.grasp.toUpperCase()} POSE)`, 6, Y0 + 4);
    views.forEach(([name, eye], i) => {
      const z = [eye[0] * m, eye[1], eye[2]], up = [0, 1, 0], x = nz(cr(up, z)), y = cr(z, x);
      const M = [x[0], x[1], x[2], -(x[1] * 1.5), y[0], y[1], y[2], -(y[1] * 1.5), z[0], z[1], z[2], -(z[1] * 1.5) - 40];
      const cam = cam3(C, C, 30), G = rasterG([{ ...Hd.xform(mesh, M), cls: 2 }], cam, { ss: 2 }), S = stylize(G, { texel: 0.15 });
      const v = visibleSides(G)[side] || { palm: 0, back: 0 };
      const X = 6 + i * (C + 6);
      blit(out, rgbaOf(C, C, S.rgba), X, Y0 + 16);
      text(out, name, X + 2, Y0 + 16 + C - 6, [230, 230, 230, 255], 1);
      text(out, `PALM ${Math.round(v.palm * 100)} BACK ${Math.round(v.back * 100)}`, X + 2, Y0 + 18, [160, 200, 160, 255], 1);
    });
  });
  const Y1 = 2 * (C + 26) + 4;
  const vs = visibleSides(st.Gc);
  text(out, `BOTH HANDS IN THE HIP HOLD (R ${Math.round(vs.R.back * 100)}% BACK, L ${Math.round(vs.L.palm * 100)}% PALM VISIBLE)`, 6, Y1);
  blit(out, rgbaOf(W, H, Sh.rgba), 6, Y1 + 14);
  blit(out, rgbaOf(W, H, st.S.rgba), 6 + W + 6 > out.width - W ? 6 : 6 + W + 6, Y1 + 14 + (6 + W + 6 > out.width - W ? H + 8 : 0));
  save('s4_hand_sides.png', out);
}
const step = process.argv[2] || '1';
({ 1: step1, 2: step2, mock: stepMock, place: stepPlace, 4: step4 })[step]();
