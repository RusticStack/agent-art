// W3 weapon 3: "Mako" SMG. Form language A: hard chamfered facets (same family as the Harrier rifle).
// Big idea: a tall, short receiver and a wedge hood over a closed handguard loop: the negative space under
// the hood is the silhouette. The magazine feeds through the grip; a skeletal stock folds to the right side.
// Run: node docs/plans/evidence/W3/w3-smg.mjs [quick|sheet]
import path from 'node:path';
import { session, quick, isMain, SCRATCH } from './lib.mjs';

export const C = { shell: '#d8dad6', shell2: '#b4bac0', core: '#2a2e35', mid: '#4a515b', mid2: '#5d6570', steel: '#6a717a', accent: '#e8642a', glow: '#5ee4ff', pad: '#1d2025' };
const glow = (c, s = 5) => ({ emissive: { color: c, strength: s } });
const sec = (top, w, bot, c = 0.013, b = 0.008) => [[0, top], [w - c, top], [w, top - c], [w, bot + b], [w - b * 0.7, bot], [0, bot]];
export const RECV = [
  { z: 0.118, points: sec(0.044, 0.026, -0.03) },
  { z: 0.1, points: sec(0.056, 0.03, -0.034) },
  { z: -0.11, points: sec(0.056, 0.03, -0.034) },
  { z: -0.13, points: sec(0.05, 0.028, -0.03) },
];
export const HOOD = [
  { z: -0.12, points: sec(0.044, 0.026, -0.03, 0.011) },
  { z: -0.22, points: sec(0.04, 0.025, -0.03, 0.011) },
  { z: -0.262, points: sec(0.02, 0.019, -0.018, 0.007, 0.006) },
];
const SH = { color: C.shell, side: C.shell2, gap: 0.0012, t: 0.0034, inset: 0.0018 };

export function parts() {
  const P = [];
  // 1. receiver: dark core, light raked side covers, a stepped second plate, dark top deck with a rail
  P.push({ type: 'facet', id: 'recv', stations: RECV, color: C.core });
  P.push({ type: 'shell', id: 'rshell', stations: RECV, ...SH, panels: [
    { z: [-0.13, 0.118], strip: [1, 3], rake: [-0.03, -0.035] },
    { z: [-0.06, 0.07], strip: [2, 3], gap: 0.005, t: 0.003, rake: [-0.02, -0.02], color: C.mid2, side: C.mid },
    { z: [-0.11, 0.1], strip: [0, 1], color: C.mid, side: C.core, t: 0.004 },
  ] });
  P.push({ type: 'box', w: 0.012, h: 0.016, d: 0.05, at: [0.035, 0.014, -0.03], boolean: 'subtract', target: 'rshell' });
  P.push({ type: 'box', w: 0.022, h: 0.0042, d: 0.0062, at: [0, 0.0605, -0.1], array: { count: 11, step: [0, 0, 0.0165] }, color: C.core });
  // 2. hood: dark core with one light wraparound shell, raked rear edge; three slots through the shell
  P.push({ type: 'facet', id: 'hood', stations: HOOD, color: C.core, shells: [{ ...SH, z: [-0.262, -0.12], strip: [0, 3], rake: [0, -0.035] }] });
  for (const z of [-0.19, -0.172, -0.154]) P.push({ type: 'box', w: 0.07, h: 0.005, d: 0.009, at: [0, 0.03, z], rotate: [0, 0, 0], boolean: 'subtract', target: 'hood' });
  // 3. lower body + handguard loop: one stepped slab; the loop's front post is the foregrip
  P.push({ type: 'plate', id: 'lower', plane: 'zy', grow: 'center', t: 0.05, chamfer: { w: 0.005, h: 0.005 }, color: C.mid, side: C.core,
    points: [[0.118, -0.024], [-0.25, -0.024], [-0.256, -0.03], [-0.244, -0.122], [-0.226, -0.13], [-0.19, -0.13], [-0.176, -0.118], [-0.13, -0.06], [-0.04, -0.06], [-0.03, -0.088], [0.034, -0.088], [0.05, -0.06], [0.1, -0.06], [0.122, -0.04]],
    holes: [
      [[-0.21, -0.04], [-0.232, -0.04], [-0.222, -0.112], [-0.196, -0.112], [-0.162, -0.06], [-0.168, -0.044]],
      [[-0.022, -0.05], [-0.018, -0.079], [0.026, -0.079], [0.036, -0.05]],
    ],
    layers: [{ inset: 0.0055, rise: 0.0024, color: C.mid2, chamfer: 0.002 }] });
  P.push({ type: 'box', w: 0.054, h: 0.004, d: 0.034, at: [0, -0.134, -0.208], color: C.accent }); // hand stop cap
  // 4. grip with the magazine inside; raked, dark, a stepped grip panel
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.036, chamfer: { w: 0.008, h: 0.008 }, color: C.core,
    points: [[0.044, -0.058], [0.102, -0.058], [0.13, -0.17], [0.118, -0.18], [0.07, -0.178], [0.05, -0.1]],
    layers: [{ inset: 0.007, rise: 0.0016, color: C.pad, chamfer: 0.002 }] });
  P.push({ type: 'plate', name: 'magazine', plane: 'zy', grow: 'center', t: 0.03, chamfer: 0.003, color: C.shell2, side: C.mid,
    points: [[0.058, -0.07], [0.09, -0.07], [0.122, -0.19], [0.12, -0.198], [0.07, -0.198], [0.066, -0.19]],
    layers: [{ inset: 0.004, rise: 0.001, color: C.accent }] });
  // 5. side-folding stock (named, hinge pivot at the receiver rear): skeletal plate, butt pad
  P.push({ type: 'plate', name: 'stock', pivot: [0.03, 0, 0.122], plane: 'zy', grow: 'center', t: 0.018, chamfer: 0.003, color: C.core, side: C.core,
    points: [[0.122, 0.034], [0.3, 0.03], [0.31, 0.02], [0.31, -0.09], [0.29, -0.096], [0.15, -0.03], [0.122, -0.026]],
    holes: [[[0.145, 0.018], [0.28, 0.016], [0.28, -0.07], [0.272, -0.074], [0.16, -0.018]]],
    layers: [{ inset: 0.004, rise: 0.0025, color: C.shell, side: C.shell2, chamfer: 0.0015 }] });
  P.push({ type: 'plate', plane: 'zy', grow: 'center', t: 0.03, chamfer: 0.004, color: C.pad, parent: 'stock', points: [[0.31, 0.034], [0.324, 0.032], [0.324, -0.098], [0.31, -0.1]] });
  // 6. barrel stub and a squared compensator
  P.push({ type: 'cylinder', r: 0.0075, h: 0.03, rotate: [-90, 0, 0], at: [0, 0, -0.262], segments: 10, color: C.steel });
  P.push({ type: 'box', id: 'comp', w: 0.026, h: 0.024, d: 0.034, at: [0, -0.012, -0.302], color: C.core });
  for (const dz of [-0.01, 0.002]) P.push({ type: 'box', w: 0.04, h: 0.012, d: 0.005, at: [0, 0.006, -0.302 + dz], boolean: 'subtract', target: 'comp' });
  // 7. moving parts and controls: charging handle (accent), trigger, bolt; ammo glow; side light strips
  P.push({ type: 'box', name: 'charging_handle', w: 0.016, h: 0.01, d: 0.02, at: [0, 0.06, 0.08], color: C.accent });
  P.push({ type: 'box', name: 'trigger', w: 0.006, h: 0.022, d: 0.008, at: [0, -0.074, 0.004], rotate: [14, 0, 0], color: C.steel });
  P.push({ type: 'box', name: 'bolt', w: 0.02, h: 0.014, d: 0.046, at: [0.02, 0.015, -0.03], color: C.steel });
  P.push({ type: 'box', w: 0.002, h: 0.012, d: 0.024, at: [-0.0355, 0.03, 0.06], color: C.glow, material: glow(C.glow) });
  P.push({ type: 'box', w: 0.002, h: 0.003, d: 0.06, at: [0.0275, -0.012, -0.2], color: C.glow, material: glow(C.glow, 3), mirror: 'x' });
  return P;
}
export const DEF = () => ({ name: 'mako', style: 'smooth', class: 'fp_weapon', normals: 'flat', unwrap: false, overwrite: true, parts: parts() });

if (isMain(import.meta.url)) {
  const s = session('mako');
  const r = await s.call('art_model', { action: 'create', ...DEF() });
  console.log(r.slice(0, 300));
  await quick(s, 'mako', path.join(SCRATCH, 'mako-quick.png'));
  console.log(JSON.stringify(s.stats.log));
}
