// W3 weapon 4: "Longbow" bolt-action sniper. Form language B: sculpted (same family as the Wren pistol).
// Big idea: one long falling line. The scope housing, receiver and forend read as one swept body that
// tapers forward; a dark recessed band (the gap between two light sculpted shells) runs the whole length
// like a speed line; a thumbhole stock closes the rear; a long fluted barrel and a hooded brake at the front.
// Run: node docs/plans/evidence/W3/w4-sniper.mjs [quick|sheet]
import path from 'node:path';
import { session, quick, isMain, SCRATCH } from './lib.mjs';

export const C = { shell: '#dedcd5', shell2: '#b9bcbf', core: '#2a2e35', mid: '#474e57', mid2: '#5a626c', steel: '#6d747c', accent: '#e8642a', glow: '#5ee4ff', lens: '#3a8fd0', pad: '#1d2025' };
const glow = (c, s = 5) => ({ emissive: { color: c, strength: s } });
const SC = { hard: false, normals: 'smooth', crease: 34 };
// body: top, crown, shoulder (feature line), waist (feature line), belly, keel
const bd = (top, w, bot, k = 0.008) => [[0, top], [w * 0.6, top - 0.0015], [w, top - k], [w * 0.96, (top + bot) / 2 - 0.004], [w * 0.7, bot + 0.002], [0, bot]];
export const BODY = [
  { z: 0.07, points: bd(0.03, 0.022, -0.026) },
  { z: 0.045, points: bd(0.036, 0.025, -0.032) },
  { z: -0.14, points: bd(0.034, 0.026, -0.05) },
  { z: -0.36, points: bd(0.026, 0.024, -0.044) },
  { z: -0.54, points: bd(0.018, 0.019, -0.03, 0.006) },
  { z: -0.575, points: bd(0.012, 0.014, -0.02, 0.005) },
];
const sc = (r) => [[0, r], [r * 0.72, r * 0.72], [r, 0], [r * 0.72, -r * 0.72], [0, -r]];
export const SCOPE = [
  { z: 0.03, points: sc(0.016) },
  { z: 0.0, points: sc(0.019) },
  { z: -0.06, points: sc(0.017) },
  { z: -0.17, points: sc(0.019) },
  { z: -0.23, points: sc(0.025) },
  { z: -0.25, points: sc(0.025) },
];
const BRAKE = [{ z: -0.84, points: bd(0.016, 0.017, -0.016, 0.005) }, { z: -0.79, points: bd(0.019, 0.019, -0.019, 0.006) }, { z: -0.775, points: bd(0.014, 0.015, -0.014, 0.004) }];

export function parts() {
  const P = [];
  // 1. body: dark sculpted core; upper light shell and lower mid shell leave a dark band (the speed line) between them
  P.push({ type: 'facet', id: 'body', stations: BODY, smooth: { along: 2, around: 2 }, sharp: [2, 3], ...SC, color: C.core,
    shells: [
      { z: [-0.575, 0.0], strip: [0, 2], color: C.shell, side: C.shell2, gap: 0.0009, t: 0.0032, inset: 0.0016, rake: [0, 0.03] },
      { z: [-0.52, -0.05], strip: [3, 5], color: C.mid2, side: C.core, gap: 0.0008, t: 0.0026, inset: 0.0016, rake: [-0.04, 0.02] },
    ] });
  // vents through the light shell near the front (shallow: the shell only), glow strip inside the band
  for (const z of [-0.46, -0.44, -0.42]) P.push({ type: 'box', w: 0.06, h: 0.004, d: 0.008, at: [0, 0.02, z], boolean: 'subtract', target: 'body' });
  P.push({ type: 'box', w: 0.0016, h: 0.0022, d: 0.22, at: [0.0247, -0.0105, -0.26], rotate: [2.2, 0, 0], color: C.glow, material: glow(C.glow, 3), mirror: 'x' });
  // 2. scope (named: a socketed optic): sculpted tube with a hooded objective, a dark mount, lens glow
  P.push({ type: 'facet', name: 'optic', stations: SCOPE, smooth: { along: 1, around: 1 }, ...SC, color: C.core, at: [0, 0.068, 0],
    shells: [{ z: [-0.25, -0.12], strip: [0, 4], color: C.shell, side: C.shell2, gap: 0.0008, t: 0.0026, inset: 0.0014, rake: [0, 0] }] });
  P.push({ type: 'cylinder', r: 0.021, h: 0.002, rotate: [-90, 0, 0], at: [0, 0.068, -0.2502], segments: 16, color: C.lens, material: glow(C.lens, 1.2), parent: 'optic' });
  P.push({ type: 'cylinder', r: 0.0125, h: 0.002, rotate: [90, 0, 0], at: [0, 0.068, 0.0302], segments: 16, color: C.lens, material: glow(C.lens, 0.8), parent: 'optic' });
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.016, chamfer: 0.003, color: C.mid, parent: 'optic', round: 0.004, points: [[-0.02, 0.054], [-0.05, 0.034], [-0.13, 0.034], [-0.16, 0.054]] });
  P.push({ type: 'box', w: 0.006, h: 0.012, d: 0.012, at: [0.0205, 0.062, -0.09], color: C.accent, parent: 'optic' }); // turret
  // 3. barrel: 8-sided (flutes read as facets), hooded brake
  P.push({ type: 'prism', segments: 8, r: 0.0105, h: 0.24, rotate: [-90, 0, 0], at: [0, 0, -0.56], color: C.steel });
  P.push({ type: 'facet', id: 'brake', stations: BRAKE, smooth: { along: 0, around: 1 }, ...SC, color: C.core });
  P.push({ type: 'box', w: 0.05, h: 0.008, d: 0.008, at: [0, -0.004, -0.812], boolean: 'subtract', target: 'brake' });
  // 4. thumbhole stock with the grip: one rounded slab, smooth, a light stepped cheek plate, a butt pad
  P.push({ type: 'plate', id: 'stock', plane: 'zy', grow: 'center', t: 0.04, chamfer: { w: 0.008, h: 0.007 }, ...SC, color: C.core, side: C.core,
    round: [0.01, 0.02, 0.006, 0.006, 0.02, 0.012, 0.008, 0.004, 0.012, 0.004],
    points: [[0.07, 0.03], [0.21, 0.042], [0.33, 0.04], [0.33, -0.112], [0.26, -0.118], [0.15, -0.07], [0.122, -0.15], [0.088, -0.152], [0.058, -0.04], [0.04, -0.03]],
    holes: [[[0.112, -0.012], [0.25, -0.004], [0.25, -0.07], [0.2, -0.084], [0.152, -0.052], [0.13, -0.036]]], round_holes: 0.012,
    layers: [{ inset: 0.005, rise: 0.0025, color: C.shell, side: C.shell2, chamfer: 0.002 }] });
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.046, chamfer: 0.004, color: C.pad, round: 0.004, points: [[0.33, 0.042], [0.346, 0.04], [0.346, -0.116], [0.33, -0.118]] });
  // 5. bolt (moving): handle on the right with a knob; magazine (moving); trigger
  P.push({ type: 'cylinder', name: 'bolt', r: 0.008, h: 0.11, rotate: [-90, 0, 0], at: [0, 0.012, 0.075], segments: 10, color: C.steel });
  P.push({ type: 'box', w: 0.034, h: 0.006, d: 0.008, at: [0.03, 0.009, 0.038], rotate: [0, 0, -20], color: C.steel, parent: 'bolt' });
  P.push({ type: 'dome', r: 0.008, h: 0.008, sphere: true, at: [0.05, 0.0, 0.038], color: C.accent, parent: 'bolt' });
  P.push({ type: 'plate', name: 'magazine', plane: 'zy', grow: 'center', t: 0.026, chamfer: 0.003, color: C.mid2, side: C.mid, round: 0.003, points: [[-0.03, -0.05], [-0.105, -0.05], [-0.108, -0.1], [-0.03, -0.1]] });
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.014, chamfer: 0.003, color: C.core, round: 0.008, points: [[0.04, -0.03], [-0.03, -0.03], [-0.03, -0.07], [0.0, -0.075], [0.054, -0.05]], holes: [[[0.03, -0.036], [-0.02, -0.036], [-0.02, -0.064], [0.0, -0.067], [0.038, -0.05]]], round_holes: 0.006 });
  P.push({ type: 'box', name: 'trigger', w: 0.005, h: 0.02, d: 0.006, at: [0, -0.062, 0.012], rotate: [14, 0, 0], color: C.accent });
  // 6. ammo / range readout on the left of the receiver
  P.push({ type: 'box', w: 0.0018, h: 0.01, d: 0.03, at: [-0.0256, 0.004, 0.0], color: C.glow, material: glow(C.glow) });
  return P;
}
export const DEF = () => ({ name: 'longbow', style: 'smooth', class: 'fp_weapon', normals: 'flat', unwrap: false, overwrite: true, parts: parts() });

if (isMain(import.meta.url)) {
  const s = session('longbow');
  const r = await s.call('art_model', { action: 'create', ...DEF() });
  console.log(r.slice(0, 300));
  await quick(s, 'longbow', path.join(SCRATCH, 'longbow-quick.png'));
  console.log(JSON.stringify(s.stats.log));
}
