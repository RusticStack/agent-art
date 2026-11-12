// V3 ship B, "Bulwark": a wedge dropship / gunship. Big idea: one long armoured wedge, tall and square at the
// stern, sloping to a chisel nose, with layered side armour sponsons (light plates over a dark structure), a
// side door with deployed stairs, belly VTOL fans, recessed stern engines and two long landing skids.
// Run: node docs/plans/evidence/V3/ship-b-bulwark.mjs [quick|sheet]
import fs from 'node:fs';
import path from 'node:path';
import { engine, quick, shipSheet, beautyShot, exportShip, finish, textureKit, insideViews, OUT, SCRATCH } from './lib.mjs';

// textures painted with art_draw before the create (prefix bw_): plate tiles with seams, grille, deck, hazard, screen
const T = { plate: 'bw_plate', plate2: 'bw_plate2', dark: 'bw_dark', mid: 'bw_mid', grille: 'bw_grille', deck: 'bw_deck', hazard: 'bw_hazard', screen: 'bw_screen' };
export const prepare = (e) => textureKit(e, { plate: '#e3e1db', dark: '#2c3138', mid: '#4a5059', accent: '#2f7fd8', glow: '#7fd0ff', prefix: 'bw' });

const C = { plate: '#e3e1db', plate2: '#bfc3c8', dark: '#2c3138', mid: '#4a5059', accent: '#2f7fd8', glow: '#7fd0ff', warm: '#ffb45a', red: '#ff3030', green: '#30ff70', white: '#f4f4f0' };
const glow = (color, strength = 5) => ({ emissive: { color, strength } });
// hull stations: top centre, roof edge, shoulder, upper flank, chine, lower flank, keel
const HULL = [
  { z: -10.6, points: [[0, 5.3], [2.5, 5.2], [3.3, 4.5], [3.5, 3.4], [3.5, 2.5], [2.9, 1.5], [0, 1.4]] },
  { z: -4.5, points: [[0, 5.6], [2.7, 5.5], [3.6, 4.7], [3.85, 3.5], [3.85, 2.4], [3.1, 1.2], [0, 1.1]] },
  { z: 2.5, points: [[0, 5.1], [2.5, 5.0], [3.45, 4.25], [3.7, 3.3], [3.7, 2.35], [3.0, 1.2], [0, 1.1]] },
  { z: 7.6, points: [[0, 3.75], [1.9, 3.65], [2.7, 3.2], [2.9, 2.75], [2.9, 2.2], [2.3, 1.45], [0, 1.38]] },
  { z: 11.0, points: [[0, 2.55], [0.9, 2.52], [1.35, 2.35], [1.5, 2.15], [1.5, 1.95], [1.1, 1.75], [0, 1.72]] },
];
const CANOPY = [
  { z: 6.0, points: [[0, 4.5], [1.3, 4.42], [1.95, 3.9], [2.25, 3.3]] },
  { z: 7.4, points: [[0, 4.45], [1.4, 4.35], [2.1, 3.85], [2.55, 3.15]] },
  { z: 9.1, points: [[0, 3.55], [0.95, 3.5], [1.55, 3.2], [1.95, 2.75]] },
];
// sponson armour: outline in the side view [z, y], stacked layers standing out from the flank
const SPON = [[-9.6, 4.2], [3.6, 4.0], [5.6, 3.1], [5.4, 2.0], [-9.0, 1.9], [-10.0, 2.6]];

function parts() {
  const P = [];
  // 1. hull: dark structure, light plates on roof and shoulders (gaps on every crease), mid plates low
  P.push({ type: 'facet', id: 'hull', stations: HULL, color: T.dark,
    plates: [{ span: [0, 4], strip: [0, 1], inset: 0.09, t: 0.07, color: T.plate }, { span: [0, 4], strip: [1, 2], inset: 0.09, t: 0.06, color: T.plate }, { span: [0, 4], strip: [2, 3], inset: 0.1, t: 0.05, color: T.plate2 }, { span: [0, 3], strip: [5, 6], inset: 0.12, t: 0.05, color: T.mid }] });
  // 1b. walkable cabin: the hull hollowed out (walls 0.5-0.8 m), deck grating, ribs, drop seats, ceiling light strips
  P.push({ type: 'box', w: 5.8, h: 2.75, d: 12.4, at: [0, 1.5, -2.0], boolean: 'subtract', target: 'hull' });
  P.push({ type: 'box', w: 5.8, h: 0.06, d: 12.4, at: [0, 1.44, -2.0], color: T.deck });
  for (let z = -7.6; z <= 3.6; z += 1.6) {
    for (const sx of [1, -1]) P.push({ type: 'box', w: 0.18, h: 2.7, d: 0.22, at: [2.8 * sx, 1.5, z], color: C.mid });
    P.push({ type: 'box', w: 5.6, h: 0.2, d: 0.22, at: [0, 4.05, z], color: C.mid });
  }
  for (const sx of [1, -1]) for (let z = -7.0; z <= 3.0; z += 1.6) {
    if (sx < 0 && z > -0.8 && z < 1.4) continue;
    P.push({ type: 'box', w: 0.5, h: 0.08, d: 0.55, at: [2.45 * sx, 2.0, z], color: C.plate2 });
    P.push({ type: 'box', w: 0.1, h: 0.85, d: 0.5, at: [2.68 * sx, 2.08, z], color: '#3b3f46' });
    P.push({ type: 'box', w: 0.04, h: 0.5, d: 0.04, at: [2.25 * sx, 1.5, z], color: C.mid });
  }
  for (const sx of [1, -1]) P.push({ type: 'box', w: 0.12, h: 0.04, d: 11.5, at: [1.2 * sx, 4.2, -2.0], color: C.white, material: glow('#e8f4ff', 3) });
  P.push({ type: 'box', w: 5.6, h: 2.7, d: 0.12, at: [0, 1.5, -8.15], color: T.mid });
  P.push({ type: 'box', w: 1.2, h: 2.0, d: 0.04, at: [0, 1.5, -8.07], color: T.hazard });
  P.push({ type: 'box', w: 1.0, h: 1.9, d: 0.05, at: [0, 1.55, -8.04], color: C.dark });
  for (const [x, z] of [[1.4, -5.5], [1.4, -4.6], [-1.3, -6.6]]) P.push({ type: 'box', w: 0.8, h: 0.7, d: 0.8, at: [x, 1.5, z], color: '#5f6b52', bevel: 0.03 });
  P.push({ type: 'light', kind: 'point', color: '#dcecff', intensity: 2.5, range: 9, at: [0, 3.9, -2.0] });
  // 2. side door (port, -x): cut through the hull wall, lit interior, door slab hinged up, stairs to the ground
  P.push({ type: 'box', w: 1.6, h: 2.3, d: 1.7, at: [-3.6, 1.45, 0.2], boolean: 'subtract', target: 'hull' });
  P.push({ type: 'box', w: 1.6, h: 0.08, d: 1.8, at: [-3.6, 1.42, 0.2], color: T.hazard });
  P.push({ type: 'box', w: 0.05, h: 0.06, d: 1.5, at: [-3.0, 3.72, 0.2], color: C.glow, material: glow(C.glow, 6) });
  P.push({ type: 'plate', name: 'door', pivot: [-3.9, 3.8, 0.2], points: [[-3.9, 3.8, -0.65], [-3.9, 3.8, 1.05], [-5.3, 4.5, 1.05], [-5.3, 4.5, -0.65]], t: 0.1, chamfer: 0.04, color: C.plate, side: C.dark, toward: [-0.5, -1, 0] });
  P.push({ type: 'stair_path', name: 'stairs', pivot: [-3.75, 1.45, 0.2], path: [[-6.4, 0, 0.2], [-3.75, 1.45, 0.2]], w: 1.3, riser: 0.18, tread: 0.32, railing: 'both', rail_h: 0.9, color: C.mid, rail_color: C.plate2 });
  // 3. sponsons: three stacked layers, light over dark, with the accent line; mirrored to starboard
  const at = (pts, x) => pts.map(([z, y]) => [x, y, z]);
  for (const sx of [1, -1]) P.push({ type: 'plate', points: at(SPON, 3.75 * sx), t: 0.42, chamfer: { w: 0.18, h: 0.12 }, color: C.mid, side: C.dark, toward: [sx, 0, 0], id: sx > 0 ? 'spon_r' : 'spon_l' });
  P.push({ type: 'plate', points: at([[-9.2, 4.05], [3.4, 3.85], [4.6, 3.3], [-8.9, 3.4]], 4.17), t: 0.12, chamfer: 0.07, color: C.plate, toward: [1, 0, 0], bottom: false, mirror: 'x' });
  P.push({ type: 'plate', points: at([[-8.9, 3.25], [4.75, 3.15], [5.05, 2.6], [-8.6, 2.65]], 4.17), t: 0.1, chamfer: 0.06, color: C.plate, toward: [1, 0, 0], bottom: false, mirror: 'x' });
  P.push({ type: 'plate', points: at([[-8.9, 3.33], [4.65, 3.22], [4.7, 3.18], [-8.9, 3.29]], 4.2), t: 0.1, color: C.accent, toward: [1, 0, 0], bottom: false, mirror: 'x' });
  P.push({ type: 'plate', points: at([[-8.5, 2.5], [4.9, 2.45], [4.7, 2.15], [-8.3, 2.15]], 4.17), t: 0.07, chamfer: 0.04, color: C.plate2, toward: [1, 0, 0], bottom: false, mirror: 'x' });
  // door opening also through the port sponson
  P.push({ type: 'box', w: 1.2, h: 2.3, d: 1.7, at: [-4.2, 1.45, 0.2], boolean: 'subtract', target: 'spon_l' });
  // vents cut into the sponson fronts with dark grilles; side guns in the sponson noses
  for (const sx of [1, -1]) {
    P.push({ type: 'cylinder', r: 0.09, h: 2.2, rotate: [90, 0, 0], at: [4.0 * sx, 2.8, 5.0], segments: 8, color: C.dark });
    P.push({ type: 'cylinder', r: 0.16, h: 0.5, rotate: [90, 0, 0], at: [4.0 * sx, 2.8, 4.5], segments: 8, color: C.mid });
    for (const z of [-7.6, -6.9, -6.2, -5.5]) P.push({ type: 'box', w: 0.1, h: 0.5, d: 0.35, at: [4.32 * sx, 1.95, z], color: C.dark });
  }
  // 4. dorsal fins canted outward at the stern, accent tips, nav lights
  for (const sx of [1, -1]) {
    P.push({ type: 'plate', points: [[1.9 * sx, 5.35, -6.2], [1.9 * sx, 5.25, -10.4], [3.0 * sx, 7.4, -11.4], [3.1 * sx, 7.5, -9.6]], t: 0.22, grow: 'center', chamfer: 0.06, color: C.plate, side: C.dark, toward: [sx, -0.4, 0] });
    P.push({ type: 'plate', points: [[2.82 * sx, 7.05, -11.1], [2.92 * sx, 7.18, -9.4], [3.1 * sx, 7.5, -9.6], [3.0 * sx, 7.4, -11.4]], t: 0.26, grow: 'center', color: C.accent, toward: [sx, -0.4, 0] });
    P.push({ type: 'box', w: 0.14, h: 0.14, d: 0.3, at: [3.1 * sx, 7.55, -10.5], color: sx > 0 ? C.green : C.red, material: glow(sx > 0 ? C.green : C.red, 6) });
  }
  // 5. stern engines: two big rectangular nozzles cut into the stern, cores and vanes deep inside, accent frames
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 1.9, h: 1.5, d: 1.8, at: [1.55 * sx, 2.35, -10.9], boolean: 'subtract', target: 'hull' });
    P.push({ type: 'box', w: 1.8, h: 1.4, d: 0.06, at: [1.55 * sx, 2.4, -10.05], color: C.glow, material: glow(C.glow, 9) });
    for (const dx of [-0.45, 0, 0.45]) P.push({ type: 'box', w: 0.05, h: 1.45, d: 0.5, at: [1.55 * sx + dx, 2.37, -10.3], color: C.dark });
    P.push({ type: 'plate', points: [[0.5 * sx, 2.2, -10.62], [2.6 * sx, 2.2, -10.62], [2.6 * sx, 4.0, -10.62], [0.5 * sx, 4.0, -10.62]], toward: [0, 0, -1], t: 0.08, holes: [[[0.6 * sx, 2.35, -10.62], [2.5 * sx, 2.35, -10.62], [2.5 * sx, 3.85, -10.62], [0.6 * sx, 3.85, -10.62]]], color: C.plate2, bottom: false });
  }
  // 6. belly VTOL fans: round recesses with glowing rings and dark hubs
  for (const [x, z] of [[1.7, -6.5], [-1.7, -6.5], [1.6, 4.4], [-1.6, 4.4]]) {
    P.push({ type: 'cylinder', r: 1.05, h: 0.75, at: [x, 0.6, z], segments: 16, boolean: 'subtract', target: 'hull' });
    P.push({ type: 'cylinder', r: 1.0, h: 0.04, at: [x, 1.3, z], segments: 16, color: C.glow, material: glow(C.glow, 5) });
    P.push({ type: 'cylinder', r: 0.4, h: 0.2, at: [x, 1.12, z], segments: 10, color: C.dark });
    for (const a of [0, 60, 120]) P.push({ type: 'box', w: 1.9, h: 0.05, d: 0.16, at: [x, 1.18, z], rotate: [0, a, 0], color: C.mid });
  }
  // 7. cockpit: open the nose roof, tub, two seats, consoles, glazing and frame from the same stations
  P.push({ type: 'box', w: 3.4, h: 1.4, d: 3.6, at: [0, 3.35, 7.55], boolean: 'subtract', target: 'hull' });
  P.push({ type: 'box', w: 3.4, h: 0.1, d: 3.6, at: [0, 3.25, 7.55], color: T.deck });
  // cockpit: two seats (cushion, back, headrest, bolsters), sticks, throttles, a dash with three screens per seat, centre pedestal, overhead panel
  for (const sx of [1, -1]) {
    const x = 0.75 * sx;
    P.push({ type: 'box', w: 0.6, h: 0.16, d: 0.6, at: [x, 3.35, 6.95], color: '#3b3f46', bevel: 0.03 });
    P.push({ type: 'box', w: 0.58, h: 0.8, d: 0.14, at: [x, 3.42, 6.62], rotate: [-12, 0, 0], color: '#3b3f46', bevel: 0.03 });
    P.push({ type: 'box', w: 0.3, h: 0.2, d: 0.12, at: [x, 4.2, 6.5], rotate: [-12, 0, 0], color: C.accent });
    for (const bx of [-0.33, 0.33]) P.push({ type: 'box', w: 0.08, h: 0.25, d: 0.5, at: [x + bx, 3.45, 6.9], color: '#30343a' });
    P.push({ type: 'cylinder', r: 0.025, h: 0.38, at: [x, 3.42, 7.38], rotate: [12, 0, 0], segments: 6, color: '#202226' });
    P.push({ type: 'box', w: 0.07, h: 0.09, d: 0.07, at: [x, 3.8, 7.45], color: '#202226' });
    P.push({ type: 'box', w: 0.06, h: 0.16, d: 0.12, at: [x + 0.4 * sx, 3.62, 7.2], color: C.accent });
    P.push({ type: 'box', w: 1.1, h: 0.42, d: 0.5, at: [x, 3.4, 8.35], rotate: [18, 0, 0], color: '#22262c' });
    for (const [dx, w] of [[-0.34, 0.3], [0, 0.32], [0.34, 0.3]]) P.push({ type: 'box', w, h: 0.2, d: 0.02, at: [x + dx, 3.62, 8.1], rotate: [18, 0, 0], color: T.screen, material: { emissive: { strength: 1.5 } } });
  }
  P.push({ type: 'box', w: 0.42, h: 0.5, d: 1.0, at: [0, 3.3, 7.6], color: '#2a2e33' });
  for (const [dx, dz] of [[-0.1, 7.4], [0.1, 7.4], [-0.1, 7.7], [0.1, 7.7]]) P.push({ type: 'box', w: 0.06, h: 0.04, d: 0.06, at: [dx, 3.8, dz], color: dx < 0 ? '#ffb45a' : C.glow, material: glow(dx < 0 ? '#ffb45a' : C.glow, 3) });
  P.push({ type: 'box', w: 0.4, h: 0.16, d: 0.02, at: [0, 3.72, 7.12], color: T.screen, material: { emissive: { strength: 1.5 } } });
  P.push({ type: 'box', w: 1.4, h: 0.08, d: 0.5, at: [0, 4.38, 6.5], color: '#2a2e33' });
  P.push({ type: 'facet', name: 'canopy', pivot: [0, 4.45, 6.0], stations: CANOPY, glass: true, opacity: 0.45, color: '#5c8fa8', caps: false });
  P.push({ type: 'facet', parent: 'canopy', stations: CANOPY, frame: { w: 0.09, lines: [0, 1, 3] }, color: C.dark });
  // 8. chin turret under the nose
  P.push({ type: 'dome', r: 0.6, h: 0.5, rotate: [180, 0, 0], at: [0, 1.65, 9.2], segments: 10, color: C.mid });
  for (const sx of [1, -1]) P.push({ type: 'cylinder', r: 0.07, h: 1.6, rotate: [90, 0, 0], at: [0.18 * sx, 1.3, 10.0], segments: 8, color: C.dark });
  // 9. landing skids: long rails with tapered ends on raked struts
  for (const sx of [1, -1]) {
    P.push({ type: 'box', w: 0.34, h: 0.22, d: 13.0, at: [3.0 * sx, 0, -1.5], color: C.dark, taper: [1, 0.5] });
    for (const z of [-6.0, 2.6]) {
      P.push({ type: 'beam', from: [2.2 * sx, 1.15, z], to: [3.0 * sx, 0.2, z - 0.4], s: 0.26, color: C.mid });
      P.push({ type: 'beam', from: [2.2 * sx, 1.15, z + 0.6], to: [3.0 * sx, 0.2, z - 0.4], s: 0.16, color: C.plate2 });
    }
  }
  // 9b. dorsal machinery trench: a recess cut along the roof, filled with greebles and two exhaust stacks
  P.push({ type: 'box', w: 1.5, h: 0.8, d: 6.4, at: [0, 4.95, -3.4], boolean: 'subtract', target: 'hull' });
  P.push({ type: 'greeble', w: 1.4, d: 6.2, seed: 7, density: 0.7, size: [0.15, 0.55], height: [0.05, 0.3], kinds: ['vent', 'pipe', 'conduit', 'block', 'heatsink', 'tank'], at: [0, 4.97, -3.4], color: C.mid, dark: C.dark, accent: C.accent });
  for (const z of [-1.2, -5.6]) P.push({ type: 'cylinder', r: 0.22, h: 0.75, at: [0.42, 4.95, z], segments: 8, color: C.plate2 });
  // 10. lights: white stern beacon, emissive strips under the roof edge and on the sponsons, hull number
  P.push({ type: 'box', w: 0.16, h: 0.12, d: 0.16, at: [0, 5.38, -10.0], color: C.white, material: glow(C.white, 6) });
  for (const sx of [1, -1]) P.push({ type: 'box', w: 0.05, h: 0.05, d: 10.5, at: [3.66 * sx, 4.42, -4.0], color: C.glow, material: glow(C.glow, 4) });
  P.push({ type: 'decal', text: 'BW-21', px: 0.06, color: C.dark, at: [4.36, 3.6, -6.0], rotate: [0, 90, 0] });
  return P;
}

export const DEF = finish({ name: 'bulwark', style: 'smooth', class: 'vehicle_small', texel_density: 64, normals: 'flat', unwrap: false, overwrite: true, parts: parts() },
  { canopy: [-40, 0, 0], sockets: { pilot_seat_l: [-0.75, 3.5, 7.0], pilot_seat_r: [0.75, 3.5, 7.0], door: [-3.8, 1.5, 0.2], engine_l: [-1.55, 2.4, -10.8], engine_r: [1.55, 2.4, -10.8], turret: [0, 1.2, 9.2], vtol_1: [1.7, 1.2, -6.5], vtol_2: [-1.7, 1.2, -6.5], vtol_3: [1.6, 1.2, 4.4], vtol_4: [-1.6, 1.2, 4.4] },
    poses: { door_closed: { door: { rot: [0, 0, -60] }, stairs: { rot: [0, 0, 80] } } } });

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const mode = process.argv[2] || 'quick';
  const e = engine('bulwark');
  await prepare(e);
  const c = await e.run('model_create', DEF);
  console.log(JSON.stringify({ triangles: c.triangles, size_m: c.size_m, warnings: c.warnings }));
  fs.writeFileSync(path.join(OUT, 'bulwark.json'), JSON.stringify(DEF) + '\n');
  if (mode === 'quick') await quick(e, 'bulwark', path.join(SCRATCH, 'bulwark-quick.png'));
  else {
    const beauty = await beautyShot(e, 'bulwark', { cam: { pos: [-26, 7, 24], look: [0, 2.6, 0], fov: 40 } });
    await shipSheet(e, 'bulwark', 'bulwark-sheet.png', { beauty });
    await insideViews(e, 'bulwark', 'bulwark-inside.png', [{ label: 'pilot eye (left seat)', pos: [-0.75, 4.12, 6.9], look: [-0.6, 3.55, 11], fov: 75 }, { label: 'cabin from the door', pos: [-3.25, 2.5, 0.2], look: [2.0, 2.2, -5.0], fov: 75 }, { label: 'cabin aft view', pos: [0.4, 3.0, 3.4], look: [0, 2.3, -8], fov: 70 }]);
    console.log(JSON.stringify(await exportShip(e, 'bulwark')));
  }
  process.exit(0);
}
