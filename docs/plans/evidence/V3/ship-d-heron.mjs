// V3 ship D, "Heron": a smooth, sculpted interceptor (the flowing language, against A-C's faceted one).
// Big idea: a long needle fuselage whose section changes from a round tail to a chined lens and a needle nose,
// and two gull arms that leave the belly low, rise and sweep back into raised engine nacelles (a W from the
// front). A sharp chine line runs the length of the curved body; the dorsal spine is cut open behind the
// canopy to show the engine core. Glossy metal, smooth shading, hard edges only on the feature lines.
// Run: node docs/plans/evidence/V3/ship-d-heron.mjs [quick|sheet]
import fs from 'node:fs';
import path from 'node:path';
import { engine, quick, shipSheet, beautyShot, exportShip, finish, OUT, SCRATCH } from './lib.mjs';

const C = { skin: '#c9cdd3', skin2: '#9aa0a8', dark: '#25282e', mid: '#4a5058', accent: '#b8642a', core: '#7a2d22', glow: '#9fe8ff', glass: '#4f7f99', red: '#ff3030', green: '#30ff70', white: '#f4f4f0' };
const glow = (color, strength = 5) => ({ emissive: { color, strength } });
const metal = { metal: 0.75, rough: 0.28 };
/** Full section loop from a half [top centre .. keel] of [x, y, r?] (r = corner round; none = a sharp feature corner). */
const sym = (half) => [...half, ...half.slice(1, -1).reverse().map(([x, y, r]) => (r === undefined ? [-x, y] : [-x, y, r]))];
const lens = (w, h, r) => [[w / 2, 0], [0, h / 2, r], [-w / 2, 0], [0, -h / 2, r]];
const Y = 2.0; // fuselage spine height

function parts() {
  const P = [];
  // 1. fuselage: round tail -> chined lens -> needle; sharp side chine and keel as feature lines
  P.push({ type: 'loft', id: 'body', spine: [[0, Y, -7.6], [0, Y + 0.05, 0], [0, Y - 0.15, 9.2]], around: 24, rings: 20, color: C.skin, material: metal, caps: { start: 'flat', end: 'point' }, paint_zones: [{ y_below: Y - 0.04, color: C.skin2 }, { z_below: -5.9, y_above: Y + 0.3, color: C.accent }],
    sections: [
      { at: 0, points: sym([[0, 0.62], [0.62, 0.5, 0.35], [0.82, 0], [0.6, -0.5, 0.3], [0, -0.62]]) },
      { at: 0.2, points: sym([[0, 0.88], [0.8, 0.68, 0.6], [1.38, 0.02], [0.86, -0.58, 0.5], [0, -0.74]]) },
      { at: 0.46, points: sym([[0, 0.98], [0.66, 0.8, 0.55], [1.18, 0.06], [0.7, -0.52, 0.45], [0, -0.68]]) },
      { at: 0.7, points: sym([[0, 0.68], [0.46, 0.52, 0.4], [0.8, 0.04], [0.48, -0.42, 0.3], [0, -0.52]]) },
      { at: 0.9, points: sym([[0, 0.3], [0.22, 0.22, 0.16], [0.4, 0], [0.22, -0.22, 0.12], [0, -0.26]]) },
      { at: 1, points: sym([[0, 0.05], [0.04, 0.04, 0.02], [0.07, 0], [0.04, -0.04, 0.02], [0, -0.05]]) },
    ] });
  // 2. gull arms: leave the belly low and wide (a flared root sunk in the body), thin lens mid-span, flare into the nacelle
  P.push({ type: 'loft', id: 'arm', spine: [[0.5, Y - 0.35, -1.6], [2.1, Y - 0.25, -2.5], [3.3, Y + 0.45, -3.3], [4.3, Y + 0.95, -3.7]], around: 18, rings: 16, color: C.skin, material: metal, mirror: 'x', caps: 'flat',
    sections: [{ at: 0, points: lens(3.4, 0.8, 0.35) }, { at: 0.35, points: lens(2.1, 0.34, 0.14) }, { at: 0.75, points: lens(1.9, 0.3, 0.12) }, { at: 1, points: lens(2.8, 0.7, 0.3) }] });
  // 3. nacelles: raised pods, round with a sharp lower chine, intake lip in front, glowing nozzle behind
  const NX = 4.35, NY = Y + 1.0;
  P.push({ type: 'loft', id: 'nacelle', spine: [[NX, NY, -6.6], [NX, NY, -3.6], [NX, NY - 0.05, -0.2]], around: 20, rings: 14, color: C.skin, material: metal, mirror: 'x', caps: 'flat', paint_zones: [{ y_below: NY - 0.22, color: C.skin2 }],
    sections: [
      { at: 0, points: sym([[0, 0.52], [0.5, 0.3, 0.3], [0.58, -0.2], [0.3, -0.5, 0.25], [0, -0.55]]) },
      { at: 0.5, points: sym([[0, 0.62], [0.58, 0.36, 0.35], [0.66, -0.24], [0.34, -0.58, 0.3], [0, -0.62]]) },
      { at: 1, points: sym([[0, 0.44], [0.42, 0.26, 0.25], [0.48, -0.16], [0.26, -0.42, 0.2], [0, -0.46]]) },
    ] });
  for (const sx of [1, -1]) {
    // intake: a dark recess with a fan face; nozzle: a cut with a glowing core and a centre cone
    P.push({ type: 'cylinder', r: 0.36, h: 0.8, rotate: [-90, 0, 0], at: [NX * sx, NY - 0.02, 0.2], segments: 14, boolean: 'subtract', target: 'nacelle' });
    P.push({ type: 'cylinder', r: 0.35, h: 0.05, rotate: [90, 0, 0], at: [NX * sx, NY - 0.02, -0.55], segments: 14, color: C.dark });
    P.push({ type: 'cone', r: 0.14, h: 0.25, rotate: [90, 0, 0], at: [NX * sx, NY - 0.02, -0.52], segments: 10, color: C.mid });
    P.push({ type: 'cylinder', r: 0.42, h: 0.9, rotate: [90, 0, 0], at: [NX * sx, NY, -7.0], segments: 14, boolean: 'subtract', target: 'nacelle' });
    P.push({ type: 'cylinder', r: 0.41, h: 0.05, rotate: [90, 0, 0], at: [NX * sx, NY, -6.2], segments: 14, color: C.glow, material: glow(C.glow, 9) });
    P.push({ type: 'cone', r: 0.18, h: 0.45, rotate: [-90, 0, 0], at: [NX * sx, NY, -6.18], segments: 10, color: C.dark });
    // accent lip ring at the nozzle, nav lights on the nacelle tips
    P.push({ type: 'tube', path: Array.from({ length: 17 }, (_, i) => [NX * sx + 0.5 * Math.cos((i * Math.PI) / 8), NY + 0.5 * Math.sin((i * Math.PI) / 8), -6.55]), r: 0.05, sides: 6, color: C.accent, caps: false });
    P.push({ type: 'box', w: 0.1, h: 0.1, d: 0.3, at: [NX * sx + 0.62 * sx, NY - 0.2, -2.6], color: sx > 0 ? C.green : C.red, material: glow(sx > 0 ? C.green : C.red, 6) });
  }
  // nacelle fins: a canted blade on each nacelle, accent tip
  for (const sx of [1, -1]) {
    P.push({ type: 'plate', points: [[NX * sx, NY + 0.5, -2.6], [NX * sx, NY + 0.5, -5.6], [(NX + 0.55) * sx, NY + 1.75, -6.6], [(NX + 0.5) * sx, NY + 1.8, -5.3]], t: 0.12, grow: 'center', chamfer: 0.04, color: C.skin, toward: [sx, 0, 0], material: metal, hard: false });
    P.push({ type: 'plate', points: [[(NX + 0.42) * sx, NY + 1.5, -6.35], [(NX + 0.4) * sx, NY + 1.55, -5.15], [(NX + 0.5) * sx, NY + 1.8, -5.3], [(NX + 0.55) * sx, NY + 1.75, -6.6]], t: 0.14, grow: 'center', color: C.accent, toward: [sx, 0, 0] });
  }
  // 4. tail engine: a recessed round nozzle in the fuselage tail
  P.push({ type: 'cylinder', r: 0.5, h: 0.9, rotate: [90, 0, 0], at: [0, Y, -8.0], segments: 14, boolean: 'subtract', target: 'body' });
  P.push({ type: 'cylinder', r: 0.49, h: 0.05, rotate: [90, 0, 0], at: [0, Y, -7.15], segments: 14, color: C.glow, material: glow(C.glow, 8) });
  P.push({ type: 'cone', r: 0.22, h: 0.5, rotate: [-90, 0, 0], at: [0, Y, -7.12], segments: 10, color: C.dark });
  // 5. the cut-open spine: a long recess behind the canopy, bronze-red lining, the engine core and pipes inside
  P.push({ type: 'loft', spine: [[0, Y + 0.95, -6.4], [0, Y + 0.95, -1.4]], around: 16, rings: 6, caps: 'round', sections: [{ at: 0, shape: 'ellipse', w: 0.95, h: 0.8 }, { at: 1, shape: 'ellipse', w: 1.05, h: 0.9 }], boolean: 'subtract', target: 'body' });
  P.push({ type: 'box', w: 0.9, h: 0.06, d: 4.6, at: [0, Y + 0.55, -3.9], color: C.core });
  P.push({ type: 'cylinder', r: 0.24, h: 4.0, rotate: [90, 0, 0], at: [0, Y + 0.78, -5.9], segments: 12, color: C.mid, material: { metal: 0.9, rough: 0.35 } });
  for (const z of [-5.4, -4.6, -3.8, -3.0, -2.2]) P.push({ type: 'cylinder', r: 0.3, h: 0.12, rotate: [90, 0, 0], at: [0, Y + 0.78, z], segments: 12, color: C.accent, material: { metal: 0.9, rough: 0.3 } });
  for (const sx of [1, -1]) P.push({ type: 'tube', path: [[0.3 * sx, Y + 0.62, -6.0], [0.36 * sx, Y + 0.7, -4.0], [0.3 * sx, Y + 0.62, -2.0]], r: 0.05, sides: 6, color: C.glow, material: glow(C.glow, 3) });
  // 6. canopy: smooth bubble glazing, a cut under it, seat + pilot + console, a frame hoop and sill
  P.push({ type: 'box', w: 1.0, h: 0.9, d: 3.2, at: [0, Y + 0.45, 2.7], boolean: 'subtract', target: 'body' });
  P.push({ type: 'box', w: 1.0, h: 0.06, d: 3.2, at: [0, Y + 0.42, 2.7], color: C.dark });
  P.push({ type: 'box', w: 0.5, h: 0.14, d: 0.55, at: [0, Y + 0.48, 2.2], color: '#3b3f46' });
  P.push({ type: 'box', w: 0.5, h: 0.7, d: 0.14, at: [0, Y + 0.5, 1.85], rotate: [-15, 0, 0], color: '#3b3f46' });
  P.push({ type: 'dome', r: 0.16, h: 0.19, at: [0, Y + 0.98, 2.12], color: '#d8d4cc' });
  P.push({ type: 'box', w: 0.6, h: 0.2, d: 0.3, at: [0, Y + 0.62, 3.4], rotate: [25, 0, 0], color: '#22262c' });
  P.push({ type: 'box', w: 0.45, h: 0.12, d: 0.02, at: [0, Y + 0.7, 3.25], rotate: [25, 0, 0], color: C.glow, material: glow(C.glow, 3) });
  P.push({ type: 'loft', name: 'canopy', pivot: [0, Y + 0.65, 0.9], spine: [[0, Y + 0.68, 0.9], [0, Y + 0.95, 2.4], [0, Y + 0.6, 4.4]], around: 20, rings: 10, caps: 'round', glass: true, opacity: 0.5, color: C.glass, material: { metal: 0.2, rough: 0.05 },
    sections: [{ at: 0, shape: 'ellipse', w: 0.8, h: 0.5 }, { at: 0.4, shape: 'ellipse', w: 1.05, h: 0.85 }, { at: 1, shape: 'ellipse', w: 0.5, h: 0.3 }] });
  P.push({ type: 'tube', path: Array.from({ length: 9 }, (_, i) => { const a = (i * Math.PI) / 8; return [0.53 * Math.cos(a), Y + 0.62 + 0.62 * Math.sin(a), 2.15]; }), r: 0.045, sides: 6, color: C.dark, caps: true, parent: 'canopy' });
  // 7. feature trim: accent stripe plates on the arm tops, dark chine strake, white tail beacon
  P.push({ type: 'tube', path: [[1.36, Y + 0.02, -6.0], [1.38, Y + 0.02, -3.2], [1.18, Y + 0.06, 0.2], [0.82, Y + 0.04, 2.9], [0.42, Y, 5.9]], curve: 'catmull', r: 0.04, sides: 4, color: C.accent, mirror: 'x', caps: true });
  P.push({ type: 'box', w: 0.12, h: 0.1, d: 0.2, at: [0, Y + 0.62, -7.3], color: C.white, material: glow(C.white, 6) });
  // 8. landing gear: nose leg and two mains under the arm roots
  P.push({ type: 'ship_gear', name: 'gear_n', at: [0, Y - 0.6, 5.0], foot: 'wheel' });
  P.push({ type: 'ship_gear', name: 'gear_r', at: [1.55, Y - 0.38, -2.6], foot: 'wheel' });
  P.push({ type: 'ship_gear', name: 'gear_l', at: [-1.55, Y - 0.38, -2.6], foot: 'wheel' });
  // 9. nose probe and two gun ports in the chines
  P.push({ type: 'cylinder', r: 0.025, h: 0.9, rotate: [90, 0, 0], at: [0, Y - 0.15, 9.1], segments: 6, color: C.dark });
  for (const sx of [1, -1]) P.push({ type: 'cylinder', r: 0.05, h: 1.2, rotate: [90, 0, 0], at: [0.95 * sx, Y, 3.6], segments: 8, color: C.dark });
  return P;
}

export const DEF = finish({ name: 'heron', style: 'smooth', class: 'vehicle_small', crease: 38, unwrap: false, overwrite: true, parts: parts() },
  { canopy: [-50, 0, 0], gear: ['gear_n', 'gear_l', 'gear_r'], sockets: { pilot_seat: [0, 2.6, 2.2], engine_c: [0, 2.0, -7.6], engine_l: [-4.35, 3.0, -6.6], engine_r: [4.35, 3.0, -6.6], gun_l: [-0.95, 2.0, 4.2], gun_r: [0.95, 2.0, 4.2] } });

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const mode = process.argv[2] || 'quick';
  const e = engine('heron');
  const c = await e.run('model_create', DEF);
  console.log(JSON.stringify({ triangles: c.triangles, size_m: c.size_m, warnings: c.warnings, notes: JSON.stringify(c.parts).slice(0, 600) }));
  fs.writeFileSync(path.join(OUT, 'heron.json'), JSON.stringify(DEF) + '\n');
  if (mode === 'quick') await quick(e, 'heron', path.join(SCRATCH, 'heron-quick.png'));
  else {
    const beauty = await beautyShot(e, 'heron', { cam: { pos: [-19, 5.5, 17], look: [0, 1.8, 0], fov: 40 } });
    await shipSheet(e, 'heron', 'heron-sheet.png', { beauty });
    console.log(JSON.stringify(await exportShip(e, 'heron')));
  }
  process.exit(0);
}
