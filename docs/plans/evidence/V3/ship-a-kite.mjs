// V3 ship A, "Kite": a low stealth flying wing. Big idea: a cranked kite planform with a sawtooth trailing
// edge, one faceted spine, wingtip fins drooped down and out, two rectangular cutouts through the wing with
// exposed truss. Layers: dark structure (wing core, spine body) under light armour plates with gaps.
// Run: node docs/plans/evidence/V3/ship-a-kite.mjs [quick|sheet]
import fs from 'node:fs';
import path from 'node:path';
import { engine, quick, shipSheet, beautyShot, exportShip, finish, textureKit, insideViews, OUT, SCRATCH } from './lib.mjs';

// plate / structure roles are textures painted with art_draw (seams, sub-panels, fasteners); hex kept for decals
export const prepare = (e) => textureKit(e, { plate: '#c3c7cc', dark: '#2a2e35', mid: '#454b54', accent: '#e2582a', glow: '#58e1ff', prefix: 'kt' });
const HEX_DARK = '#2a2e35';
const C = { plate: 'kt_plate', plate2: 'kt_plate2', dark: 'kt_dark', mid: 'kt_mid', screen: 'kt_screen', deck: 'kt_deck', accent: '#e2582a', glow: '#58e1ff', glass: '#1d3a4a', red: '#ff3030', green: '#30ff70', white: '#f4f4f0' };
const glow = (color, strength = 5) => ({ emissive: { color, strength } });
const Y0 = 1.62; // wing mid-plane
// wing half outline [x, z] (+z = nose), mirrored for the full core plate
const HALF = [[1.1, 4.6], [5.2, 0.6], [8.6, -2.6], [8.55, -3.5], [8.2, -4.0], [5.6, -2.6], [4.4, -4.3], [2.4, -3.0], [1.1, -5.3]];
const T_ROOT = 0.68, T_TIP = 0.14;
const tAt = (x) => T_ROOT - ((T_ROOT - T_TIP) * Math.min(Math.abs(x), 8.6)) / 8.6;
const top = (x, lift = 0) => Y0 + tAt(x) / 2 + lift;
const bot = (x, lift = 0) => Y0 - tAt(x) / 2 - lift;
const full = (h) => [...h, ...h.slice().reverse().map(([x, z]) => [-x, z])];
const on = (pts, lift = 0) => pts.map(([x, z]) => [x, top(x, lift), z]);
const under = (pts, lift = 0) => pts.map(([x, z]) => [x, bot(x, lift), z]);
const HOLE = [[3.15, -0.25], [4.45, -1.4], [4.45, -2.35], [3.15, -2.35]];
const mirrorHole = (h) => h.map(([x, z]) => [-x, z]).reverse();

// spine body stations: top centre, top shoulder, chine, lower shoulder, keel
const BODY = [
  { z: -5.5, points: [[0, 2.2], [0.95, 2.1], [1.45, 1.62], [1.0, 1.2], [0, 1.14]] },
  { z: -2.2, points: [[0, 2.42], [1.05, 2.3], [1.62, 1.64], [1.1, 1.14], [0, 1.04]] },
  { z: 1.4, points: [[0, 2.62], [0.98, 2.46], [1.52, 1.68], [1.02, 1.08], [0, 0.98]] },
  { z: 4.6, points: [[0, 2.18], [0.68, 2.04], [1.02, 1.62], [0.62, 1.24], [0, 1.18]] },
  { z: 7.7, points: [[0, 1.72], [0.1, 1.7], [0.16, 1.6], [0.09, 1.5], [0, 1.47]] },
];
const CANOPY = [
  { z: 0.1, points: [[0, 2.55], [0.5, 2.5], [0.66, 2.36]] },
  { z: 1.3, points: [[0, 3.2], [0.42, 3.1], [0.66, 2.46]] },
  { z: 2.9, points: [[0, 3.0], [0.34, 2.9], [0.56, 2.34]] },
  { z: 4.15, points: [[0, 2.26], [0.16, 2.24], [0.3, 2.12]] },
];

function parts() {
  const P = [];
  // 1. structure: wing core (dark) with the two cutouts, mid-plane plate, thicker at the root
  P.push({ type: 'plate', id: 'wing', points: full(HALF).map(([x, z]) => [x, Y0, z]), t: full(HALF).map(([x]) => tAt(x)), grow: 'center', chamfer: { w: 0.22, h: 0.1 }, color: C.dark, side: C.mid, holes: [HOLE.map(([x, z]) => [x, Y0, z]), mirrorHole(HOLE).map(([x, z]) => [x, Y0, z])] });
  // 2. spine body: dark core with light plates on every upper facet (gaps = panel breaks), accent on the chine strip
  P.push({ type: 'facet', id: 'body', stations: BODY, color: C.mid, bottom: C.dark,
    plates: [{ span: [0, 4], strip: [0, 1], inset: 0.06, t: 0.05, color: C.plate }, { span: [0, 3], strip: [1, 2], inset: 0.07, t: 0.04, color: C.plate2 }, { span: [0, 4], strip: [2, 3], inset: 0.08, t: 0.03, color: C.mid }] });
  // 3. armour plates on the wing top (light), gaps showing the dark core; underside plates in the darker grey
  const plates = [
    [[1.55, 3.95], [4.95, 0.62], [4.45, 0.05], [1.55, 2.5]],
    [[1.55, 2.05], [2.95, 0.72], [2.95, -3.1], [1.55, -4.15]],
    [[3.1, 0.55], [4.4, -0.62], [4.85, -0.1], [3.55, 1.1]],
    [[5.45, 0.28], [8.3, -2.45], [8.05, -3.62], [5.65, -2.4]],
    [[4.65, -0.65], [5.25, -0.15], [5.35, -2.25], [4.65, -2.95]],
  ];
  for (const p of plates) P.push({ type: 'plate', points: on(p), t: 0.06, chamfer: 0.045, color: C.plate, side: C.plate2, bottom: false, mirror: 'x' });
  for (const p of [[[1.6, 3.6], [4.6, 0.6], [4.6, -2.7], [2.6, -2.9], [1.6, -4.3]], [[5.4, 0.1], [8.1, -2.5], [7.9, -3.5], [5.6, -2.5]]]) P.push({ type: 'plate', points: under(p), t: 0.05, chamfer: 0.04, color: C.plate2, bottom: false, toward: [0, -1, 0], mirror: 'x' });
  // accent: a thin stripe along the inner leading-edge plate and the fin roots
  P.push({ type: 'plate', points: on([[1.62, 4.28], [5.05, 0.92], [5.0, 0.78], [1.62, 4.1]], 0.0), t: 0.075, color: C.accent, bottom: false, mirror: 'x' });
  // exposed truss in the cutouts, and a dark frame lip around them
  P.push({ type: 'truss', from: [3.8, Y0, -0.6], to: [3.8, Y0, -2.35], w: 0.34, h: 0.22, section: 'box', style: 'warren', bay: 0.45, chord: 0.05, brace: 0.035, color: C.mid, mirror: 'x' });
  // 4. drooped wingtip fins (structure + plate), red / green nav lights at the fin tips, strobe on the trailing tip
  const fin = [[8.56, Y0, -1.9], [8.3, Y0, -3.95], [9.35, Y0 - 1.25, -4.4], [9.55, Y0 - 1.2, -3.1]];
  P.push({ type: 'plate', points: fin, t: 0.16, grow: 'center', chamfer: 0.05, color: C.plate, side: C.dark, toward: [1, -0.6, 0], mirror: 'x' });
  P.push({ type: 'plate', points: [[8.5, Y0 - 0.1, -2.2], [8.33, Y0 - 0.1, -3.6], [8.9, Y0 - 0.75, -3.9], [9.05, Y0 - 0.7, -2.7]], t: 0.2, grow: 'center', color: C.accent, toward: [1, -0.6, 0], mirror: 'x' });
  P.push({ type: 'box', w: 0.12, h: 0.12, d: 0.3, at: [9.5, Y0 - 1.28, -3.2], color: C.red, material: glow(C.red, 6) });
  P.push({ type: 'box', w: 0.12, h: 0.12, d: 0.3, at: [-9.5, Y0 - 1.28, -3.2], color: C.green, material: glow(C.green, 6) });
  // 5. engines: two rectangular nozzles cut into the tail of the spine, glowing cores and vanes deep inside
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 0.92, h: 0.56, d: 1.5, at: [0.6 * sx, 1.36, -5.6], boolean: 'subtract', target: 'body' });
    P.push({ type: 'box', name: sx > 0 ? 'glow_r' : 'glow_l', w: 0.84, h: 0.48, d: 0.06, at: [0.6 * sx, 1.4, -4.88], color: C.glow, material: glow(C.glow, 9) });
    for (const dy of [0.14, 0.3]) P.push({ type: 'box', w: 0.86, h: 0.03, d: 0.4, at: [0.6 * sx, 1.36 + dy, -5.05], color: C.dark });
    P.push({ type: 'box', w: 0.03, h: 0.5, d: 0.4, at: [0.6 * sx, 1.38, -5.05], color: C.dark });
    P.push({ type: 'plate', points: [[0.12 * sx, 1.3, -5.52], [1.1 * sx, 1.3, -5.52], [1.1 * sx, 1.98, -5.52], [0.12 * sx, 1.98, -5.52]], t: 0.05, toward: [0, 0, -1], holes: [[[0.16 * sx, 1.34, -5.52], [1.04 * sx, 1.34, -5.52], [1.04 * sx, 1.94, -5.52], [0.16 * sx, 1.94, -5.52]]], color: C.accent, bottom: false });
  }
  // emissive strip along the trailing edge of the spine and the wing root
  P.push({ type: 'box', w: 2.0, h: 0.04, d: 0.05, at: [0, 2.02, -5.52], color: C.glow, material: glow(C.glow, 4) });
  // 6. dorsal intakes cut in behind the canopy, dark grille inside
  for (const sx of [1, -1]) {
    P.push({ type: 'wedge', w: 0.55, h: 0.36, d: 1.6, top_w: 0.55, top_d: 1.6, shift: [0, 0], at: [0.62 * sx, 2.18, -0.9], rotate: [0, 0, -14 * sx], boolean: 'subtract', target: 'body' });
    P.push({ type: 'box', w: 0.42, h: 0.03, d: 1.2, at: [0.62 * sx, 2.2, -0.9], rotate: [0, 0, -14 * sx], color: C.dark });
  }
  // 7. cockpit: tub, seat with headrest, pilot helmet, lit console, glazing and its frame from the same stations
  P.push({ type: 'box', w: 0.9, h: 0.35, d: 2.0, at: [0, 2.38, 1.7], color: C.dark });
  P.push({ type: 'box', w: 0.5, h: 0.12, d: 0.55, at: [0, 2.6, 1.25], color: '#3b3f46' });
  P.push({ type: 'box', w: 0.5, h: 0.5, d: 0.14, at: [0, 2.6, 0.95], rotate: [-12, 0, 0], color: '#3b3f46' });
  P.push({ type: 'box', w: 0.26, h: 0.14, d: 0.1, at: [0, 3.0, 0.9], color: C.accent });
  P.push({ type: 'dome', r: 0.16, h: 0.19, at: [0, 2.86, 1.16], color: '#d8d4cc' });
  P.push({ type: 'box', w: 0.86, h: 0.3, d: 0.4, at: [0, 2.6, 2.6], rotate: [22, 0, 0], color: '#22262c' });
  for (const [dx, w] of [[-0.27, 0.24], [0, 0.26], [0.27, 0.24]]) P.push({ type: 'box', w, h: 0.17, d: 0.02, at: [dx, 2.78, 2.4], rotate: [22, 0, 0], color: C.screen, material: { emissive: { strength: 1.5 } } });
  P.push({ type: 'box', w: 0.34, h: 0.02, d: 0.24, at: [0, 3.02, 2.62], rotate: [-30, 0, 0], color: '#9fe8ff', opacity: 0.35 });
  P.push({ type: 'cylinder', r: 0.022, h: 0.32, at: [0, 2.62, 1.62], rotate: [10, 0, 0], segments: 6, color: '#202226' });
  P.push({ type: 'box', w: 0.06, h: 0.08, d: 0.06, at: [0, 2.94, 1.67], color: '#202226' });
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 0.14, h: 0.22, d: 0.9, at: [0.34 * sx, 2.5, 1.7], color: '#30343a' });
    P.push({ type: 'box', w: 0.1, h: 0.02, d: 0.5, at: [0.34 * sx, 2.73, 1.8], color: C.screen, material: { emissive: { strength: 1.2 } } });
    P.push({ type: 'box', w: 0.05, h: 0.12, d: 0.08, at: [0.34 * sx, 2.73, 1.5], color: C.accent });
  }
  P.push({ type: 'facet', name: 'canopy', pivot: [0, 2.5, 0.1], stations: CANOPY, glass: true, opacity: 0.45, color: '#5c8fa8', caps: false });
  P.push({ type: 'facet', parent: 'canopy', stations: CANOPY, frame: { w: 0.07, lines: [0, 2] }, color: C.dark });
  // 8. landing gear: nose leg under the spine, mains under the wing roots (legs reach y = 0)
  P.push({ type: 'ship_gear', name: 'gear_n', at: [0, 1.0, 4.3], foot: 'wheel' });
  P.push({ type: 'ship_gear', name: 'gear_l', at: [2.3, bot(2.3), -1.6], foot: 'twin_wheel' });
  P.push({ type: 'ship_gear', name: 'gear_r', at: [-2.3, bot(2.3), -1.6], foot: 'twin_wheel' });
  // 9. weapons in the wing root leading edge: barrels out of slots, and white nav light on the spine
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 0.32, h: 0.18, d: 0.9, at: [2.05 * sx, Y0 - 0.09, 3.0], boolean: 'subtract', target: 'wing' });
    P.push({ type: 'cylinder', r: 0.05, h: 1.0, rotate: [90, 0, 0], at: [2.05 * sx, Y0, 2.6], segments: 8, color: C.dark });
  }
  P.push({ type: 'box', w: 0.1, h: 0.06, d: 0.1, at: [0, 2.2, -4.9], color: C.white, material: glow(C.white, 6) });
  // ventral weapons bay: a recess cut under the spine with a store inside and the bay frame
  P.push({ type: 'box', w: 1.1, h: 0.5, d: 3.4, at: [0, 0.8, 0.2], boolean: 'subtract', target: 'body' });
  P.push({ type: 'cylinder', r: 0.17, h: 2.8, rotate: [90, 0, 0], at: [0, 1.2, -1.2], segments: 8, color: '#d9d6cc' });
  P.push({ type: 'cone', r: 0.17, h: 0.45, rotate: [90, 0, 0], at: [0, 1.2, 1.6], segments: 8, color: C.accent });
  P.push({ type: 'truss', from: [0, 1.36, -1.4], to: [0, 1.36, 1.8], w: 0.9, h: 0.12, section: 'flat', style: 'x', bay: 0.6, chord: 0.04, brace: 0.03, color: C.mid });
  // tail number area: light block on the spine rear with dark stencil
  P.push({ type: 'decal', text: 'K-07', px: 0.03, color: HEX_DARK, at: [0.98, 2.3, -3.6], rotate: [0, 90, -38] });
  return P;
}

export const DEF = finish({ name: 'kite', style: 'smooth', class: 'vehicle_small', texel_density: 64, normals: 'flat', unwrap: false, overwrite: true, parts: parts() },
  { canopy: [-55, 0, 0], gear: ['gear_n', 'gear_l', 'gear_r'], sockets: { pilot_seat: [0, 2.7, 1.2], engine_l: [-0.6, 1.4, -5.6], engine_r: [0.6, 1.4, -5.6], gun_l: [-2.05, 1.62, 3.1], gun_r: [2.05, 1.62, 3.1], nav_l: [-9.5, 0.34, -3.2], nav_r: [9.5, 0.34, -3.2] } });

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const mode = process.argv[2] || 'quick';
  const e = engine('kite');
  await prepare(e);
  const c = await e.run('model_create', DEF);
  console.log(JSON.stringify({ triangles: c.triangles, size_m: c.size_m, warnings: c.warnings, parts: c.parts && (Array.isArray(c.parts) ? c.parts.map((p, i) => p.notes && [i, p.notes]).filter(Boolean) : c.parts.notes) }));
  fs.writeFileSync(path.join(OUT, 'kite.json'), JSON.stringify(DEF) + '\n');
  if (mode === 'quick') await quick(e, 'kite', path.join(SCRATCH, 'kite-quick.png'));
  else {
    const beauty = await beautyShot(e, 'kite', { cam: { pos: [-23, 6.5, 22], look: [0, 1.0, 0], fov: 40 } });
    await shipSheet(e, 'kite', 'kite-sheet.png', { beauty });
    await insideViews(e, 'kite', 'kite-cockpit.png', [{ label: 'pilot eye', pos: [0, 3.02, 1.42], look: [0, 2.72, 5], fov: 80 }, { label: 'cockpit from above the nose', pos: [0.9, 3.9, 3.7], look: [0, 2.55, 1.5], fov: 60 }]);
    console.log(JSON.stringify(await exportShip(e, 'kite')));
  }
  process.exit(0);
}
