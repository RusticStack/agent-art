// W3 weapon 2: "Harrier" assault rifle. Form language A: hard chamfered facets.
// Big idea: big-small-medium rhythm. A tall flat-topped receiver, a slim dark waist (the mechanism, barrel
// and gas tube in view under an open top bridge), then a light wedge-nosed muzzle block. One continuous lower
// body (stock root, grip root, guard, flared magwell) under the receiver. Light shell plates over a dark core
// with raked panel breaks; the core shows in seams, slots and the bridge window.
// Run: node docs/plans/evidence/W3/w2-rifle.mjs [quick|sheet]
import path from 'node:path';
import { session, quick, isMain, SCRATCH } from './lib.mjs';

export const C = { shell: '#d8dad6', shell2: '#b4bac0', core: '#2a2e35', mid: '#4a515b', mid2: '#5d6570', steel: '#6a717a', accent: '#e8642a', glow: '#5ee4ff', pad: '#1d2025' };
const glow = (c, s = 5) => ({ emissive: { color: c, strength: s } });

// body outline: +x half from the top centre round to the bottom centre (6 points: top, top edge, shoulder, side, chine, bottom)
const sec = (top, w, bot, c = 0.012, b = 0.008) => [[0, top], [w - c, top], [w, top - c], [w, bot + b], [w - b * 0.7, bot], [0, bot]];
export const RECV = [
  { z: 0.104, points: sec(0.048, 0.027, -0.026) },
  { z: 0.082, points: sec(0.064, 0.029, -0.028) },
  { z: -0.150, points: sec(0.064, 0.029, -0.028) },
  { z: -0.176, points: sec(0.050, 0.027, -0.026) },
];
export const WAIST = [
  { z: -0.17, points: sec(0.024, 0.021, -0.036, 0.007, 0.007) },
  { z: -0.40, points: sec(0.024, 0.021, -0.034, 0.007, 0.007) },
];
export const NOSE = [
  { z: -0.372, points: sec(0.044, 0.025, -0.044) },
  { z: -0.478, points: sec(0.044, 0.025, -0.050) },
  { z: -0.515, points: sec(0.018, 0.018, -0.020, 0.006, 0.006) },
];
const SH = { color: C.shell, side: C.shell2, gap: 0.0012, t: 0.0032, inset: 0.0018 };

export function parts() {
  const P = [];
  // 1. receiver: dark core; light raked side covers with a stepped plate on top; dark top deck with rail teeth
  P.push({ type: 'facet', id: 'recv', stations: RECV, color: C.core });
  P.push({ type: 'shell', id: 'rshell', stations: RECV, ...SH, panels: [
    { z: [-0.176, 0.104], strip: [1, 3], rake: [0.034, -0.022] },
    { z: [-0.105, 0.045], strip: [2, 3], gap: 0.0047, t: 0.003, rake: [0.02, -0.014] },
    { z: [-0.15, 0.075], strip: [0, 1], color: C.mid, side: C.core, t: 0.004 },
  ] });
  P.push({ type: 'box', w: 0.012, h: 0.016, d: 0.058, at: [0.033, 0.012, -0.04], boolean: 'subtract', target: 'rshell' });
  P.push({ type: 'box', w: 0.022, h: 0.0042, d: 0.0062, at: [0, 0.0685, -0.135], array: { count: 12, step: [0, 0, 0.0165] }, color: C.core });
  // 2. waist: the dark mechanism (mid lower skirts), barrel and gas tube in view, glowing coil rings on the tube
  P.push({ type: 'facet', id: 'waist', stations: WAIST, color: C.core, shells: [{ strip: [3, 5], color: C.mid, side: C.core, gap: 0.001, t: 0.0028, inset: 0.0016, z: [-0.40, -0.17] }] });
  P.push({ type: 'cylinder', r: 0.0085, h: 0.25, rotate: [-90, 0, 0], at: [0, 0.0, -0.17], segments: 10, color: C.steel });
  P.push({ type: 'cylinder', r: 0.0055, h: 0.22, rotate: [-90, 0, 0], at: [0, 0.031, -0.165], segments: 8, color: C.steel });
  P.push({ type: 'cylinder', r: 0.0075, h: 0.004, rotate: [-90, 0, 0], at: [0, 0.031, -0.24], segments: 8, array: { count: 5, step: [0, 0, -0.022] }, color: C.glow, material: glow(C.glow, 3) });
  // 3. top bridge: a light raked beam from the receiver to the nose block, open underneath, with slots
  P.push({ type: 'plate', id: 'bridge', plane: 'zy', grow: 'center', t: 0.026, chamfer: { w: 0.004, h: 0.004 }, color: C.shell, side: C.shell2,
    points: [[-0.15, 0.064], [-0.42, 0.046], [-0.42, 0.036], [-0.15, 0.046]],
    holes: [[[-0.215, 0.054], [-0.29, 0.049], [-0.29, 0.043], [-0.215, 0.048]], [[-0.30, 0.0485], [-0.375, 0.0435], [-0.375, 0.0375], [-0.30, 0.0425]]] });
  // 4. nose block: dark core, wraparound light shell with a raked rear edge, mid lower panel, glowing slit
  P.push({ type: 'facet', id: 'nose', stations: NOSE, color: C.core, shells: [
    { ...SH, z: [-0.515, -0.372], strip: [0, 3], rake: [0, 0.03] },
    { ...SH, z: [-0.49, -0.372], strip: [3, 5], color: C.mid, side: C.core, rake: [0, 0.015] },
  ] });
  P.push({ type: 'box', w: 0.002, h: 0.0035, d: 0.05, at: [0.0275, -0.004, -0.44], color: C.glow, material: glow(C.glow, 4), mirror: 'x' });
  // 5. lower body: stock root, grip root, guard (hole) and flared magwell in one stepped slab
  P.push({ type: 'plate', id: 'lower', plane: 'zy', grow: 'center', t: 0.052, chamfer: { w: 0.005, h: 0.005 }, color: C.mid, side: C.core,
    points: [[0.12, -0.022], [-0.172, -0.022], [-0.172, -0.042], [-0.156, -0.058], [-0.15, -0.118], [-0.064, -0.118], [-0.058, -0.066], [-0.046, -0.094], [0.028, -0.094], [0.05, -0.064], [0.108, -0.064], [0.126, -0.04]],
    holes: [[[-0.04, -0.052], [-0.034, -0.084], [0.02, -0.084], [0.034, -0.052]]],
    layers: [{ inset: 0.0055, rise: 0.0024, color: C.mid2, chamfer: 0.002 }] });
  // 6. grip: raked, dark, a stepped grip panel, a finger ridge at the front
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.034, chamfer: { w: 0.008, h: 0.008 }, color: C.core,
    points: [[0.05, -0.06], [0.106, -0.06], [0.132, -0.18], [0.12, -0.192], [0.082, -0.19], [0.074, -0.15], [0.064, -0.126], [0.066, -0.104], [0.054, -0.09]],
    layers: [{ inset: 0.007, rise: 0.0016, color: C.pad, chamfer: 0.002 }] });
  // 7. magazine: forward-curved box with a stepped label plate; drops out on reload
  P.push({ type: 'plate', name: 'magazine', plane: 'zy', grow: 'center', t: 0.032, chamfer: 0.004, color: C.shell2, side: C.mid,
    points: [[-0.068, -0.114], [-0.146, -0.114], [-0.176, -0.244], [-0.11, -0.258], [-0.09, -0.18]],
    layers: [{ inset: 0.009, rise: 0.0012, color: C.mid2 }] });
  // 8. stock: solid wedge, skeletal window, light stepped plate over the dark core, butt pad
  P.push({ type: 'plate', id: 'stock', plane: 'zy', grow: 'center', t: 0.04, chamfer: { w: 0.005, h: 0.005 }, color: C.core, side: C.core,
    points: [[0.1, 0.05], [0.296, 0.044], [0.31, 0.032], [0.31, -0.114], [0.27, -0.12], [0.126, -0.046], [0.1, -0.03]],
    holes: [[[0.15, 0.028], [0.268, 0.026], [0.268, -0.082], [0.25, -0.09], [0.162, -0.034]]],
    layers: [{ inset: 0.0045, rise: 0.003, color: C.shell, side: C.shell2, chamfer: 0.002 }] });
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.044, chamfer: 0.004, color: C.pad, points: [[0.31, 0.044], [0.326, 0.042], [0.326, -0.116], [0.31, -0.118]] });
  // 9. barrel stub and faceted muzzle brake
  P.push({ type: 'prism', id: 'brake', r: 0.0158, h: 0.05, rotate: [-90, 0, 0], at: [0, 0, -0.515], color: C.core });
  for (const dz of [0.012, 0.028]) P.push({ type: 'box', w: 0.04, h: 0.007, d: 0.006, at: [0, -0.0035, -0.565 + dz], boolean: 'subtract', target: 'brake' });
  // 10. controls and moving parts; accent on the charging handle and selector, ammo counter glow
  P.push({ type: 'box', name: 'charging_handle', w: 0.02, h: 0.009, d: 0.018, at: [0.035, 0.03, 0.05], color: C.accent });
  P.push({ type: 'box', name: 'trigger', w: 0.006, h: 0.024, d: 0.008, at: [0, -0.078, -0.01], rotate: [14, 0, 0], color: C.steel });
  P.push({ type: 'box', name: 'bolt', w: 0.02, h: 0.014, d: 0.054, at: [0.018, 0.013, -0.04], color: C.steel });
  P.push({ type: 'box', w: 0.004, h: 0.008, d: 0.014, at: [0.029, -0.042, 0.03], color: C.accent, mirror: 'x' });
  P.push({ type: 'box', w: 0.002, h: 0.012, d: 0.026, at: [-0.0345, 0.032, 0.045], color: C.glow, material: glow(C.glow) });
  return P;
}
export const DEF = () => ({ name: 'harrier', style: 'smooth', class: 'fp_weapon', normals: 'flat', unwrap: false, overwrite: true, parts: parts() });

if (isMain(import.meta.url)) {
  const s = session('harrier');
  const r = await s.call('art_model', { action: 'create', ...DEF() });
  console.log(r.slice(0, 200));
  await quick(s, 'harrier', path.join(SCRATCH, 'harrier-quick.png'));
  console.log(JSON.stringify(s.stats.log));
}
