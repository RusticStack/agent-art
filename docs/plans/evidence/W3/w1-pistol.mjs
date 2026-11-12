// W3 weapon 1: "Wren" sidearm. Form language B: sculpted. Smooth curved surfaces from a few smoothed
// stations, cut by sharp feature lines (the slide shoulder, the frame chine, the grip's front strap).
// Big idea: a long slide that sweeps down into a hooded nose, a light sculpted cover over the front half
// (raked rear edge, a window onto the dark barrel), a dark frame and a raked grip with a beavertail.
// Run: node docs/plans/evidence/W3/w1-pistol.mjs [quick|sheet]
import path from 'node:path';
import { session, quick, isMain, SCRATCH } from './lib.mjs';

export const C = { shell: '#dedcd5', shell2: '#b9bcbf', core: '#2a2e35', mid: '#474e57', steel: '#6d747c', accent: '#e8642a', glow: '#5ee4ff', grip: '#23272d' };
const glow = (c, s = 5) => ({ emissive: { color: c, strength: s } });
const SC = { hard: false, normals: 'smooth', crease: 34 }; // sculpted: smooth shading, the crease keeps the feature lines

// slide: +x half from the top centre: top, crown, shoulder (feature line), side, lower edge, bottom
const sl = (top, w, bot, k = 0.007) => [[0, top], [w * 0.62, top - 0.0012], [w, top - k], [w, bot + 0.004], [w - 0.002, bot], [0, bot]];
export const SLIDE = [
  { z: 0.03, points: sl(0.021, 0.0135, -0.006) },
  { z: 0.012, points: sl(0.027, 0.0145, -0.008) },
  { z: -0.09, points: sl(0.027, 0.0145, -0.008) },
  { z: -0.15, points: sl(0.022, 0.0142, -0.008, 0.008) },
  { z: -0.178, points: sl(0.009, 0.0118, -0.007, 0.006) },
];
// frame: dark, a chine (feature line) along its side, dust cover forward
const fr = (top, w, bot) => [[0, top], [w, top], [w + 0.001, top - 0.007], [w - 0.001, bot + 0.003], [w - 0.004, bot], [0, bot]];
export const FRAME = [
  { z: 0.034, points: fr(-0.006, 0.0125, -0.022) },
  { z: 0.0, points: fr(-0.008, 0.0135, -0.026) },
  { z: -0.11, points: fr(-0.008, 0.0135, -0.027) },
  { z: -0.15, points: fr(-0.008, 0.0132, -0.026) },
  { z: -0.184, points: fr(-0.009, 0.0112, -0.017) },
];
// grip: stations down its own axis (rotated 72 deg: local +z runs down and back, local +y = the back strap)
const gp = (b, w, f) => [[0, b], [w * 0.75, b - 0.003], [w, b - 0.012], [w, -f + 0.01], [w * 0.55, -f + 0.0015], [0, -f]];
export const GRIP = [
  { z: -0.004, points: gp(0.036, 0.0118, 0.02) },
  { z: 0.016, points: gp(0.021, 0.0138, 0.024) },
  { z: 0.055, points: gp(0.021, 0.0152, 0.027) },
  { z: 0.092, points: gp(0.019, 0.0146, 0.024) },
  { z: 0.104, points: gp(0.016, 0.013, 0.02) },
];
// a point on the grip axis: s along it (down and back), u across it (+ = toward the back strap)
const GO = [0.026, -0.02], GD = [0.309, -0.951], GN = [0.951, 0.309];
const ga = (s, u) => [GO[0] + GD[0] * s + GN[0] * u, GO[1] + GD[1] * s + GN[1] * u];

export function parts() {
  const P = [];
  // 1. slide (moving): dark sculpted core, light sculpted nose cover with a raked rear edge, rear serration plates
  P.push({ type: 'facet', id: 'slide_body', name: 'slide', stations: SLIDE, smooth: { along: 2, around: 2 }, sharp: [2, 4], ...SC, color: C.mid,
    shells: [
      { z: [-0.178, -0.07], strip: [0, 3], color: C.shell, side: C.shell2, gap: 0.0008, t: 0.0024, inset: 0.0012, rake: [0, 0.05] },
      { z: [-0.035, 0.03], strip: [1, 3], color: C.core, side: C.core, gap: 0.0004, t: 0.0014, inset: 0.0012, rake: [-0.008, 0] },
    ] });
  // window through the cover onto the barrel; ejection port on the right
  P.push({ type: 'box', w: 0.01, h: 0.008, d: 0.05, at: [0, 0.022, -0.12], boolean: 'subtract', target: 'slide_body' });
  P.push({ type: 'box', w: 0.012, h: 0.012, d: 0.034, at: [0.012, 0.009, -0.02], boolean: 'subtract', target: 'slide_body' });
  P.push({ type: 'cylinder', r: 0.0062, h: 0.17, rotate: [-90, 0, 0], at: [0, 0.009, 0.0], segments: 12, color: C.steel, parent: 'slide' });
  // serrations: thin dark grooves at the slide rear, both sides
  P.push({ type: 'box', w: 0.0016, h: 0.014, d: 0.0018, at: [0.0152, 0.004, 0.006], array: { count: 6, step: [0, 0, 0.0042] }, color: C.core, mirror: 'x', parent: 'slide' });
  // sights: tritium dots (glow) in a low rear sight and a front blade
  P.push({ type: 'box', w: 0.016, h: 0.005, d: 0.008, at: [0, 0.026, 0.022], color: C.core, parent: 'slide' });
  P.push({ type: 'box', w: 0.0022, h: 0.0022, d: 0.001, at: [0.0045, 0.028, 0.0262], color: C.glow, material: glow(C.glow, 4), mirror: 'x', parent: 'slide' });
  P.push({ type: 'box', w: 0.0032, h: 0.004, d: 0.006, at: [0, 0.024, -0.152], color: C.core, parent: 'slide' });
  P.push({ type: 'box', w: 0.0022, h: 0.0022, d: 0.001, at: [0, 0.026, -0.1488], color: C.accent, material: glow(C.accent, 3), parent: 'slide' });
  // 2. frame: dark sculpted, the rail teeth under the dust cover, an accent slide stop
  P.push({ type: 'facet', id: 'frame', stations: FRAME, smooth: { along: 1, around: 1 }, sharp: [1, 2], ...SC, color: C.core,
    shells: [{ z: [-0.184, -0.118], strip: [1, 3], color: C.shell, side: C.shell2, gap: 0.0006, t: 0.002, inset: 0.0012, rake: [0, -0.03] }] });
  P.push({ type: 'box', w: 0.018, h: 0.0035, d: 0.005, at: [0, -0.0285, -0.155], array: { count: 4, step: [0, 0, 0.011] }, color: C.core });
  P.push({ type: 'box', w: 0.003, h: 0.004, d: 0.016, at: [-0.0145, -0.012, -0.03], color: C.accent });
  // 3. trigger guard: a squared hook, one chamfered slab with the finger hole
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.016, chamfer: { w: 0.003, h: 0.003 }, color: C.core,
    points: [[0.022, -0.022], [-0.06, -0.022], [-0.064, -0.03], [-0.058, -0.052], [-0.052, -0.056], [-0.004, -0.056], [0.012, -0.044]],
    holes: [[[0.004, -0.028], [-0.048, -0.028], [-0.051, -0.033], [-0.047, -0.049], [-0.004, -0.049], [0.006, -0.04]]] });
  // 4. grip: sculpted, raked 18 deg, beavertail over the hand; light side panels (grip texture lives in their colour)
  P.push({ type: 'facet', id: 'grip', stations: GRIP, smooth: { along: 1, around: 2 }, sharp: [2, 3], ...SC, color: C.core, rotate: [72, 0, 0], at: [0, -0.02, 0.026],
    shells: [{ z: [0.02, 0.09], strip: [1, 3], color: C.grip, side: C.core, gap: 0.0006, t: 0.0018, inset: 0.0016, rake: [0.01, -0.006] }] });
  // 5. magazine (moving): its light base plate shows under the grip
  P.push({ type: 'plate', name: 'magazine', plane: 'zy', grow: 'center', t: 0.024, chamfer: 0.003, color: C.shell2, side: C.mid,
    points: [ga(0.01, -0.016), ga(0.01, 0.012), ga(0.104, 0.012), ga(0.112, 0.016), ga(0.112, -0.02), ga(0.104, -0.018)] });
  // 6. trigger (moving) and a status light strip on the frame flank
  P.push({ type: 'plate', name: 'trigger', plane: 'zy', grow: 'center', t: 0.006, chamfer: 0.0012, color: C.accent, points: [[-0.016, -0.024], [-0.024, -0.024], [-0.03, -0.034], [-0.026, -0.046], [-0.02, -0.044], [-0.019, -0.034]] });
  P.push({ type: 'box', w: 0.0016, h: 0.002, d: 0.03, at: [0.0141, -0.017, -0.11], color: C.glow, material: glow(C.glow, 4), mirror: 'x' });
  return P;
}
export const DEF = () => ({ name: 'wren', style: 'smooth', class: 'fp_weapon', normals: 'flat', unwrap: false, overwrite: true, parts: parts() });

if (isMain(import.meta.url)) {
  const s = session('wren');
  const r = await s.call('art_model', { action: 'create', ...DEF() });
  console.log(r.slice(0, 300));
  await quick(s, 'wren', path.join(SCRATCH, 'wren-quick.png'));
  console.log(JSON.stringify(s.stats.log));
}
