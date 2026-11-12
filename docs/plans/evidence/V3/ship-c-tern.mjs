// V3 ship C, "Tern": a forward-prong utility hauler. Big idea: a U-shaped fork seen from above: two long
// armoured prongs reach forward from a short bridge, the cockpit sits high in the crotch of the fork, a
// cargo pod hangs clamped between the prongs under an exposed truss, round engines are sunk in the prong
// tails and a raked dorsal blade stands on the bridge.
// Run: node docs/plans/evidence/V3/ship-c-tern.mjs [quick|sheet]
import fs from 'node:fs';
import path from 'node:path';
import { engine, quick, shipSheet, beautyShot, exportShip, finish, OUT, SCRATCH } from './lib.mjs';

const C = { plate: '#dccca6', plate2: '#b8ab8c', dark: '#2b2f35', mid: '#474d55', accent: '#14a39e', glow: '#ffb060', glass: '#5c8fa8', red: '#ff3030', green: '#30ff70', white: '#f4f4f0', cargo: '#e8e6e0' };
const glow = (color, strength = 5) => ({ emissive: { color, strength } });
const PX = 2.35; // prong centre line
// prong stations (local: centre line at x = 0; the part sits at x = +-PX)
const PRONG = [
  { z: -6.2, points: [[0, 2.75], [0.85, 2.65], [1.15, 1.95], [0.85, 1.05], [0, 0.98]] },
  { z: -1.0, points: [[0, 3.1], [0.95, 3.0], [1.25, 2.0], [0.95, 0.92], [0, 0.85]] },
  { z: 4.2, points: [[0, 2.7], [0.8, 2.6], [1.02, 1.85], [0.72, 1.12], [0, 1.06]] },
  { z: 7.8, points: [[0, 2.05], [0.3, 2.0], [0.42, 1.65], [0.28, 1.36], [0, 1.32]] },
];
// bridge between the prongs (x = 0 centre), with the raised cockpit nose
const BRIDGE = [
  { z: -6.0, points: [[0, 3.2], [1.4, 3.1], [2.0, 2.6], [2.0, 1.4], [0, 1.3]] },
  { z: -1.8, points: [[0, 3.75], [1.3, 3.65], [2.0, 2.9], [2.0, 1.35], [0, 1.25]] },
  { z: 1.4, points: [[0, 3.75], [1.05, 3.65], [1.35, 3.1], [1.25, 2.2], [0, 2.05]] },
  { z: 3.4, points: [[0, 3.05], [0.55, 3.0], [0.8, 2.75], [0.7, 2.4], [0, 2.3]] },
];
const CANOPY = [
  { z: 0.9, points: [[0, 4.25], [0.8, 4.12], [1.18, 3.55], [1.28, 3.0]] },
  { z: 2.2, points: [[0, 3.95], [0.72, 3.85], [1.0, 3.4], [1.05, 2.8]] },
  { z: 3.25, points: [[0, 3.12], [0.5, 3.08], [0.75, 2.88], [0.75, 2.55]] },
];

function parts() {
  const P = [];
  // 1. prongs: dark structure with light plates on the upper facets, mid plates on the lower flank
  for (const sx of [1, -1]) {
    P.push({ type: 'facet', id: sx > 0 ? 'prong_r' : 'prong_l', at: [PX * sx, 0, 0], stations: PRONG, color: C.dark,
      plates: [{ span: [0, 3], strip: [0, 1], inset: 0.07, t: 0.06, color: C.plate }, { span: [0, 3], strip: [1, 2], inset: 0.08, t: 0.05, color: C.plate }, { span: [0, 2], strip: [2, 3], inset: 0.09, t: 0.05, color: C.plate2 }] });
  }
  // 2. bridge + cockpit nose: same treatment, accent band plates on the cockpit shoulders
  P.push({ type: 'facet', id: 'bridge', stations: BRIDGE, color: C.dark,
    plates: [{ span: [0, 2], strip: [0, 2], inset: 0.08, t: 0.06, color: C.plate }, { span: [1, 3], strip: [2, 3], inset: 0.07, t: 0.05, color: C.accent }, { span: [0, 2], strip: [3, 4], inset: 0.1, t: 0.05, color: C.mid }] });
  // 3. engines: round nozzles sunk in each prong tail (cut), glowing cores, petals; accent ring plates
  for (const sx of [1, -1]) {
    P.push({ type: 'cylinder', r: 0.7, h: 1.4, rotate: [90, 0, 0], at: [PX * sx, 1.95, -6.9], segments: 12, boolean: 'subtract', target: sx > 0 ? 'prong_r' : 'prong_l' });
    P.push({ type: 'cylinder', r: 0.66, h: 0.06, rotate: [90, 0, 0], at: [PX * sx, 1.95, -5.55], segments: 12, color: C.glow, material: glow(C.glow, 8) });
    P.push({ type: 'cone', r: 0.32, h: 0.6, rotate: [-90, 0, 0], at: [PX * sx, 1.95, -5.55], segments: 8, color: C.dark });
    const ring = (r, z) => Array.from({ length: 12 }, (_, i) => [PX * sx + r * Math.cos((i * Math.PI) / 6), 1.95 + r * Math.sin((i * Math.PI) / 6), z]);
    P.push({ type: 'plate', points: ring(0.92, -6.22), holes: [ring(0.7, -6.22)], t: 0.12, chamfer: 0.04, toward: [0, 0, -1], color: C.accent, bottom: false });
  }
  // 4. cargo pod clamped between the prongs under an exposed truss bridge
  P.push({ type: 'truss', from: [-PX + 0.9, 3.1, 3.4], to: [PX - 0.9, 3.1, 3.4], w: 0.5, h: 0.45, section: 'box', style: 'warren', bay: 0.6, chord: 0.07, brace: 0.05, color: C.mid });
  P.push({ type: 'truss', from: [-PX + 0.9, 2.85, 6.4], to: [PX - 0.9, 2.85, 6.4], w: 0.45, h: 0.4, section: 'box', style: 'warren', bay: 0.6, chord: 0.07, brace: 0.05, color: C.mid });
  P.push({ type: 'box', name: 'cargo', w: 2.3, h: 1.45, d: 4.0, at: [0, 1.25, 5.0], color: C.cargo, bevel: 0.04 });
  P.push({ type: 'box', parent: 'cargo', w: 2.34, h: 0.12, d: 4.04, at: [0, 2.2, 5.0], color: C.accent });
  for (const z of [3.4, 6.4]) {
    P.push({ type: 'box', w: 2.5, h: 0.2, d: 0.3, at: [0, 2.7, z], color: C.dark });
    for (const sx of [1, -1]) P.push({ type: 'beam', from: [1.05 * sx, 2.7, z], to: [1.1 * sx, 1.9, z], s: 0.14, color: C.dark });
  }
  P.push({ type: 'decal', text: 'CARGO 4', px: 0.06, color: C.dark, at: [1.16, 1.75, 5.0], rotate: [0, 90, 0] });
  // 5. dorsal blade: a raked faceted fin on the bridge, accent cap, white strobe; small canted tail fins on the prongs
  P.push({ type: 'plate', points: [[0, 3.6, -1.6], [0, 3.15, -5.9], [0, 6.0, -7.4], [0, 6.3, -5.6]], t: 0.3, grow: 'center', chamfer: 0.1, color: C.plate, side: C.dark, toward: [1, 0, 0] });
  P.push({ type: 'plate', points: [[0, 5.75, -7.1], [0, 6.05, -5.4], [0, 6.3, -5.6], [0, 6.0, -7.4]], t: 0.34, grow: 'center', color: C.accent, toward: [1, 0, 0] });
  P.push({ type: 'box', w: 0.14, h: 0.14, d: 0.2, at: [0, 6.3, -6.6], color: C.white, material: glow(C.white, 6) });
  for (const sx of [1, -1]) {
    P.push({ type: 'plate', points: [[(PX + 0.9) * sx, 2.4, -3.6], [(PX + 0.95) * sx, 2.3, -6.1], [(PX + 2.2) * sx, 3.3, -6.9], [(PX + 2.1) * sx, 3.45, -5.3]], t: 0.16, grow: 'center', chamfer: 0.05, color: C.plate, side: C.dark, toward: [0, 1, 0] });
    P.push({ type: 'box', w: 0.14, h: 0.14, d: 0.3, at: [(PX + 2.15) * sx, 3.38, -6.1], color: sx > 0 ? C.green : C.red, material: glow(sx > 0 ? C.green : C.red, 6) });
  }
  // 6. cockpit: open the nose, tub, two seats, console, glazing + frame from the same stations
  P.push({ type: 'box', w: 2.2, h: 1.2, d: 2.6, at: [0, 2.85, 2.0], boolean: 'subtract', target: 'bridge' });
  P.push({ type: 'box', w: 2.2, h: 0.08, d: 2.6, at: [0, 2.8, 2.0], color: C.mid });
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 0.55, h: 0.16, d: 0.55, at: [0.5 * sx, 2.88, 1.5], color: '#3b3f46' });
    P.push({ type: 'box', w: 0.55, h: 0.8, d: 0.14, at: [0.5 * sx, 2.92, 1.15], rotate: [-10, 0, 0], color: '#3b3f46' });
    P.push({ type: 'dome', r: 0.16, h: 0.19, at: [0.5 * sx, 3.4, 1.45], color: '#d8d4cc' });
  }
  P.push({ type: 'box', w: 1.5, h: 0.28, d: 0.35, at: [0, 3.0, 2.75], rotate: [25, 0, 0], color: '#22262c' });
  P.push({ type: 'box', w: 1.2, h: 0.15, d: 0.02, at: [0, 3.12, 2.62], rotate: [25, 0, 0], color: C.glow, material: glow('#7fd0ff', 3) });
  P.push({ type: 'facet', name: 'canopy', pivot: [0, 4.2, 0.9], stations: CANOPY, glass: true, opacity: 0.45, color: C.glass, caps: false });
  P.push({ type: 'facet', parent: 'canopy', stations: CANOPY, frame: { w: 0.08, lines: [0, 1, 3] }, color: C.dark });
  // 7. sensor turret under the right prong tip, floodlights in the prong noses, prong-tip guards in accent
  P.push({ type: 'dome', r: 0.45, h: 0.45, rotate: [180, 0, 0], at: [PX, 1.36, 6.6], segments: 10, color: C.mid });
  P.push({ type: 'cylinder', r: 0.2, h: 0.12, rotate: [90, 0, 0], at: [PX, 1.08, 6.98], segments: 10, color: '#7fd0ff', material: glow('#7fd0ff', 4) });
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 0.5, h: 0.12, d: 0.05, at: [PX * sx, 1.72, 7.78], color: C.white, material: glow(C.white, 5) });
    P.push({ type: 'plate', points: [[(PX - 0.3) * sx, 2.04, 7.4], [(PX + 0.3) * sx, 2.04, 7.4], [(PX + 0.4) * sx, 1.98, 6.4], [(PX - 0.4) * sx, 1.98, 6.4]], t: 0.06, color: C.accent, bottom: false });
  }
  // 8. landing gear: four pad legs under the prongs
  for (const sx of [1, -1]) for (const z of [-4.2, 3.4]) P.push({ type: 'ship_gear', name: `gear_${sx > 0 ? 'r' : 'l'}${z > 0 ? 'f' : 'a'}`, at: [PX * sx, 0.95, z], foot: 'pad' });
  // 9. side hatch on the bridge, strips of light along the prong shoulders, hull number
  for (const sx of [1, -1]) P.push({ type: 'box', w: 0.05, h: 0.05, d: 8.0, at: [(PX + 1.18) * sx, 2.02, -1.6], color: C.glow, material: glow(C.glow, 4) });
  P.push({ type: 'decal', text: 'TN-3', px: 0.07, color: C.dark, at: [PX + 1.27, 2.45, 1.5], rotate: [0, 90, 0] });
  return P;
}

export const DEF = finish({ name: 'tern', style: 'smooth', class: 'vehicle_small', normals: 'flat', unwrap: false, overwrite: true, parts: parts() },
  { canopy: [-45, 0, 0], gear: ['gear_rf', 'gear_ra', 'gear_lf', 'gear_la'], sockets: { pilot_seat_l: [-0.5, 3.0, 1.5], pilot_seat_r: [0.5, 3.0, 1.5], cargo_clamp: [0, 2.6, 5.0], engine_l: [-2.35, 1.95, -6.3], engine_r: [2.35, 1.95, -6.3], sensor: [2.35, 0.95, 6.6] },
    poses: { cargo_drop: { cargo: { at: [0, -1.2, 0] } } } });

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const mode = process.argv[2] || 'quick';
  const e = engine('tern');
  const c = await e.run('model_create', DEF);
  console.log(JSON.stringify({ triangles: c.triangles, size_m: c.size_m, warnings: c.warnings }));
  fs.writeFileSync(path.join(OUT, 'tern.json'), JSON.stringify(DEF) + '\n');
  if (mode === 'quick') await quick(e, 'tern', path.join(SCRATCH, 'tern-quick.png'));
  else {
    const beauty = await beautyShot(e, 'tern', { cam: { pos: [-20, 6, 19], look: [0, 2.0, 0], fov: 40 } });
    await shipSheet(e, 'tern', 'tern-sheet.png', { beauty });
    console.log(JSON.stringify(await exportShip(e, 'tern')));
  }
  process.exit(0);
}
