// Z3: made-up landing-pad places at three richness levels (neutral cases for the place critique calibration, the
// drawn-plan checks and the proof render). Every length is metres. tier 0 = a slab with two box volumes; tier 1 = the
// same slab with a few beds and trees, dressed by the plaza set (few defects, nothing designed); tier 2 = a drawn place: levels, a marked pad,
// planters with trees, railings, two buildings with facades and roofs, a skyline, a crowd, a hologram, then dressed.
const R = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

/** A terminal block: glazed ground storey, panel bays, a setback top with a roof kit. */
export const TERMINAL = {
  storey: 3.4,
  tiers: [
    { pts: R(0, 0, 16, 9), storeys: 2 },
    { inset: 1.6, storeys: 1, roof: { kind: 'flat', parapet: 'glass', kit: [{ kind: 'hvac', at: [5, 4.5] }, { kind: 'antenna', at: [11, 4.5] }, { kind: 'solar', at: [8, 3] }] } },
  ],
  facades: [
    { id: 'front', tier: 0, edges: [0, 3], per_storey: true, paths: [
      { stamp: 'panel', at: [0.4, 0.15], params: { w: 1.5, h: 0.55 }, repeat: { n: 5, step: [1.75, 0] } },
      { id: 'win', op: 'cut', pts: R(0.35, 0.95, 1.55, 2.95), depth: [-0.5, 0.2], repeat: { n: 5, step: [1.75, 0] } },
      { id: 'fin', pts: R(1.62, 0.1, 1.72, 3.3), depth: [0, 0.22], repeat: { n: 4, step: [1.75, 0] } },
    ] },
    { id: 'band', tier: 0, edges: [0, 3], paths: [
      { id: 'canopy', pts: R(0.2, 3.25, 8.6, 3.4), depth: [0, 1.3] },
      { id: 'balcony', pts: R(1, 6.55, 7.5, 6.7), depth: [0, 0.9] },
    ] },
    { id: 'top', tier: 1, edges: [0, 3], per_storey: true, paths: [
      { id: 'tw', op: 'cut', pts: R(0.4, 0.7, 2.6, 2.8), depth: [-0.5, 0.2], repeat: { n: 2, step: [3, 0] } },
    ] },
  ],
};
/** A control tower: a slim shaft with a wider glazed cab (a cantilever), a hip roof and a mast. */
export const TOWER = {
  storey: 3.2,
  tiers: [
    { pts: R(0, 0, 5, 5), storeys: 4 },
    { pts: R(-1.2, -1.2, 6.2, 6.2), storeys: 1, roof: { kind: 'hip', pitch: 22, overhang: 0.5, kit: [{ kind: 'antenna', at: [2.5, 2.5] }, { kind: 'dish', at: [4.2, 1.2] }] } },
  ],
  facades: [
    { id: 'shaft', tier: 0, edges: [0, 3], per_storey: true, paths: [
      { id: 'slit', op: 'cut', pts: R(1.9, 0.8, 3.1, 2.7), depth: [-0.5, 0.2] },
      { id: 'rib', pts: R(0.25, 0.05, 0.45, 3.15), depth: [0, 0.18] },
      { id: 'rib2', pts: R(4.55, 0.05, 4.75, 3.15), depth: [0, 0.18] },
    ] },
    { id: 'cab', tier: 1, edges: [0, 3], per_storey: true, paths: [
      { id: 'pane', op: 'cut', pts: R(0.5, 0.9, 6.9, 2.7), depth: [-0.5, 0.2] },
      { id: 'sill', pts: R(0.1, 0.55, 7.3, 0.75), depth: [0, 0.2] },
    ] },
  ],
};

const DECK = R(-26, -18, 26, 18);
/** tier 0 / 1: one slab and two plain volumes. */
export function boxyPlan(dressed = false) {
  return { units: 'm', plan: { zones: [
    { id: 'apron', kind: 'level', pts: DECK, h: 0, surface: 'plain', edge: 'none' },
    { id: 'terminal', kind: 'building', pts: R(-24, -16, -8, -7), h: 10 },
    { id: 'tower', kind: 'building', pts: R(16, -15, 21, -10), h: 16 },
    ...(dressed ? [{ id: 'bed_w', kind: 'planter', pts: R(-24, 6, -14, 9), h: 0.5 }, { id: 'bed_e', kind: 'planter', pts: R(19, 2, 24, 12), h: 0.5 }, { id: 'bed_s', kind: 'planter', pts: R(-10, 13, 2, 15.5), h: 0.5 }] : []),
  ], points: dressed ? [{ kind: 'tree', at: [-22, 7.5], size: 5, seed: 1 }, { kind: 'tree', at: [-16, 7.5], size: 5, seed: 1 }, { kind: 'tree', at: [21.5, 4.5], size: 5, seed: 1 }, { kind: 'tree', at: [21.5, 9.5], size: 5, seed: 1 }, { kind: 'tree', at: [-7, 14.2], size: 5, seed: 1 }, { kind: 'tree', at: [-1, 14.2], size: 5, seed: 1 }] : [] } };
}
/** tier 2: the drawn landing place. */
export function richPlan() {
  return { units: 'm',
    buildings: { terminal: TERMINAL, tower: TOWER },
    plan: {
      zones: [
        { id: 'apron', kind: 'level', pts: DECK, h: 0, surface: 'paving', edge: 'kerb' },
        { id: 'pad', kind: 'level', pts: [[-2, -3], [3, -8], [11, -8], [16, -3], [16, 5], [11, 10], [3, 10], [-2, 5]], h: 0.4, edge: 'bevel', surface: 'panels' },
        { id: 'pad_ramp', kind: 'ramp', path: [[-6.8, 1], [-2, 1]], w: 3, to: 'pad', railing: 'both' },
        { id: 'terrace', kind: 'level', pts: R(-25, -6.5, -9, 1), h: 0.8, edge: 'clad', surface: 'deck' },
        { id: 'terrace_steps', kind: 'stairs', path: [[-7, -3], [-9, -3]], w: 3, to: 'terrace' },
        { id: 'terrace_rail', kind: 'railing', along: 'terrace', edges: [2, 3], style: 'glass', h: 1.1 },
        { id: 'edge_rail', kind: 'railing', path: [[-26, 17.6], [26, 17.6]], style: 'slats', material: 'metal', h: 1.1 },
        { id: 'terminal', kind: 'building', pts: R(-24, -16, -8, -7), h: 10 },
        { id: 'tower', kind: 'building', pts: R(16, -15, 21, -10), h: 16 },
        { id: 'bed_w', kind: 'planter', pts: R(-24, 6, -14, 9), h: 0.5 },
        { id: 'bed_s', kind: 'planter', pts: R(-10, 13, 2, 15.5), h: 0.5 },
        { id: 'bed_e', kind: 'planter', pts: R(19, 2, 24, 12), h: 0.5 },
        { id: 'pond', kind: 'water', pts: R(-22, 11, -15, 15), depth: 0.3 },
        { id: 'walk', kind: 'walk', path: [[-17, 1.5], [-17, 4.5], [-8, 4.5], [-8, 1]], w: 2.4, surface: 'paving' },
        { id: 'ring', kind: 'marking', path: [[3, -2], [7, -5.5], [11, -2], [11, 4], [7, 7.5], [3, 4], [3, -2]], w: 0.3 },
        { id: 'cross_a', kind: 'marking', path: [[4, 1], [10, 1]], w: 0.4 },
        { id: 'cross_b', kind: 'marking', path: [[7, -2], [7, 4]], w: 0.4 },
        { id: 'lane', kind: 'marking', path: [[-6, 11.5], [18, 11.5]], w: 0.2, dash: [1.2, 0.8] },
        { id: 'wall_n', kind: 'wall', path: [[-6, -17.5], [14, -17.5]], h: 1.6, w: 0.4, coping: true },
        { id: 'lamps_s', kind: 'fill', path: [[-24, 16.4], [24, 16.4]], piece: 'lamp_post', spacing: 9 },
        { id: 'seats', kind: 'fill', path: [[-23, 5], [-15, 5]], piece: 'bench', spacing: 4, facing: 'right' },
        { id: 'far', kind: 'skyline', path: [[-60, -70], [0, -85], [60, -70]], spacing: 15, h: [24, 60], seed: 4 },
        { id: 'queue', kind: 'crowd', pts: R(-12, 6, -5, 9.5), count: 9, seed: 2 },
      ],
      points: [
        { kind: 'tree', at: [-22, 7.5], size: 6, seed: 1 }, { kind: 'tree', at: [-16, 7.5], size: 4.6, seed: 2 },
        { kind: 'tree', at: [-7, 14.2], size: 5.4, seed: 3 }, { kind: 'tree', at: [-1, 14.2], size: 4.2, seed: 4 },
        { kind: 'tree', at: [21.5, 4.5], size: 6.5, seed: 5 }, { kind: 'tree', at: [21.5, 9.5], size: 5, seed: 6 },
        { kind: 'grass', at: [-19, 7.5], size: 2.4 }, { kind: 'grass', at: [-4, 14.2], size: 2.2 }, { kind: 'grass', at: [21.5, 7], size: 2.2 },
        { kind: 'rock', at: [-13.5, 13], count: 3 }, { kind: 'rock', at: [17.5, 13.5], count: 2 },
        { kind: 'light', at: [-3.5, -8.5] }, { kind: 'light', at: [17.5, 7] }, { kind: 'light', at: [-12, -3] },
        { kind: 'holo', at: [-4.5, 6.5], size: 1.6, content: 'map' }, { kind: 'holo', at: [13, -11], size: 1.2, content: 'arrow' },
      ],
      landmarks: [{ id: 'tower_mark', at: [18.5, -12.5] }],
    } };
}

/** Build tier 0 | 1 | 2 as model `name` on engine e. -> {def (stored), build (the build_place reply)}. */
export function buildTier(e, tier, name = `z3_tier${tier}`, scene = {}) {
  const b = e.run('model_blueprint', { name, blueprint: tier === 2 ? richPlan() : boxyPlan(tier === 1) });
  if (b.ok === false) throw new Error('z3 fixture plan: ' + b.problems.join('; '));
  const build = e.run('model_build_place', { name, intent: 'landing' });
  if (Object.keys(scene).length) e.run('model_update', { name, scene: { ...(e.models.get(name).scene || {}), ...scene } });
  if (tier >= 1) e.run('asset_dress', { name, set: tier === 1 ? 'plaza' : 'landing' });
  return { def: e.models.get(name), build };
}

/**
 * A made-up single-seat cockpit drawn as a room: a pilot seat with stick, throttle and pedals, a front console with
 * screens under a wide windscreen, two side consoles, side windows (the frames between the panes are the canopy
 * frame), ribs, a strip light. The seat looks along +z.
 */
export function cockpitPlan() {
  return { units: 'm', rooms: { cockpit: {
    pts: R(-1.15, -1.5, 1.15, 1.7), h: 1.75, wall_t: 0.1,
    openings: [
      { edge: 2, at: 1.15, w: 1.9, h: 0.75, sill: 0.85, glass: true, frame: 0.07 },
      { edge: 1, at: 2.2, w: 1.5, h: 0.7, sill: 0.9, glass: true, frame: 0.07 },
      { edge: 3, at: 1.0, w: 1.5, h: 0.7, sill: 0.9, glass: true, frame: 0.07 },
    ],
    ribs: { every: 0.8, w: 0.08, t: 0.06 }, trims: [{ v: 0, h: 0.1, t: 0.02 }],
    floor: { surface: 'panels' },
    lights: [{ kind: 'strip', path: [[-0.6, -1.2], [-0.6, 1.2]], y: 1.7 }, { kind: 'strip', path: [[0.6, -1.2], [0.6, 1.2]], y: 1.7 }],
    items: [
      { kind: 'seat', id: 'seat', at: [0, -0.35], style: 'pilot' },
      { kind: 'stick', id: 'stick', at: [0, 0.25] },
      { kind: 'throttle', id: 'throttle', at: [-0.62, 0.05], levers: 2 },
      { kind: 'pedals', id: 'pedals', at: [0, 0.95] },
      { kind: 'console', id: 'dash', at: [0, 1.38], yaw: 180, w: 1.7, d: 0.5, h: 0.8, screens: 3, text: ['NAV', 'SYS', 'COM'] },
      { kind: 'console', id: 'side_l', at: [-0.92, -0.2], yaw: 90, w: 1.2, d: 0.36, h: 0.62, screens: 1 },
      { kind: 'console', id: 'side_r', at: [0.92, -0.2], yaw: -90, w: 1.2, d: 0.36, h: 0.62, screens: 1 },
      { kind: 'switches', id: 'overhead', at: [0, 0.6], y0: 1.55, n: 6 },
    ],
  } } };
}
