// The polish skill of the new 3D tools (art_solid, art_surface, art_look), merged into SKILLS by src/skills.js.
// Every call in the body is built from the data below and was replayed through the real tools (0 refusals).
// The worked example is a mine in a stylized strategy-map look: a pile of tilted faceted boulders, a timbered
// tunnel mouth, a plank deck on stilts with a hoist, track and cart.

const loop = (pts) => ({ start: pts[0], segments: pts.slice(1).map((to) => ({ to })), close: true });
const prof = (id, plane, pts, width, centre, extra = {}) => ({ id, kind: 'profile', params: { plane, outline: loop(pts), width, centre, ...extra } });
const r2 = (v) => Math.round(v * 100) / 100;
// a rock: flat polygon sections up Y, straight between them (facets). Sections are [x, z] rings seen from above,
// listed left -> front -> right -> back; two sections 5 cm apart in height make a ledge.
const sec = (y, name, ring) => ({ at: y, name, section: loop(ring.map(([x, z]) => [x, -z])) });
const rock = (id, tiers) => ({ id, kind: 'body', params: { along: 'y', stations: tiers.map(([y, ring], i) => sec(y, 's' + i, ring)) } });
// an irregular ring of k points round (cx, cz): radius r times a fixed wobble, turned by `turn` points
const WOBBLE = [1, 0.68, 1.22, 0.82, 1.28, 0.74, 1.08];
const ring = (cx, cz, r, k, turn = 0, sx = 1) => Array.from({ length: k }, (_, i) => {
  const a = ((180 - (i * 360) / k) * Math.PI) / 180, m = r * WOBBLE[(i + turn) % WOBBLE.length];
  return [r2(cx + m * sx * Math.cos(a)), r2(cz + m * Math.sin(a))];
});
// a crystal: a six-sided prism from a point in the rock to its tip
const gem = (id, from, to, d) => {
  const L = r2(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]));
  return { id, kind: 'turned', params: { axis: [from, to], stations: [{ at: 0, d: r2(d * 0.8) }, { at: r2(L * 0.72), d }, { at: L, d: 0.02 }], segments: [{ facets: 6 }, { facets: 6 }] } };
};

// a boulder: a blocky chunk, not a cone: the same irregular ring four times up Y (steep sides, a small ledge at 45% of the height, a wide flat top cut off to one side by dx, dz), then tilted about its foot and sunk a quarter of its radius, so no corner lifts off the ground
const boulder = (id, cx, cz, r, h, k, tilt, dx = 0, dz = 0) => {
  const body = rock(id + '0', [[0, ring(cx, cz, r, k)], [r2(h * 0.45), ring(cx + dx * 0.3, cz + dz * 0.3, r * 0.93, k)], [r2(h * 0.45 + 0.06), ring(cx + dx * 0.4, cz + dz * 0.4, r * 0.8, k)], [r2(h * 0.86), ring(cx + dx * 0.8, cz + dz * 0.8, r * 0.68, k)], [h, ring(cx + dx, cz + dz, r * 0.42, k)]]);
  return [body, { id, kind: 'transform', inputs: [id + '0'], stage: 'form', params: { turn: tilt, about: [cx, 0, cz], move: [0, r2(-0.25 * r), 0] } }];
};
const box = (id, x0, x1, y0, y1, z0, z1) => prof(id, 'front', [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], r2(z1 - z0), r2((z0 + z1) / 2));

// ---- step 2: the rock pile ----
// the worked ground: a low six-sided dirt pad the size of a map hex, top just over y = 0, the wider skirt under the terrain
const PAD = [[7.5, 0.6], [4.1, 6.6], [-3.5, 6.8], [-7.0, 0.2], [-3.2, -5.9], [3.8, -6.0]];
const ROCKS = [
  rock('pad', [[-0.2, PAD.map(([x, z]) => [r2(x * 1.07), r2(z * 1.07)])], [0.04, PAD]]),
  rock('crag', [
    [0, [[-3.6, -0.4], [-2.6, 0.9], [2.6, 0.9], [3.5, -0.6], [2.6, -3.0], [-0.4, -3.9], [-3.0, -2.8]]],
    [3.0, [[-3.1, -0.5], [-2.1, 0.72], [2.0, 0.72], [2.9, -0.7], [2.1, -2.6], [-0.5, -3.3], [-2.6, -2.4]]],
    [4.4, [[-2.4, -0.9], [-1.4, -0.2], [0.6, -0.2], [1.2, -1.2], [0.5, -2.3], [-1.0, -2.7], [-2.2, -2.0]]],
    [5.6, [[-1.5, -1.2], [-0.9, -0.9], [-0.4, -1.3], [-0.7, -1.9], [-1.4, -1.8]]],
  ]),
  // two split-off slabs with a flat front (kind profile: only a profile's faces are flat, and a crack needs a flat face)
  prof('slab_l', 'front', [[-3.4, 0], [-1.9, 0], [-1.7, 2.4], [-2.4, 3.3], [-3.5, 2.6]], 1.0, 0.9),
  prof('slab_r', 'front', [[2.3, 0], [3.5, 0], [3.4, 1.3], [2.8, 1.8], [2.2, 1.2]], 1.0, 0.5),
  ...boulder('b1', -3.9, 0.3, 1.5, 2.6, 5, [8, 0, 10], 0.3, -0.2),
  ...boulder('b2', -3.4, -2.6, 1.8, 3.6, 6, [-6, 0, 8], 0.4, 0.3),
  ...boulder('b3', 0.8, -3.6, 1.9, 4.0, 5, [-10, 0, -4], -0.3, 0.4),
  ...boulder('b4', 3.4, -2.0, 2.0, 4.4, 6, [-5, 0, -9], -0.5, 0.2),
  ...boulder('b5', 4.9, -0.6, 1.3, 2.9, 5, [6, 0, -12], -0.2, -0.2),
  ...boulder('b6', 2.6, -0.1, 1.0, 3.7, 5, [4, 0, -6], -0.2, -0.3),
  ...boulder('s1', -2.7, 2.6, 0.55, 0.7, 5, [0, 0, 8]),
  ...boulder('s2', -4.6, 1.9, 0.42, 0.55, 5, [6, 0, 0]),
  ...boulder('s3', 1.2, -5.3, 0.5, 0.6, 5, [0, 0, -8]),
];

// ---- step 3: the timber works ----
const post = (id, s) => prof(id, 'front', s > 0 ? [[1.3, 0], [1.75, 0], [1.6, 2.5], [1.2, 2.5]] : [[-1.75, 0], [-1.3, 0], [-1.2, 2.5], [-1.6, 2.5]], 0.42, 1.9);
const knee = (id, s) => prof(id, 'front', s > 0 ? [[1.25, 1.55], [1.25, 2.05], [0.85, 2.5], [0.4, 2.5]] : [[-1.25, 1.55], [-0.4, 2.5], [-0.85, 2.5], [-1.25, 2.05]], 0.24, 1.9);
const beam = (id, s) => prof(id, 'front', s > 0 ? [[1.3, 2.95], [1.6, 2.95], [1.6, 3.2], [1.3, 3.2]] : [[-1.6, 2.95], [-1.3, 2.95], [-1.3, 3.2], [-1.6, 3.2]], 1.7, 1.4);
const stilt = (id, x, z, top) => box(id, x - 0.15, x + 0.15, 0, top, z - 0.15, z + 0.15);
const cross = (id, x, flip) => prof(id, 'front', flip ? [[x + 1.0, 0.15], [x + 1.25, 0.15], [x + 0.25, 1.8], [x, 1.8]] : [[x, 0.15], [x + 0.25, 0.15], [x + 1.25, 1.8], [x + 1.0, 1.8]], 0.12, 3.5);
const axle = (id, z) => ({ id, kind: 'turned', params: { axis: [[-0.62, 0.59, z], [0.62, 0.59, z]], stations: [{ at: 0, d: 0.3 }, { at: 0.06, d: 0.3 }, { at: 0.06, d: 0.5 }, { at: 0.22, d: 0.5 }, { at: 0.22, d: 0.14 }, { at: 1.02, d: 0.14 }, { at: 1.02, d: 0.5 }, { at: 1.18, d: 0.5 }, { at: 1.18, d: 0.3 }, { at: 1.24, d: 0.3 }], segments: [{ facets: 8 }, { facets: 12 }, { facets: 6 }, { facets: 12 }, { facets: 8 }] } });
const keg = (id, x, z) => ({ id, kind: 'turned', params: { axis: [[x, 2.16, z], [x, 2.96, z]], stations: [{ at: 0, d: 0.5 }, { at: 0.4, d: 0.66 }, { at: 0.8, d: 0.5 }], segments: [{ facets: 10 }, { facets: 10 }] } });
const TUB = (g) => [[-0.42 - g, 0.72 - g], [0.42 + g, 0.72 - g], [0.72 + g, 1.5], [-0.72 - g, 1.5]];
const ADIT = [
  prof('bore', 'front', [[-1.0, 0.05], [1.0, 0.05], [1.0, 1.8], [0.6, 2.38], [-0.6, 2.38], [-1.0, 1.8]], 3.8, -0.7),
  { id: 'adit', kind: 'cut', inputs: ['crag', 'bore'], stage: 'form' },
  post('post_l', -1),
  post('post_r', 1),
  prof('cap', 'front', [[-2.25, 2.5], [2.25, 2.5], [2.2, 2.95], [-2.2, 2.95]], 0.6, 1.9),
  knee('knee_l', -1),
  knee('knee_r', 1),
  prof('set_b', 'front', [[-1.5, 0], [-1.1, 0], [-1.1, 2.45], [1.1, 2.45], [1.1, 0], [1.5, 0], [1.5, 2.95], [-1.5, 2.95]], 0.36, 1.0),
  prof('inner', 'front', [[-1.0, 0], [-0.72, 0], [-0.72, 2.1], [0.72, 2.1], [0.72, 0], [1.0, 0], [1.0, 2.38], [-1.0, 2.38]], 0.3, -0.3),
  beam('beam_l', -1),
  beam('beam_r', 1),
  box('lagging', -1.95, 1.95, 3.2, 3.36, 0.48, 2.28),
  prof('bed', 'front', [[-0.95, 0], [0.95, 0], [0.85, 0.12], [-0.85, 0.12]], 7.2, 2.1),
  box('rail_l', -0.52, -0.38, 0.14, 0.34, -1.4, 5.6),
  box('rail_r', 0.38, 0.52, 0.14, 0.34, -1.4, 5.6),
  prof('stop', 'front', [[-0.75, 0], [0.75, 0], [0.7, 0.62], [-0.7, 0.62]], 0.32, 5.62),
  axle('axle_a', 3.55),
  axle('axle_b', 4.45),
  prof('tub', 'front', TUB(0), 1.5, 4.0),
  prof('strap_a', 'front', TUB(0.04), 0.14, 3.6),
  prof('strap_b', 'front', TUB(0.04), 0.14, 4.4),
  box('rim', -0.8, 0.8, 1.44, 1.6, 3.18, 4.82),
  rock('load', [[1.5, ring(0, 4.0, 0.62, 7, 0)], [1.75, ring(0, 4.0, 0.5, 7, 2)], [1.98, ring(0, 4.0, 0.2, 7, 4)]]),
  gem('load_gem', [0.15, 1.7, 3.9], [0.35, 2.45, 3.75], 0.28),
  gem('load_gem2', [-0.2, 1.7, 4.15], [-0.5, 2.2, 4.4], 0.2),
  prof('hook', 'front', [[1.85, 2.3], [2.05, 2.3], [2.05, 2.5], [1.85, 2.5]], 0.12, 2.28),
  { id: 'lamp', kind: 'turned', params: { axis: [[1.95, 1.7, 2.28], [1.95, 2.36, 2.28]], stations: [{ at: 0, d: 0.16 }, { at: 0.07, d: 0.34 }, { at: 0.42, d: 0.34 }, { at: 0.44, d: 0.46 }, { at: 0.66, d: 0.08 }], segments: [{ facets: 6 }, { facets: 6 }, { facets: 6 }, { facets: 6 }] } },
  gem('gem_a', [-3.6, 0.9, 1.3], [-3.3, 2.0, 2.3], 0.36),
  gem('gem_b', [-3.9, 0.8, 1.4], [-4.3, 1.6, 2.3], 0.28),
  gem('gem_c', [-3.3, 0.7, 1.5], [-2.9, 1.2, 2.2], 0.22),
].map((add) => ({ add }));
const DECK = [
  box('deck', 2.0, 5.2, 2.0, 2.16, 1.1, 3.7),
  box('joist_a', 1.9, 5.3, 1.78, 2.0, 1.18, 1.42),
  box('joist_b', 1.9, 5.3, 1.78, 2.0, 3.38, 3.62),
  stilt('stilt_a', 2.15, 1.3, 2.0),
  stilt('stilt_b', 3.6, 1.3, 2.0),
  stilt('stilt_c', 5.05, 1.3, 3.1),
  stilt('stilt_d', 2.15, 3.5, 2.0),
  stilt('stilt_e', 3.6, 3.5, 3.1),
  stilt('stilt_f', 5.05, 3.5, 3.1),
  cross('cross_a', 2.25, false),
  cross('cross_b', 2.25, true),
  cross('cross_c', 3.72, false),
  cross('cross_d', 3.72, true),
  box('rail_f', 3.5, 5.2, 2.95, 3.1, 3.43, 3.57),
  box('rail_s', 4.98, 5.12, 2.95, 3.1, 1.2, 3.6),
  prof('ramp', 'left', [[-6.3, 0], [-3.7, 2.0], [-3.7, 2.16], [-6.3, 0.16]], 1.1, 2.65),
  box('gal_a', 4.28, 4.52, 2.16, 4.4, 1.38, 1.62),
  box('gal_b', 4.28, 4.52, 2.16, 4.4, 3.08, 3.32),
  box('gal_top', 4.26, 4.54, 4.4, 4.66, 1.2, 3.5),
  { id: 'sheave', kind: 'turned', params: { axis: [[4.3, 3.8, 2.35], [4.5, 3.8, 2.35]], stations: [{ at: 0, d: 1.0 }, { at: 0.2, d: 1.0 }], segments: [{ facets: 12 }] } },
  box('hanger', 4.34, 4.46, 3.8, 4.4, 2.29, 2.41),
  { id: 'bucket', kind: 'turned', params: { axis: [[4.4, 2.16, 2.35], [4.4, 2.7, 2.35]], stations: [{ at: 0, d: 0.44 }, { at: 0.54, d: 0.6 }], segments: [{ facets: 8 }] } },
  keg('keg_a', 2.45, 1.6),
  keg('keg_b', 3.05, 1.75),
  box('crate', 2.3, 2.9, 2.16, 2.76, 2.2, 2.8),
].map((add) => ({ add }));

// ---- step 4: detail and bevels ----
const rows = (id, input, on, rect, count, depth = 0.05) => ({ add: { id, kind: 'pattern', inputs: [input], params: { on, feature: { kind: 'pocket', outline: { rect }, depth }, layout: { type: 'across', count } } } });
// cracks: grooves in the flat front of the two slabs (points on the face, metres), baked into the normal map in step 6
const CRACK_A = [[-3.0, 0.4, 1.4], [-2.6, 1.3, 1.4], [-2.9, 2.2, 1.4], [-2.5, 2.9, 1.4]];
const CRACK_B = [[2.6, 0.2, 1.0], [3.0, 0.8, 1.0], [2.7, 1.4, 1.0]];
const crack = (id, slab, points) => ({ add: { id, kind: 'panel_line', inputs: [slab], params: { on: [slab + ':side_front'], points, width: 0.08, depth: 0.05 } } });
const DETAIL = [
  { add: { id: 'sleepers', kind: 'pattern', inputs: ['bed'], params: { on: 'bed:2', feature: { kind: 'boss', outline: { rect: [0.26, 1.5] }, height: 0.08 }, layout: { type: 'across', count: 10 } } } },
  rows('boards', 'lagging', 'lagging:2', [0.06, 1.7], 9),
  rows('planks', 'deck', 'deck:2', [0.06, 2.5], 9),
  rows('cleats', 'ramp', 'ramp:2', [0.08, 1.0], 6),
  crack('crack_a', 'slab_l', CRACK_A),
  crack('crack_b', 'slab_r', CRACK_B),
  { add: { id: 'timbers', kind: 'union', inputs: ['post_l', 'post_r', 'cap', 'knee_l', 'knee_r', 'set_b', 'beam_l', 'beam_r', 'boards', 'stop', 'tub', 'rim', 'planks', 'stilt_a', 'stilt_b', 'stilt_c', 'stilt_d', 'stilt_e', 'stilt_f', 'rail_f', 'rail_s', 'gal_a', 'gal_b', 'gal_top', 'crate'], params: {} } },
  { add: { id: 'bevels', kind: 'finish', inputs: ['timbers'], params: { clamp: true, rules: [{ chamfer: 0.04, edges: 'outer' }] } } },
];

// ---- step 5: the surface ----
const SUN = [-0.45, 0.75, 0.5];
const ROCK = ['slab_l:*', 'slab_r:*', 'crack_a*', 'crack_b*', 'crag:*', 'adit:*', 'bore:*', 'b10:*', 'b20:*', 'b30:*', 'b40:*', 'b50:*', 'b60:*', 's10:*', 's20:*', 's30:*'];
const TIMBER = ['post_l:*', 'post_r:*', 'knee_l:*', 'knee_r:*', 'set_b:*', 'inner:*', 'beam_l:*', 'beam_r:*', 'stop:*', 'tub:*', 'sleepers*', 'bevels:*', 'joist_a:*', 'joist_b:*', 'stilt_a:*', 'stilt_b:*', 'stilt_c:*', 'stilt_d:*', 'stilt_e:*', 'stilt_f:*', 'cross_a:*', 'cross_b:*', 'cross_c:*', 'cross_d:*', 'gal_a:*', 'gal_b:*', 'keg_a:*', 'keg_b:*'];
const DARK = ['cap:*', 'rim:*', 'gal_top:*', 'rail_f:*', 'rail_s:*', 'sheave:*', 'cleats*'];
const PLANK = ['lagging:*', 'boards*', 'deck:*', 'planks*', 'ramp:*', 'crate:*'];
const SURFACE = {
  action: 'set',
  asset: 'mine',
  unwrap: { density: 64 },
  bake: { occlusion: true, curvature: true },
  materials: {
    rock: { colour: '#9a8878', roughness: 0.95, metallic: 0 },
    rock_warm: { colour: '#ab937a', roughness: 0.95, metallic: 0 },
    gravel: { colour: '#c9a468', roughness: 1, metallic: 0 },
    dirt: { colour: '#d6b47c', roughness: 1, metallic: 0 },
    timber: { colour: '#a2683a', roughness: 0.9, metallic: 0 },
    timber_dark: { colour: '#7a4a2a', roughness: 0.9, metallic: 0 },
    plank: { colour: '#cf9657', roughness: 0.9, metallic: 0 },
    iron: { colour: '#545a68', roughness: 0.7, metallic: 0 },
    ore: { colour: '#c9783a', roughness: 0.9, metallic: 0 },
    gem: { colour: '#3fd6d9', roughness: 0.35, metallic: 0, emissive: '#1a7f86' },
    glow: { colour: '#ffd870', roughness: 0.5, metallic: 0, emissive: '#ffb53a' },
  },
  assign: [
    { id: 'a_rock', material: 'rock', name: ROCK },
    { id: 'a_warm', material: 'rock_warm', name: ['b10:*', 'b30:*', 'b50:*', 's10:*', 's20:*', 's30:*'] },
    { id: 'a_bed', material: 'gravel', name: 'bed:*' },
    { id: 'a_pad', material: 'dirt', name: 'pad:*' },
    { id: 'a_timber', material: 'timber', name: TIMBER },
    { id: 'a_dark', material: 'timber_dark', name: DARK },
    { id: 'a_plank', material: 'plank', name: PLANK },
    { id: 'a_iron', material: 'iron', name: ['rail_l:*', 'rail_r:*', 'axle_a:*', 'axle_b:*', 'strap_a:*', 'strap_b:*', 'hook:*', 'lamp:*', 'hanger:*', 'bucket:*'] },
    { id: 'a_ore', material: 'ore', name: 'load:*' },
    { id: 'a_gem', material: 'gem', name: ['gem_a:*', 'gem_b:*', 'gem_c:*', 'load_gem:*', 'load_gem2:*'] },
    { id: 'a_glow', material: 'glow', name: 'lamp:seg1*' },
  ],
  layers: [
    { id: 'pad_worn', kind: 'fill', colour: '#b98f5c', on: { name: 'pad:*' }, mask: { noise: { scale_mm: 2600, from: 0.02, to: 0.08 }, breakup: { scale_mm: 700, amount: 0.4 } } },
    { id: 'pad_grass', kind: 'fill', colour: '#7fb24c', on: { name: 'pad:*' }, mask: { any: [{ height: { axis: 'y', from: -1, to: 0 } }, { noise: { scale_mm: 3200, from: 0.06, to: 0.12 } }] } },
    { id: 'rock_foot', kind: 'fill', colour: '#b39a78', on: { name: ROCK }, mask: { height: { axis: 'y', from: -1, to: 0.45 }, breakup: { scale_mm: 800, amount: 0.5 } } },
    { id: 'strata_a', kind: 'fill', colour: '#7f6d62', on: { name: ROCK }, mask: { height: { axis: 'y', from: 0.9, to: 1.3 }, breakup: { scale_mm: 1300, amount: 0.5 } } },
    { id: 'strata_b', kind: 'fill', colour: '#7f6d62', on: { name: ROCK }, mask: { height: { axis: 'y', from: 2.5, to: 2.8 }, breakup: { scale_mm: 1300, amount: 0.5, seed: 3 } } },
    { id: 'rock_top', kind: 'fill', colour: '#cfc0a6', on: { name: ROCK }, mask: { exposure: { direction: [0, 1, 0], from: 0.5, to: 0.55, shadow: false } } },
    { id: 'crack_ink', kind: 'fill', colour: '#5a463e', on: { name: ['slab_l:*', 'slab_r:*', 'crack_a*', 'crack_b*'] }, mask: { any: [{ band: { path: CRACK_A, width: 0.06 } }, { band: { path: CRACK_B, width: 0.06 } }] } },
    { id: 'moss', kind: 'fill', colour: '#6aa84a', on: { name: ROCK }, mask: { exposure: { direction: [0, 1, 0], from: 0.62, to: 0.66, shadow: false }, noise: { scale_mm: 1800, from: -0.08, to: -0.02 }, breakup: { scale_mm: 500, amount: 0.55 } } },
    { id: 'tunnel', kind: 'fill', colour: '#2a2030', on: { name: ['adit:*', 'bore:*'] } },
    { id: 'wood_top', kind: 'fill', colour: '#e0ad6e', opacity: 0.6, on: { name: [...TIMBER, ...DARK, ...PLANK] }, mask: { exposure: { direction: [0, 1, 0], from: 0.7, to: 0.75, shadow: false } } },
    { id: 'shade', kind: 'fill', colour: '#8c7fb0', blend: 'multiply', opacity: 0.45, mask: { exposure: { direction: SUN, from: 0.05, to: 0.1, shadow: false }, invert: true } },
    { id: 'ambient', kind: 'fill', colour: '#7d6f9c', blend: 'multiply', opacity: 0.55, mask: { occlusion: [0, 0.5] } },
    { id: 'lines', kind: 'edges', edges: { convex: { width_mm: 25, strength: 0.3 }, concave: { width_mm: 30, strength: 0.55 } } },
    { id: 'worn', kind: 'wear', on: { name: [...TIMBER, ...DARK, ...PLANK] }, wear: { strength: 0.3, scuffs: true } },
  ],
};

const J = (o) => JSON.stringify(o);
const RELIEF = { action: 'set', asset: 'mine', detail: { features: ['crack_a', 'crack_b'], cage_mm: 80 }, layers: [{ id: 'relief', kind: 'baked' }] };
const GAME_CAM = ['25:52'];
const TWEAK = { action: 'set', asset: 'mine', layers: [{ id: 'ambient', kind: 'fill', colour: '#7d6f9c', blend: 'multiply', opacity: 0.4, mask: { occlusion: [0, 0.35] } }] };

export const SKILLS3D = {
  'polish-3d': {
    title: 'Polish a 3D asset into a stylized textured mesh for Unity (art_solid, art_surface, art_look)',
    when: 'An old art_model asset or a brief (mine, quarry, building, wall, crate, prop) must become a polished single-mesh .glb for Unity (glTFast, URP) in a stylized cel-shaded strategy-game look, read from a high 3/4 camera at small size.',
    desc: 'Rebuilds an old art_model asset or a brief as one polished, textured, single-mesh .glb for Unity glTFast / URP in a stylized cel-shaded strategy-game look (Civ-like map seen from 50 degrees up): reference pictures first, craggy rock from tilted faceted bodies, timber works from many chunky beams, flat warm colours with top-light and shade tones, checks at the game camera, export. A worked mine (rock pile, timbered adit, deck on stilts, hoist, track, cart) with every call filled in.',
    body: `Style (the target): a stylized strategy-map asset, seen from a high 3/4 camera (about 50 degrees down) at 60-250 px. The game's shader draws the dark outlines and the light; the texture is flat, clean colour: one colour per material, a lighter tone on faces that look up, a darker tone on faces turned from the sun, soft darkening in the creases, thin light lines on edges. Palette (warm, saturated): terracotta roof #d9512e, cream wall #f1e4c3, timber #a2683a, dark timber #7a4a2a, plank #cf9657, rock #857c7e, warm rock #96887f, sand #c9a468, grass #6aa84a, water #4a90c8, iron #545a68 (metallic 0), crystal #3fd6d9. No grime, no noise, no photoreal detail.
Before any call: open 2 or 3 pictures of the real thing in a game of this kind (a Civ mine is a craggy rock pile with timber works on it: a shored tunnel mouth, a plank deck on stilts with cross braces, a ramp, a hoist, cart rails; it is NOT one smooth mound with a door) and the owner's own screenshots. List what the picture has; build that list, not a simpler idea of it.
Rules for every asset in this style:
- One asset = one thing that stands alone. Houses, towers, ore piles, crates and barrels that could stand elsewhere are their own assets (their own create ... export); no hard floor slab under an asset (the terrain is the floor); a map-tile improvement may stand on a low dirt pad with ragged grass patches, its skirt under the terrain. Parts of one asset touch or sink into each other on purpose (a beam 5 cm into its post, a boulder a third into its neighbour), never graze or float; props sit flat on a surface, turned only about Y.
- Many chunky pieces, not one simple shape: a rock pile is 6-10 boulders of different sizes; a timber structure is posts, caps, knee braces, joists, cross braces, rails, planks. Thickness: posts 0.3-0.45, beams 0.25-0.3, rails 0.14, planks 0.16 thick; nothing thinner than 0.1 (it vanishes at the game camera). Bevels 0.04-0.05 on timber (10 % of the thickness).
- Rock: kind body (flat polygon sections up Y, straight between them = facets), 5-7 points a section, steep sides, a small ledge, a wide flat top drifted to one side (a blocky chunk, not a cone), then kind transform to tilt it 5-12 degrees and sink it a quarter of its radius (a tilted foot must not lift off the ground). Never the whole pile as one profile or one smooth hull (it reads as a bunker). A crack is a panel_line, and it needs a flat face: only a kind profile has them, so add a split-off slab (profile) for the cracks. Crystals: kind turned with facets 6 and a point, growing out of a rock (the axis starts inside it).
- Round things low-poly: kind turned with segments [{facets: 8-12}]. Give create chord_mm 30 for a building-size asset: the default 0.2 mm tolerance turns twisted rock faces into 100000+ triangles; this mine is under 10000.
- Holes that must be dark and deep (tunnel, door, window): a tool body and kind cut (a pocket must fit inside one face). A mirrored feature: features off X = 0 take symmetry "none".
- Roofs: terracotta slabs with 3-5 grooves (kind pattern of pockets); walls cream with a door pocket; trees and bushes stay on art_model.
- Colour by name lists (assign), then few layers: lighter tops (exposure up), a shade tone (multiply, faces turned from the sun, shadow false: no ragged cast shadows), crease darkening (occlusion, weak), edge lines 25-30 mm. Density 64 texels/m is enough for flat colour.
- Judge at the game camera first (views ["25:52"]), then the turntable, then one close-up. If it reads as a simple shape there, add pieces; do not add texture to a simple shape.
Worked example: a mine (rock pile, timbered tunnel mouth, deck on stilts with a hoist, track, cart). Metres, Y up, front +Z, ground y = 0, the tunnel at x = 0. Each step is one call: copy it, change the numbers. All options: art_help {topic:"solid"|"surface"|"look"}.
1. Read. Old asset: art_model ${J({ action: 'info', name: 'mine' })} (or the brief) and the reference pictures. Write a parts ledger: part, size in metres, colour, what it touches.
   Done when: every part has a size, a palette colour and a neighbour it touches.
2. The rock pile: one main crag with a flat front for the tunnel, six tilted boulders round it, three small stones.
   art_solid ${J({ action: 'create', asset: 'mine', chord_mm: 30, recipe: ROCKS })}
   then art_look ${J({ action: 'sheet', asset: 'mine', mode: 'clay', views: ['25:52', '-35:50', '0:25', '155:40'] })} and open the PNG.
   A body's section is a ring of [x, -z] points seen from above, listed left, front, right, back. An op with inputs runs in the features stage, so a transform takes stage:"form". Fix by op id, never by re-creating: art_solid ${J({ action: 'edit', asset: 'mine', patch: [{ id: 'b6', params: { turn: [4, 0, -10], about: [2.6, 0, -0.1], move: [0, -0.25, 0] } }] })}
   Done when: 0 refusals, the pile has a broken, pointed silhouette from every view and no boulder stands apart from the pile.
3. The tunnel and its timber: a tool body cut out of the crag, two post-and-cap sets with knee braces, side beams and a plank roof, the track bed, rails and end stop, the cart (axles with 12-sided wheels, tub, iron straps, rim, ore load), a six-sided lamp on a hook, three crystals in the left boulder.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: ADIT })}
   Done when: 0 refusals; from the game camera the dark mouth, both posts and the cap are seen under the plank roof (a roof that overhangs the front set hides the mouth from above).
4. The deck: planks on joists and six stilts, cross braces, a rail on two sides, a ramp to the ground, a hoist (two posts, a top beam, a 12-sided sheave, a bucket), two kegs and a crate standing flat on the planks.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: DECK })}
   Done when: 0 refusals and nothing on the deck cuts through a boulder (move the boulder, not the deck).
5. Medium detail and bevels: sleepers on the bed, gaps between the roof boards and the deck planks, grooves across the ramp, a crack in each slab's flat front, one bevel over all the timber.
   art_solid ${J({ action: 'edit', asset: 'mine', patch: DETAIL })}
   Face names: a profile's faces are numbered by outline segment (bed:2 is the top of a 4-point outline); rect is [along u, along v] of that face, swap it when the copies overlap. A pattern makes a new op: later ops take the pattern (boards, planks), not the plain body.
   Done when: the reply has 0 refusals (every edit reply lists them; art_solid check is a slow dry run, not needed here); the note that the bevel ran on each part is expected.
6. Colour: materials by name lists, then the layers (dust at the rock's foot, two darker strata bands, lighter tops, inked cracks, moss patches, the dark tunnel, lighter tops on wood, the shade tone, crease darkening, edge lines, light scuffs on the timber).
   art_surface ${J(SURFACE)}
   then the cracks' relief into the normal map (about 5 minutes, and the next art_look check takes as long again, so after the colours are right): art_surface ${J(RELIEF)}
   Done when: skipped is absent (a skipped layer says why: fix its names). A transform keeps its source's face names (b1's faces are b10:*). Several names are a list, never "a|b".
7. Look and fix, at most 4 rounds:
   art_look ${J({ action: 'check', asset: 'mine' })} (fix every refusal first), then art_look ${J({ action: 'sheet', asset: 'mine', mode: 'textured', views: GAME_CAM })} (the game camera: shrink it to 128 px in your head: do the rock, the timber and the dark mouth still read?), then art_look ${J({ action: 'turntable', asset: 'mine', mode: 'textured' })}, then art_look ${J({ action: 'sheet', asset: 'mine', mode: 'textured', views: ['22:22'], close: { box: [[-3.2, 0, 0], [5.4, 4.6, 6.4]] } })}
   Open every PNG. Per picture write: silhouette (broken, pointed, many pieces?), parts (touching on purpose, nothing grazing or floating?), colour (flat, on palette, no blotches?), missing versus the reference list. Fix with art_solid edit or art_surface set (the same layer id patches it), e.g. blotchy creases: art_surface ${J(TWEAK)}
   Stop after round 4 or when the findings are empty. Say plainly what still falls short of the reference.
8. Export for Unity: art_look ${J({ action: 'export', asset: 'mine', origin: [0, 0, 0], lod: [0.5, 0.25] })}
   Done when: roundtrip is "same", problems is empty, nodes is 1. origin [0,0,0] keeps y = 0 on the terrain (tilted boulders dip a little under it); "base" for an asset with a flat foot. A density warning against the realistic floor is expected at 64 texels/m. In Unity (glTFast, URP): keep the default axes (never forward "-Z"); the game's toon/outline material on the base map; a LODGroup over mine, mine_LOD1, mine_LOD2; a MeshCollider.
Common refusals: a pocket larger than its face (use a tool body and kind cut); a feature mirrored to the other side (symmetry "none"); a views cut that leaves nothing (build the body round the origin, then transform it); a chamfer too big for an edge (clamp:true); pattern copies on an earlier feature (lower count); open edges in art_look check after a pattern of bosses on a sloped face (use pockets there).
Realistic style instead: true-scale bevels (0.01-0.03), PBR colours, metallic 1 on metal, wood/rust finishes, wear {scuffs, dust} layers, unwrap density 160+, chord_mm left at its default.`,
  },
};
