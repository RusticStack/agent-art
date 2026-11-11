// art_asset critique convergence corpus (test/critique3d.test.js): small smooth-style models (prop
// class, px units). MODELS: one kind of problem each, plus one model combining four; REVIEW2: the
// second review's models; NEIGHBOURS: multi-part neighbourhoods. Applying the top issue's verified fix
// must never lower the score, never loop, and end clean or with advice. Boxes carry a bevel so only
// the problem under test is reported.
const box = (name, at, x = {}) => ({ type: 'box', name, w: 16, h: 16, d: 16, at, color: '#888888', bevel: 1, ...x });

export const MODELS = {
  // a small box wholly inside a big one
  contained: [box('A', [0, 0, 0], { w: 32, h: 32, d: 32, bevel: 2 }), box('B', [0, 12, 0], { w: 8, h: 8, d: 8, bevel: 0.5 })],
  // a thin beam rotated 30 deg nicking a bar
  nicking: [box('A', [0, 0, 0], { w: 40, h: 8, d: 8 }), box('B', [24, 0, 0], { w: 40, h: 4, d: 4, bevel: 0.5, rotate: [0, 0, 30] })],
  // a mirrored pair, both copies 4 px off the body
  mirrored: [box('A', [0, 0, 0]), box('W', [14, 0, 0], { w: 4, h: 4, d: 4, bevel: 0.5, mirror: 'x' })],
  // arrayed teeth sunk 1 px into a rail (one move clears every copy)
  arrayed: [box('R', [0, 0, 0], { w: 64, h: 8, d: 8 }), box('T', [-24, 7, 0], { w: 4, h: 4, d: 4, bevel: 0.5, array: { count: 4, step: [16, 0, 0] } })],
  // arrayed teeth wholly inside a rail
  array_inside: [box('R', [0, 0, 0], { w: 64, h: 8, d: 8 }), box('T', [-24, 2, 0], { w: 4, h: 4, d: 4, bevel: 0.5, array: { count: 4, step: [16, 0, 0] } })],
  // a beam through a box (passes through: joined)
  beam_through: [box('A', [0, 0, 0]), box('B', [0, 6, 0], { w: 48, h: 4, d: 4, bevel: 0.5 })],
  // a plane flush on a box face (same facing: z-fighting)
  plane_flush: [box('A', [0, 0, 0], { w: 32, h: 32, d: 8 }), { type: 'plane', name: 'PL', w: 16, h: 16, at: [0, 8, 4], color: '#ff0000' }],
  // a box cut by a cylinder, a chamfered pin hanging in the hole without touching it
  cut_pin: [
    box('A', [0, 0, 0], { w: 32, h: 16, d: 32 }),
    { type: 'cylinder', name: 'H', r: 4, h: 40, at: [0, -12, 0], segments: 12, boolean: 'subtract', target: 'A', color: '#888888' },
    { type: 'revolve', name: 'P', profile: [[0, 0], [2.5, 0], [3, 0.5], [3, 39.5], [2.5, 40], [0, 40]], segments: 12, at: [0, -12, 0], color: '#888888' },
  ],
  // a named child (parent link) 2 px above its parent
  parented: [box('body', [0, 0, 0]), box('lid', [0, 18, 0], { h: 4, bevel: 0.5, parent: 'body' })],
  // an uncapped tube through a box
  tube_through: [box('A', [0, 0, 0]), { type: 'tube', name: 'T', from: [-16, 8, 0], to: [16, 8, 0], r: 2, caps: false, color: '#888888' }],
  // sharp rims: a cylinder with a cone on top
  rims: [{ type: 'cylinder', name: 'C', r: 8, h: 16, color: '#888888' }, { type: 'cone', name: 'K', r: 8, h: 8, at: [0, 16, 0], color: '#888888' }],
  // four at once: a contained box, a mirrored pair off the body, a flush plane, a sharp cylinder
  combined: [
    box('A', [0, 0, 0], { w: 32, h: 32, d: 8 }),
    box('B', [0, 12, 0], { w: 4, h: 4, d: 4, bevel: 0.5 }),
    box('W', [20, 8, 0], { w: 4, h: 4, d: 4, bevel: 0.5, mirror: 'x' }),
    { type: 'plane', name: 'PL', w: 8, h: 8, at: [0, 20, 4], color: '#ff0000' },
    { type: 'cylinder', name: 'C', r: 4, h: 8, at: [0, 32, 0], color: '#888888' },
  ],
};

const G = '#888888';
const cyl = (name, at, x = {}) => ({ type: 'cylinder', name, r: 4, h: 16, at, segments: 12, color: G, ...x });

/** Models other models place (type:"model"): create these first. */
export const SUBMODELS = {
  sub: [box('S1', [0, 0, 0], { w: 8, h: 8, d: 8 }), box('S2', [0, 8, 0], { w: 4, h: 4, d: 4, bevel: 0.5 })],
};

/**
 * The second review's 32 models (C:\dev-overflow\claude-tmp\p06-review2\conv.mjs), ported as is
 * (their rims model is rims_mixed here). bridge_two and radial_one_hit oscillated with third parts,
 * overlap_3px stopped short of contact and z-fought, glass_* unioned glass into opaque parts.
 */
export const REVIEW2 = {
  three_overlap: [box('A', [0, 0, 0]), box('B', [10, 0, 0]), box('C', [5, 0, 10])],
  bridge_two: [box('A', [-12, 0, 0]), box('C', [12, 0, 0]), box('B', [0, 4, 0], { w: 12, h: 8, d: 8, bevel: 0.5 })],
  wedged_corner: [box('F', [0, 0, 0], { w: 48, h: 8, d: 48 }), box('W1', [-20, 8, 0], { w: 8, h: 40, d: 48 }), box('W2', [0, 8, -20], { w: 48, h: 40, d: 8 }), box('P', [-13, 6, -13], { w: 12, h: 12, d: 12, bevel: 0.5 })],
  rot15: [box('A', [0, 0, 0]), box('B', [12, 0, 0], { w: 16, h: 8, d: 8, rotate: [0, 15, 0], bevel: 0.5 })],
  rot45: [box('A', [0, 0, 0]), box('B', [10, 10, 0], { w: 12, h: 6, d: 6, rotate: [30, 45, 0], bevel: 0.5 })],
  rot77: [box('A', [0, 0, 0], { w: 32, h: 8, d: 8 }), box('B', [6, 2, 0], { w: 24, h: 3, d: 3, rotate: [0, 0, 77], bevel: 0.25 })],
  scaled: [box('A', [0, 0, 0]), box('B', [12, 4, 0], { w: 8, h: 8, d: 8, scale: [2, 0.5, 1], bevel: 0.5 })],
  pivot: [box('A', [0, 0, 0]), box('B', [8, 8, 0], { w: 16, h: 4, d: 4, rotate: [0, 0, 30], pivot: [8, 0, 0], bevel: 0.5 })],
  turn: [box('A', [0, 0, 0]), box('B', [6, 16, 0], { w: 24, h: 4, d: 8, turn: 1, bevel: 0.5 })],
  cell: [box('A', [0, 0, 0]), box('B', [4, -20, 0], { w: 8, h: 8, d: 8, cell: [0, 1, 0], bevel: 0.5 })],
  mirror_body_self: [box('A', [0, 0, 0]), box('M', [6, 4, 0], { w: 20, h: 4, d: 4, mirror: 'x', bevel: 0.5 })],
  radial_one_hit: [cyl('H', [0, 0, 0], { r: 6, segments: 24 }), box('R', [12, 4, 0], { w: 12, h: 4, d: 4, bevel: 0.5, array: { count: 6, rotate: [0, 60, 0], about: [0, 0, 0] } }), box('X', [-20, 2, 0], { w: 8, h: 8, d: 8 })],
  nested_model: [box('A', [0, 0, 0]), { type: 'model', name: 'N', model: 'sub', at: [6, 8, 0] }],
  bool_target_mirrored: [box('A', [20, 0, 0], { w: 16, h: 16, d: 16, mirror: 'x' }), cyl('H', [20, -4, 0], { r: 3, h: 24, boolean: 'subtract', target: 'A' }), box('Body', [0, 0, 0], { w: 24, h: 8, d: 8 })],
  cutter_union_plus: [box('A', [0, 0, 0]), box('B', [10, 0, 0], { boolean: 'union', target: 'A' }), box('C', [22, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5 })],
  identical: [box('A', [0, 0, 0]), box('B', [0, 0, 0])],
  tiny_in_huge: [box('A', [0, 0, 0], { w: 200, h: 200, d: 200, bevel: 8 }), box('B', [0, 100, 0], { w: 1, h: 1, d: 1, bevel: 0.1 })],
  x_cross: [box('A', [0, 0, 0], { w: 64, h: 2, d: 2, rotate: [0, 45, 0], bevel: 0.25 }), box('B', [0, 0, 0], { w: 64, h: 2, d: 2, rotate: [0, -45, 0], bevel: 0.25 })],
  plate_stack: [0, 1, 2, 3, 4].map((k) => box(`P${k}`, [0, k * 1.05, 0], { w: 32, h: 1, d: 32, bevel: 0.1 })),
  decals_lights: [box('A', [0, 0, 0], { w: 32, h: 32, d: 8 }), { type: 'decal', name: 'D', kind: 'arrow', at: [0, 16, 4.2] }, { type: 'decal', name: 'D2', kind: 'text', text: 'X', at: [40, 40, 40] }, { type: 'light', name: 'L', at: [0, 40, 0], bulb: true }, box('B', [10, 10, 0], { w: 8, h: 8, d: 8, bevel: 0.5 })],
  hull_on_hull: [{ type: 'hull', name: 'H', length: 96, width: 32, height: 16, color: G }, box('P', [0, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5, on_hull: { hull: 'H', t: 0.5, u: 0, lift: -4 } })],
  gear_overlap: [box('A', [0, 24, 0], { w: 48, h: 8, d: 48 }), { type: 'landing_gear', name: 'G', at: [0, 0, 0], h: 24 }, box('B', [0, 4, 0], { w: 6, h: 6, d: 6, bevel: 0.5 })],
  door_overlap: [box('A', [0, 0, 0], { w: 48, h: 8, d: 64 }), { type: 'cargo_door', name: 'D', at: [0, 7, 0] }],
  rims_mixed: [cyl('C', [0, 0, 0], { r: 8 }), { type: 'cone', name: 'K', r: 8, h: 8, at: [0, 16, 0], color: G }, { type: 'revolve', name: 'R', profile: [[0, 0], [6, 0], [6, 6], [0, 6]], at: [0, -6, 0], color: G }, { type: 'tube', name: 'T', from: [8, 8, 0], to: [20, 8, 0], r: 2, color: G }],
  glass_in_opaque: [box('A', [0, 0, 0], { w: 32, h: 32, d: 32 }), box('G', [0, 10, 0], { w: 8, h: 8, d: 8, glass: true, bevel: 0.5 })],
  glass_through: [box('A', [0, 0, 0]), box('G', [0, 6, 0], { w: 48, h: 4, d: 4, glass: true, color: '#88ccff', bevel: 0.5 })],
  red_through: [box('A', [0, 0, 0]), box('R', [0, 6, 0], { w: 48, h: 4, d: 4, color: '#ff0000', bevel: 0.5 })],
  floating_cluster_overlap: [box('A', [0, 0, 0]), box('B', [30, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5 }), box('C', [34, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5 })],
  array_one_hits: [box('R', [0, 0, 0], { w: 64, h: 8, d: 8 }), box('T', [-24, 8, 0], { w: 4, h: 4, d: 4, bevel: 0.5, array: { count: 4, step: [16, 0, 0] } }), box('X', [24, 10, 0], { w: 6, h: 6, d: 6, bevel: 0.5 })],
  mirror_floating_and_zfight: [box('A', [0, 0, 0], { w: 16, h: 16, d: 8 }), { type: 'plane', name: 'PL', w: 8, h: 8, at: [6, 4, 4], mirror: 'x', color: '#ff0000' }],
  sharp_unbevelled: [box('A', [0, 0, 0], { bevel: 0 }), box('B', [0, 16, 0], { w: 8, h: 8, d: 8, bevel: 0 })],
  overlap_3px: [box('A', [0, 0, 0]), box('B', [13, 0, 0])],
};

/** Multi-part neighbourhoods: a fix for one pair must not break another. */
export const NEIGHBOURS = {
  // a chain A-B-C-D, each overlapping the next by 3 px
  chain4: [box('A', [0, 0, 0]), box('B', [13, 0, 0]), box('C', [26, 0, 0]), box('D', [39, 0, 0])],
  // one hub overlapped by four neighbours
  hub4: [box('C', [0, 0, 0]), box('E', [14, 0, 0], { w: 16 }), box('W', [-14, 0, 0]), box('N', [0, 0, 14]), box('S', [0, 0, -14])],
  // an array of mirrored teeth, all 2 px off the body
  nested_arrays: [box('R', [0, 0, 0], { w: 64, h: 8, d: 8 }), box('T', [6, 10, 0], { w: 4, h: 4, d: 4, bevel: 0.5, mirror: 'x', array: { count: 3, step: [8, 0, 0] } })],
  // a mirrored landing gear (it hangs below its at) whose mount sinks into the deck
  mirrored_assembly: [box('Deck', [0, -4, 0], { w: 64, h: 8, d: 48 }), { type: 'landing_gear', name: 'G', at: [16, 0, 0], h: 24, mirror: 'x' }],
  // a tower whose top box floats 2 px above it
  tower_gap: [box('A', [0, 0, 0]), box('B', [0, 16, 0], { w: 12, h: 12, d: 12 }), box('C', [0, 30, 0], { w: 8, h: 8, d: 8, bevel: 0.5 })],
  // a mirrored landing gear hanging 17 px under the deck it belongs to
  gear_gap: [box('Deck', [0, 18, 0], { w: 64, h: 8, d: 48 }), { type: 'landing_gear', name: 'G', at: [16, 0, 0], h: 24, mirror: 'x' }],
  // a part on a hull lifted 3 px off it
  on_hull_float: [{ type: 'hull', name: 'H', length: 96, width: 32, height: 16, color: G }, box('P', [0, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5, on_hull: { hull: 'H', t: 0.5, u: 0, lift: 3 } })],
  // a radial ring of fins 1 px off a hub
  radial_float: [cyl('H', [0, 0, 0], { r: 6, segments: 24 }), box('F', [11, 4, 0], { w: 8, h: 4, d: 2, bevel: 0.25, array: { count: 4, rotate: [0, 90, 0], about: [0, 0, 0] } })],
  // a boolean-joined part left behind when its target moved (a stranded shell)
  union_stranded: [box('A', [0, 0, 0]), box('B', [12, 0, 0], { w: 8, h: 8, d: 8, bevel: 0.5 }), box('C', [34, 4, 0], { w: 8, h: 8, d: 8, bevel: 0.5, boolean: 'union', target: 'B' })],
  // glass sunk 2 px into an opaque box: a move, never a union
  glass_sink: [box('A', [0, 0, 0]), box('G', [0, 14, 0], { w: 8, h: 8, d: 8, glass: true, bevel: 0.5 })],
  // a rig child through its parent: no union (it must stay a part)
  rig_child_through: [box('body', [0, 0, 0]), box('arm', [0, 6, 0], { w: 48, h: 4, d: 4, bevel: 0.5, parent: 'body' })],
  // B wedged between A and C with a short way out upwards blocked by a lid
  wedged_lid: [box('A', [-12, 0, 0]), box('C', [12, 0, 0]), box('B', [0, 4, 0], { w: 12, h: 8, d: 8, bevel: 0.5 }), box('L', [0, 16, 0], { w: 48, h: 4, d: 16 })],
};

// ---------- third review (C:\dev-overflow\claude-tmp\p06-review3): corpus3.mjs and adv.mjs, ported as is ----------
const G3 = '#777777', D = '#333333', W = '#8a6a44', R = '#aa3333';
const box3 = (name, at, w, h, d, x = {}) => ({ type: 'box', name, w, h, d, at, color: G3, ...x });
const cyl3 = (name, at, r, h, x = {}) => ({ type: 'cylinder', name, r, h, at, segments: 12, color: G3, ...x });

const SUB3 = {
  bolt_sub: [cyl3('shank', [0, 0, 0], 0.6, 3, { bevel: 0.1 }), cyl3('head', [0, 3, 0], 1, 0.8)],
  chair_sub: [box3('seat', [0, 8, 0], 10, 1.5, 10, { bevel: 0.3, color: W }), box3('leg', [-4, 0, -4], 1.5, 8, 1.5, { color: W, array: { count: 2, step: [8, 0, 0] }, mirror: 'z' }), box3('back', [0, 9.5, -4.25], 10, 10, 1.5, { color: W, bevel: 0.3 })],
};

const M3 = {
  // ---------- weapons ----------
  rifle_basic: [
    box3('receiver', [0, 0, 0], 6, 8, 40, { color: D, bevel: 0.5 }),
    cyl3('barrel', [0, 4, 20], 1.2, 36, { rotate: [90, 0, 0], color: D }),
    box3('handguard', [0, 1, 28], 5, 6, 16, { bevel: 0.5 }),
    box3('stock', [0, -2, -28], 5, 7, 18, { rotate: [8, 0, 0], color: W, bevel: 0.5 }),
    box3('grip', [0, -7, -8], 4, 10, 5, { rotate: [-15, 0, 0], color: D, bevel: 0.5 }),
    box3('magazine', [0, -8, 6], 4, 14, 7, { rotate: [10, 0, 0], color: D, bevel: 0.5 }),
    box3('trigger_guard', [0, -4.5, -2], 1, 1, 7, { color: D }),
    box3('rail', [0, 8.5, 0], 3, 1, 30, { color: D }),
    cyl3('scope', [0, 12, 0], 2, 20, { rotate: [90, 0, 0], color: D }),
    box3('mount_f', [0, 10, 6], 2, 2.6, 2, { color: D }),
    box3('mount_r', [0, 10, -6], 2, 2.6, 2, { color: D }),
    box3('front_sight', [0, 6, 34], 1, 3, 1, { color: D }),
    box3('ejection_port', [3.05, 2, 4], 0.1, 2, 6, { color: '#111111' }),
    cyl3('muzzle', [0, 4, 40], 1.6, 4, { rotate: [90, 0, 0], color: D }),
  ],
  rifle_sockets: [
    box3('receiver', [0, 0, 0], 6, 8, 40, { color: D, bevel: 0.5 }),
    cyl3('barrel', [0, 4, 30], 1.2, 24, { rotate: [90, 0, 0], color: D }),
    box3('magazine', [0, -6, 6], 4, 14, 7, { color: D, bevel: 0.5, parent: 'receiver' }),
    box3('bolt', [0, 4, 0], 2, 2, 10, { color: '#999999', bevel: 0.2, parent: 'receiver' }),
    box3('grip', [0, -8, -10], 4, 10, 5, { rotate: [-15, 0, 0], color: D, bevel: 0.5 }),
  ],
  pistol: [
    box3('slide', [0, 6, 0], 3.2, 3.5, 20, { color: D, bevel: 0.3 }),
    box3('frame', [0, 3, 0], 3, 3, 19, { color: D, bevel: 0.3 }),
    box3('grip', [0, -3, -6], 3, 10, 5, { rotate: [-12, 0, 0], color: D, bevel: 0.3 }),
    cyl3('barrel', [0, 6.2, 9], 0.6, 3, { rotate: [90, 0, 0], color: '#222222' }),
    box3('trigger', [0, 0.8, 0], 0.6, 2, 0.6, { color: D }),
    box3('rear_sight', [0, 8.25, -9], 2, 1, 1, { color: D }),
  ],
  sword: [
    box3('blade', [0, 20, 0], 3, 40, 0.4, { color: '#cccccc', taper: 0.2 }),
    box3('guard', [0, 0, 0], 10, 1.5, 2, { color: '#aa8833', bevel: 0.3 }),
    cyl3('handle', [0, -10, 0], 0.9, 10, { color: W }),
    { type: 'revolve', name: 'pommel', profile: [[0, 0], [1.4, 0.4], [1.4, 1.6], [0, 2]], at: [0, -12, 0], color: '#aa8833' },
  ],
  revolver_cylinder: [
    box3('frame', [0, 0, 0], 3, 6, 14, { color: D, bevel: 0.3 }),
    cyl3('drum', [0, 3, 2], 3, 5, { rotate: [90, 0, 0], color: D, segments: 18 }),
    cyl3('chamber', [0, 5, 2], 0.7, 5.2, { rotate: [90, 0, 0], color: '#111111', array: { count: 6, rotate: [0, 0, 60], about: [0, 3, 2] } }),
    cyl3('barrel', [0, 4, 12], 0.8, 10, { rotate: [90, 0, 0], color: D }),
  ],
  // ---------- props ----------
  crate_handles: [
    box3('crate', [0, 0, 0], 32, 24, 24, { color: W, bevel: 1 }),
    box3('lid', [0, 24, 0], 33, 3, 25, { color: W, bevel: 0.5, parent: 'crate', pivot: [0, 0, -12.5] }),
    { type: 'tube', name: 'handle_l', path: [[-16, 14, -5], [-19, 14, -5], [-19, 14, 5], [-16, 14, 5]], r: 0.8, color: D },
    { type: 'tube', name: 'handle_r', path: [[16, 14, -5], [19, 14, -5], [19, 14, 5], [16, 14, 5]], r: 0.8, color: D },
    box3('latch', [-8, 22, 12.5], 3, 5, 1, { color: D, mirror: 'x' }),
    box3('band', [0, 6, 0], 33, 2, 25, { color: D, bevel: 0.25 }),
  ],
  barrel_prop: [
    cyl3('body', [0, 0, 0], 10, 28, { segments: 16, color: '#3a5a3a' }),
    { type: 'cylinder', name: 'hoop', r: 10.4, h: 1.5, at: [0, 4, 0], segments: 16, color: D, array: { count: 3, step: [0, 9, 0] } },
    cyl3('cap', [0, 28, 0], 3, 1, { color: D }),
  ],
  lamp_post: [
    cyl3('base', [0, 0, 0], 4, 2, { color: D }),
    cyl3('pole', [0, 2, 0], 0.8, 40, { color: D }),
    box3('arm', [4, 40, 0], 9, 1, 1, { color: D }),
    box3('lamp_housing', [8, 37, 0], 4, 3, 4, { color: D, bevel: 0.3 }),
    box3('lamp_glass', [8, 35.5, 0], 3, 1, 3, { glass: true, color: '#ffffcc' }),
    { type: 'light', name: 'bulb', at: [8, 35, 0], bulb: true },
  ],
  table_set: [
    box3('top', [0, 20, 0], 40, 2, 24, { color: W, bevel: 0.5 }),
    box3('leg', [-18, 0, -10], 2, 20, 2, { color: W, mirror: ['x', 'z'] }),
    box3('cup', [6, 22, 2], 3, 4, 3, { color: '#ffffff', bevel: 0.3 }),
    box3('book', [-8, 22, 0], 8, 1.5, 6, { color: R, bevel: 0.2 }),
    box3('book2', [-8, 23.5, 0], 7, 1.5, 6, { color: '#3344aa', bevel: 0.2, rotate: [0, 12, 0] }),
  ],
  shelf_unit: [
    box3('side', [-16, 0, 0], 1, 48, 12, { color: W, mirror: 'x' }),
    box3('board', [0, 0, 0], 31, 1, 12, { color: W, array: { count: 4, step: [0, 15.5, 0] } }),
    box3('back', [0, 0, -6.5], 33, 48, 1, { color: W }),
    box3('jar', [-8, 1, 0], 3, 4, 3, { color: '#88aa88', glass: true }),
    box3('box_a', [6, 16.5, 0], 6, 5, 6, { color: R, bevel: 0.3 }),
  ],
  // ---------- characters ----------
  character_limbs: [
    box3('torso', [0, 24, 0], 12, 16, 6, { bevel: 0.5, color: '#4466aa' }),
    box3('head', [0, 41, 0], 8, 8, 8, { bevel: 0.6, color: '#e0b090', parent: 'torso' }),
    cyl3('arm_l', [-8, 38, 0], 1.6, 14, { rotate: [0, 0, 180], color: '#4466aa', parent: 'torso', pivot: [0, 0, 0] }),
    cyl3('arm_r', [8, 38, 0], 1.6, 14, { rotate: [0, 0, 180], color: '#4466aa', parent: 'torso' }),
    box3('hand_l', [-8, 22, 0], 3, 3, 3, { color: '#e0b090', parent: 'arm_l' }),
    box3('hand_r', [8, 22, 0], 3, 3, 3, { color: '#e0b090', parent: 'arm_r' }),
    cyl3('leg_l', [-3, 0, 0], 2, 24, { color: '#333344', parent: 'torso' }),
    cyl3('leg_r', [3, 0, 0], 2, 24, { color: '#333344', parent: 'torso' }),
    box3('foot_l', [-3, 0, 1.5], 3.5, 2, 6, { color: '#222222', parent: 'leg_l' }),
    box3('foot_r', [3, 0, 1.5], 3.5, 2, 6, { color: '#222222', parent: 'leg_r' }),
  ],
  robot_mirrored: [
    box3('body', [0, 20, 0], 16, 16, 10, { bevel: 1 }),
    box3('shoulder', [9, 32, 0], 4, 4, 4, { bevel: 0.5, mirror: 'x' }),
    box3('upper_arm', [10, 24, 0], 3, 8, 3, { bevel: 0.3, mirror: 'x' }),
    box3('thigh', [4, 12, 0], 4, 8, 4, { bevel: 0.3, mirror: 'x' }),
    box3('shin', [4, 4, 0], 3.5, 8, 3.5, { bevel: 0.3, mirror: 'x' }),
    box3('eye', [3, 30, 5], 2, 2, 0.2, { color: '#ff0000', mirror: 'x' }),
    box3('antenna', [0, 36, 0], 0.5, 6, 0.5),
  ],
  creature_rot: [
    box3('body', [0, 10, 0], 20, 10, 10, { bevel: 1, color: '#556b2f' }),
    box3('neck', [12, 16, 0], 4, 10, 4, { rotate: [0, 0, -35], color: '#556b2f' }),
    box3('head', [17, 22, 0], 8, 6, 6, { rotate: [0, 0, -10], bevel: 0.5, color: '#556b2f' }),
    box3('leg', [-7, 0, 4], 3, 10, 3, { mirror: 'z', array: { count: 2, step: [14, 0, 0] }, color: '#556b2f' }),
    box3('tail', [-14, 14, 0], 12, 2, 2, { rotate: [0, 20, 25], color: '#556b2f' }),
  ],
  // ---------- ships ----------
  ship_small: [
    box3('fuselage', [0, 0, 0], 10, 8, 40, { bevel: 1 }),
    { type: 'wedge', name: 'nose', w: 10, h: 8, d: 10, at: [0, 0, 25], color: G3 },
    box3('wing', [14, 2, -4], 18, 1.5, 14, { rotate: [0, 0, -5], mirror: 'x', bevel: 0.25 }),
    cyl3('engine', [4, 4, -22], 2.5, 6, { rotate: [90, 0, 0], mirror: 'x', color: D }),
    box3('cockpit', [0, 8, 8], 6, 3, 10, { glass: true, color: '#88ccff', bevel: 0.5 }),
    box3('fin', [0, 8, -16], 1, 8, 8, { bevel: 0.2 }),
    cyl3('gun', [22, 1.5, 4], 0.5, 10, { rotate: [90, 0, 0], mirror: 'x', color: D }),
  ],
  ship_arrays: [
    box3('hull', [0, 0, 0], 20, 10, 60, { bevel: 1 }),
    box3('rib', [0, 0, -24], 22, 12, 2, { array: { count: 5, step: [0, 0, 12] }, bevel: 0.25 }),
    cyl3('thruster', [-6, 5, -32], 2, 4, { rotate: [90, 0, 0], array: { count: 3, step: [6, 0, 0] }, color: D }),
    box3('antenna', [0, 10, 20], 0.5, 6, 0.5),
    box3('panel', [0, 10, 0], 12, 0.05, 30, { color: '#555555' }),
  ],
  ship_hull_kit: [
    { type: 'hull', name: 'H', length: 96, width: 30, height: 14, color: G3 },
    { type: 'wing_panel', name: 'wing', at: [16, 0, -10], mirror: 'x', color: G3 },
    box3('pod', [0, 0, 0], 6, 6, 6, { bevel: 0.5, on_hull: { hull: 'H', t: 0.3, u: 0, lift: -1 } }),
    { type: 'landing_gear', name: 'gear', at: [0, -7, 10] },
  ],
  // ---------- interiors ----------
  room_props: [
    box3('floor', [0, -1, 0], 128, 2, 128, { color: '#666655' }),
    box3('wall_n', [0, 0, -64], 128, 64, 2, { color: '#bbbbaa' }),
    box3('wall_w', [-64, 0, 0], 2, 64, 128, { color: '#bbbbaa' }),
    box3('table', [0, 18, 0], 30, 2, 18, { color: W, bevel: 0.5 }),
    box3('table_leg', [-13, 0, -7], 2, 18, 2, { color: W, mirror: ['x', 'z'] }),
    { type: 'plane', name: 'rug', w: 60, h: 40, at: [0, 0, 0], facing: 'up', color: R },
    { type: 'plane', name: 'poster', w: 20, h: 28, at: [-20, 30, -63], color: '#224488' },
    { type: 'model', name: 'chair', model: 'chair_sub', at: [20, 0, 0] },
    { type: 'light', name: 'ceiling_light', at: [0, 60, 0] },
    box3('window', [30, 32, -63.5], 24, 16, 1, { glass: true, color: '#aaddff' }),
  ],
  room_corner_clutter: [
    box3('floor', [0, -1, 0], 96, 2, 96, { color: '#666655' }),
    box3('wall', [0, 0, -48], 96, 48, 2, { color: '#bbbbaa' }),
    box3('crate1', [-30, 0, -36], 16, 16, 16, { color: W, bevel: 0.5 }),
    box3('crate2', [-30, 16, -36], 16, 16, 16, { color: W, bevel: 0.5, rotate: [0, 17, 0] }),
    box3('crate3', [-14, 0, -36], 16, 16, 16, { color: W, bevel: 0.5 }),
    cyl3('drum', [10, 0, -38], 6, 18, { segments: 16, color: '#335533' }),
    box3('pipe_bracket', [30, 30, -46.5], 2, 2, 1, { color: D, array: { count: 3, step: [0, 8, 0] } }),
    { type: 'tube', name: 'pipe', from: [30, 26, -45], to: [30, 48, -45], r: 1, color: D },
  ],
  // ---------- transforms ----------
  rot37: [box3('base', [0, 0, 0], 24, 6, 24, { bevel: 0.5 }), box3('blade', [0, 6, 0], 30, 2, 4, { rotate: [0, 37, 0], bevel: 0.25 })],
  rot_skew: [box3('base', [0, 0, 0], 24, 6, 24, { bevel: 0.5 }), box3('strut', [8, 10, 0], 3, 14, 3, { rotate: [20, 33, -27], bevel: 0.25 })],
  scaled_nonuniform: [box3('a', [0, 0, 0], 16, 16, 16, { bevel: 1 }), box3('b', [0, 16, 0], 8, 8, 8, { scale: [2, 0.5, 1.5], bevel: 0.5 })],
  radial_spokes: [cyl3('hub', [0, 0, 0], 4, 4, { segments: 16 }), box3('spoke', [9, 2, 0], 12, 1.5, 1.5, { array: { count: 8, rotate: [0, 45, 0], about: [0, 0, 0] }, bevel: 0.2 }), { type: 'cylinder', name: 'rim', r: 16, h: 2, at: [0, 1, 0], segments: 24, color: G3 }],
  mirrored_far: [box3('core', [0, 0, 0], 10, 10, 10, { bevel: 0.5 }), box3('pod', [20, 0, 0], 6, 6, 6, { mirror: 'x', bevel: 0.5 }), box3('strut', [9, 4, 0], 8, 1, 1, { mirror: 'x' })],
  nested_twice: [box3('plate', [0, 0, 0], 20, 1, 20, { bevel: 0.2 }), { type: 'model', name: 'b1', model: 'bolt_sub', at: [-8, 1, -8] }, { type: 'model', name: 'b2', model: 'bolt_sub', at: [8, 0.5, 8] }, { type: 'model', name: 'b3', model: 'bolt_sub', at: [8, 3, -8] }],
  turn_cells: [box3('a', [0, 0, 0], 32, 8, 8, { bevel: 0.5 }), box3('b', [0, 0, 0], 32, 8, 8, { turn: 1, cell: [0, 0, 0], bevel: 0.5 })],
  pivot_rot: [box3('door_frame', [0, 0, 0], 20, 30, 2, { bevel: 0.25 }), box3('door', [0, 1, 1.5], 16, 26, 1, { rotate: [0, -30, 0], pivot: [-8, 0, 0], name: 'door', bevel: 0.2 })],
  // ---------- glass / thin / ratios / near-coincident ----------
  glass_cabinet: [box3('base', [0, 0, 0], 20, 4, 12, { color: W, bevel: 0.3 }), box3('glass_box', [0, 4, 0], 18, 16, 10, { glass: true, color: '#cceeff' }), box3('trophy', [0, 4, 0], 3, 6, 3, { color: '#ffcc00', bevel: 0.2 })],
  glass_through_wall: [box3('wall', [0, 0, 0], 40, 30, 2, { bevel: 0.25 }), box3('pane', [0, 10, 0], 14, 10, 3, { glass: true, color: '#aaddff' })],
  opacity_overlap: [box3('a', [0, 0, 0], 16, 16, 16, { bevel: 1 }), box3('ghost', [10, 4, 0], 10, 8, 8, { opacity: 0.5, color: '#88ff88' })],
  thin_plates: [box3('base', [0, 0, 0], 32, 4, 32, { bevel: 0.5 }), box3('foil', [0, 4, 0], 20, 0.02, 20, { color: '#ccaa33' }), box3('sheet', [0, 4.5, 0], 10, 0.05, 10, { color: R })],
  huge_ratio: [box3('ground', [0, -2, 0], 2000, 4, 2000, { color: '#556644' }), box3('pebble', [0, 0.5, 0], 0.5, 0.5, 0.5, { color: '#888888' }), box3('rock', [300, 0, 300], 20, 10, 20, { bevel: 1 })],
  tiny_gap: [box3('a', [0, 0, 0], 16, 16, 16, { bevel: 1 }), box3('b', [16.02, 0, 0], 16, 16, 16, { bevel: 1 })],
  near_coplanar: [box3('a', [0, 0, 0], 32, 8, 32, { bevel: 0 }), box3('trim', [0, 8.01, 0], 16, 0.5, 16, { bevel: 0, color: R }), box3('pad', [10, 0.005, 10], 8, 8.002, 8, { bevel: 0, color: D })],
  duplicate_parts: [box3('a', [0, 0, 0], 16, 16, 16, { bevel: 1 }), box3('a_copy', [0, 0, 0], 16, 16, 16, { bevel: 1 }), box3('top', [0, 16, 0], 8, 4, 8, { bevel: 0.5 })],
  // ---------- assorted weak-model habits ----------
  tower_stack: [box3('b0', [0, 0, 0], 24, 10, 24, { bevel: 0.5 }), box3('b1', [0, 9.5, 0], 20, 10, 20, { bevel: 0.5 }), box3('b2', [0, 19.5, 0], 16, 10, 16, { bevel: 0.5 }), box3('b3', [0, 30, 0], 12, 10, 12, { bevel: 0.5 }), cyl3('spire', [0, 39, 0], 1, 10)],
  fence: [box3('post', [-30, 0, 0], 2, 16, 2, { array: { count: 6, step: [12, 0, 0] }, bevel: 0.25 }), box3('rail', [0, 10, 0], 64, 1.5, 1, { bevel: 0.2 }), box3('rail_low', [0, 4, 0], 64, 1.5, 1, { bevel: 0.2 })],
  car_simple: [box3('body', [0, 4, 0], 20, 6, 40, { bevel: 1 }), box3('cabin', [0, 10, -2], 18, 6, 18, { bevel: 1 }), cyl3('wheel', [10, 3, 12], 3, 2, { rotate: [0, 0, 90], mirror: 'x', array: { count: 2, step: [0, 0, -24] }, color: '#111111' }), box3('bumper', [0, 4, 20.5], 20, 2, 1, { color: D })],
  lantern_rig: [box3('cap', [0, 10, 0], 6, 1, 6, { bevel: 0.2, color: D }), box3('glass', [0, 2, 0], 5, 8, 5, { glass: true, color: '#ffeeaa' }), box3('bottom', [0, 1, 0], 6, 1, 6, { bevel: 0.2, color: D }), { type: 'tube', name: 'ring', from: [0, 11, 0], to: [0, 14, 0], r: 0.4, color: D }],
  loft_blade: [{ type: 'loft', name: 'body', points: [[-4, 0], [4, 0], [4, 6], [-4, 6]], d: 30, scale_end: [0.4, 0.4], color: G3 }, box3('mount', [0, -1, 0], 4, 1, 4, { bevel: 0.2 })],
  revolve_vase: [{ type: 'revolve', name: 'vase', profile: [[0, 0], [5, 0], [7, 6], [4, 14], [5, 18], [0, 18]], segments: 20, color: '#aa6633' }, box3('stand', [0, -2, 0], 14, 2, 14, { bevel: 0.3 })],
  float_many: [box3('core', [0, 0, 0], 8, 8, 8, { bevel: 0.5 }), box3('o1', [12, 0, 0], 2, 2, 2), box3('o2', [-12, 0, 0], 2, 2, 2), box3('o3', [0, 12, 0], 2, 2, 2), box3('o4', [0, 0, 12], 2, 2, 2), box3('o5', [0, 0, -12], 2, 2, 2)],
  overlap_chain: [0, 1, 2, 3, 4, 5].map((k) => box3('seg' + k, [k * 7, 0, 0], 8, 8, 8, { bevel: 0.5 })),
  wedged_three: [box3('left', [-10, 0, 0], 8, 16, 8, { bevel: 0.5 }), box3('right', [10, 0, 0], 8, 16, 8, { bevel: 0.5 }), box3('middle', [0, 4, 0], 14, 6, 6, { bevel: 0.5 }), box3('base', [0, -2, 0], 30, 2, 10, { bevel: 0.3 })],
  socket_mag: [box3('receiver', [0, 0, 0], 6, 8, 30, { bevel: 0.5 }), box3('mag', [0, -6, 4], 4, 10, 6, { bevel: 0.4 })],
  clip_door: [box3('frame', [0, 0, 0], 24, 32, 3, { bevel: 0.3 }), box3('panel', [0, 2, 0.5], 18, 26, 2, { bevel: 0.2 })],
};

const EXTRA3 = {
  socket_mag: { sockets: { mag_well: { part: 'mag', at: [0, -4, 4] } } },
  clip_door: { clips: { open: { keys: [{ t: 0, parts: { panel: { rot: [0, 0, 0] } } }, { t: 1, parts: { panel: { rot: [0, -90, 0] } } }] } } },
};

/** adv.mjs: the reviewer's adversarial models (merge_overlap: the beam through a box with merge:true, H1). */
const ADV3 = {
  plane_through_box: [box('A', [0, 0, 0]), { type: 'plane', name: 'P', w: 32, h: 32, at: [0, -8, 0], color: '#f00' }],
  plane_double_through: [box('A', [0, 0, 0]), { type: 'plane', name: 'P', w: 32, h: 32, at: [0, -8, 0], color: '#f00', double_sided: true }],
  array_self: [box('base', [0, 0, 0], { w: 64, h: 4, d: 8 }), box('T', [-20, 4, 0], { w: 10, h: 4, d: 4, bevel: 0.5, array: { count: 5, step: [8, 0, 0] } })],
  mirror_self: [box('base', [0, 0, 0], { w: 32, h: 4, d: 8 }), box('M', [2, 4, 0], { w: 8, h: 4, d: 4, bevel: 0.5, mirror: 'x' })],
  intersect_bool: [box('A', [0, 0, 0]), { type: 'cylinder', name: 'C', r: 10, h: 20, at: [0, -2, 0], segments: 16, boolean: 'intersect', target: 'A', color: G }, box('B', [0, 16, 0], { w: 8, h: 8, d: 8 })],
  sliver_cut: [box('A', [0, 0, 0], { w: 32, h: 16, d: 32 }), box('cut', [0, 15.9, 0], { w: 40, h: 4, d: 40, boolean: 'subtract', target: 'A' }), box('B', [0, 16, 0], { w: 8, h: 8, d: 8 })],
  rot_near_coplanar: [box('A', [0, 0, 0], { w: 32, h: 8, d: 32, bevel: 0 }), box('P', [0, 8, 0], { w: 20, h: 0.5, d: 20, rotate: [1.5, 0, 0], bevel: 0, color: '#f00' })],
  zclose: [box('A', [0, 0, 0], { w: 32, h: 8, d: 32 }), box('P', [0, 8.04, 0], { w: 20, h: 1, d: 20, color: '#f00', bevel: 0.2 }), box('Q', [0, 0, 0], { w: 20, h: 8.04, d: 20, color: '#00f', bevel: 0 })],
  glass_coplanar: [box('A', [0, 0, 0], { w: 32, h: 8, d: 32 }), box('G', [0, 8, 0], { w: 20, h: 4, d: 20, glass: true, color: '#aaddff' })],
  tube_open_box: [box('A', [0, 0, 0], { w: 8, h: 8, d: 8 }), { type: 'tube', name: 'T', from: [0, 4, -20], to: [0, 4, 20], r: 3, caps: false, color: G }],
  hidden_inside_glass_less: [box('A', [0, 0, 0], { w: 40, h: 40, d: 40 }), box('core', [0, 10, 0], { w: 10, h: 10, d: 10, color: '#f00', bevel: 0.5 })],
  merge_overlap: { parts: [box('A', [0, 0, 0]), box('B', [0, 6, 0], { w: 48, h: 4, d: 4, bevel: 0.5 })], extra: { merge: true } },
};

/** Models the third review's models place (type:"model"): create these first. */
export const SUBMODELS3 = SUB3;
/** The third review's corpus: {name: parts | {parts, extra}} (extra = definition fields: sockets, clips, merge). */
export const REVIEW3 = {
  ...Object.fromEntries(Object.entries(M3).map(([n, p]) => [n, EXTRA3[n] ? { parts: p, extra: EXTRA3[n] } : p])),
  ...ADV3,
};

// ---------- the fourth review's corpus (corpus4.mjs): rig parts, arrays, intended floating ----------
const S4 = '#cccccc';
/** Models the fourth review's models place (type:"model"): create these first. */
export const SUBMODELS4 = {
  screw4: [cyl3('shaft', [0, 0, 0], 0.5, 2.5, { bevel: 0.1 }), cyl3('cap', [0, 2.4, 0], 0.9, 0.6)],
  bracket4: [box3('plate', [0, 0, 0], 6, 1, 6, { bevel: 0.2 }), { type: 'model', name: 's1', model: 'screw4', at: [-2, 0.2, -2] }, { type: 'model', name: 's2', model: 'screw4', at: [2, 0.2, 2] }],
};
const M4 = {
  // 1. SMG: straight magazine seated 3 px deep, bolt (rig child) inside, barrel inserted 4 px, charging
  // handle clip-animated through the receiver side, suppressor grazing the barrel tip 0.2 px, stock socket
  smg: [
    box3('receiver', [0, 0, 0], 6, 8, 30, { color: D, bevel: 0.5 }),
    box3('magazine', [0, -11, 6], 3.5, 14, 6, { color: D, bevel: 0.4 }),
    box3('bolt', [0, 4, -2], 2, 2, 12, { color: S4, bevel: 0.2, parent: 'receiver' }),
    cyl3('barrel', [0, 4.5, 15], 1.1, 20, { rotate: [90, 0, 0], color: D }),
    box3('charging_handle', [2.5, 5, -6], 4, 1.2, 1.2, { color: S4, bevel: 0.15 }),
    cyl3('suppressor', [0, 4.5, 26.8], 1.8, 8, { rotate: [90, 0, 0], color: '#222222' }),
    box3('grip', [0, -9, -9], 3.5, 10, 4.5, { rotate: [-18, 0, 0], color: D, bevel: 0.4 }),
    box3('stock', [0, 1, -21], 4, 6, 12, { color: W, bevel: 0.5 }),
    box3('sight', [0, 7.9, -8], 1.5, 2, 3, { color: D, bevel: 0.2 }),
  ],
  // 2. crate with bands wrapping it (array of 2) and handles sunk 0.3 px into the sides (mirrored)
  crate_banded: [
    box3('crate', [0, 0, 0], 20, 20, 20, { color: W, bevel: 0.6 }),
    box3('band', [0, 3, 0], 20.6, 2, 20.6, { color: D, bevel: 0.2, array: { count: 2, step: [0, 12, 0] } }),
    box3('handle', [10.7, 9, 0], 1.6, 2, 8, { color: D, bevel: 0.2, mirror: 'x' }),
    box3('lid', [0, 20, 0], 20, 2, 20, { color: W, bevel: 0.4 }),
  ],
  // 3. door: frame, clip-animated panel inside the opening, hinges (array of 3) half in frame half in door
  door_hinges: [
    box3('frame_l', [-11, 0, 0], 2, 34, 4, { color: W, bevel: 0.3 }),
    box3('frame_r', [11, 0, 0], 2, 34, 4, { color: W, bevel: 0.3 }),
    box3('frame_top', [0, 34, 0], 24, 2, 4, { color: W, bevel: 0.3 }),
    box3('panel', [0, 0.5, 0], 19.8, 33, 2, { color: '#996633', bevel: 0.2 }),
    cyl3('hinge', [-10, 4, 1.2], 0.7, 3, { color: S4, array: { count: 3, step: [0, 12, 0] } }),
    box3('knob', [8, 16, 1.3], 1, 1, 1, { color: S4, bevel: 0.1 }),
  ],
  // 4. character: parented limbs overlapping their sockets; belt flush with torso front (coplanar)
  character: [
    box3('pelvis', [0, 20, 0], 8, 4, 4, { color: '#333344', bevel: 0.4 }),
    box3('torso', [0, 23.5, 0], 9, 11, 5, { color: '#4466aa', bevel: 0.5 }),
    box3('head', [0, 34, 0], 6, 6, 6, { color: '#e0b090', bevel: 0.6, parent: 'torso' }),
    box3('arm_l', [-6, 24, 0], 2.5, 10, 2.5, { color: '#4466aa', bevel: 0.3, parent: 'torso', pivot: [0, 10, 0], rotate: [0, 0, -8] }),
    box3('arm_r', [6, 24, 0], 2.5, 10, 2.5, { color: '#4466aa', bevel: 0.3, parent: 'torso', pivot: [0, 10, 0], rotate: [0, 0, 8] }),
    box3('leg_l', [-2, 0, 0], 3, 21, 3, { color: '#333344', bevel: 0.3, parent: 'pelvis' }),
    box3('leg_r', [2.2, 0, 0], 3, 21, 3, { color: '#333344', bevel: 0.3, parent: 'pelvis' }),
    box3('belt', [0, 23.5, 0.5], 9.2, 1.5, 4, { color: '#553311', bevel: 0 }),
    box3('badge', [2, 30, 2.5], 1.5, 1.5, 0.4, { color: '#ffcc00' }),
  ],
  // 5. ship with arrayed ribs passing round the hull (hull through 8 rib rings) and antennas (array of
  // 5) where only the first two sink into the dome
  ship_ribs: [
    box3('hull', [0, 0, 0], 20, 10, 60, { color: G3, bevel: 1 }),
    box3('rib', [0, -0.5, -24], 21, 11, 1, { color: D, bevel: 0.2, array: { count: 7, step: [0, 0, 8] } }),
    { type: 'revolve', name: 'dome', profile: [[0, 0], [5, 0], [4.33, 2.5], [2.5, 4.33], [0, 5]], segments: 16, at: [0, 10, 10], color: '#88aacc' },
    box3('antenna', [-0.5, 13.5, 10], 0.6, 6, 0.6, { color: S4, array: { count: 5, step: [2.5, 0, 0] } }),
    box3('fin', [0, 10, -26], 1.5, 8, 6, { color: G3, bevel: 0.3 }),
  ],
  // 6. deliberately floating: an orb with floating rune stones around it (some emissive)
  floating_orb: [
    box3('pedestal', [0, 0, 0], 10, 6, 10, { color: '#555566', bevel: 0.5 }),
    { type: 'revolve', name: 'orb', profile: [[0, 0], [2.6, 1.5], [3, 3], [2.6, 4.5], [0, 6]], segments: 16, at: [0, 7, 0], color: '#66ccff' },
    box3('rune', [6, 10, 0], 1.5, 2.5, 0.6, { color: '#aaccff', bevel: 0.1, array: { count: 4, rotate: [0, 90, 0], about: [0, 0, 0] } }),
    box3('spark', [0, 16, 0], 0.8, 0.8, 0.8, { color: '#ffffaa', emissive: '#ffffaa' }),
  ],
  // 7. odd rotations: struts clipping a base and each other
  odd_rot: [
    box3('base', [0, 0, 0], 24, 4, 24, { color: G3, bevel: 0.5 }),
    box3('strut_a', [5, 6, 3], 3, 14, 3, { rotate: [23, 41, -17], color: D, bevel: 0.3 }),
    box3('strut_b', [-6, 5, -4], 2.5, 12, 2.5, { rotate: [-31, 12, 29], color: D, bevel: 0.3 }),
    box3('beam', [0, 12, 0], 22, 2, 2, { rotate: [0, 37, 9], color: R, bevel: 0.25 }),
  ],
  // 8. nested models: a bracket (itself with nested screws) placed on a slab, one sunk 0.5 px
  nested: [
    box3('slab', [0, 0, 0], 24, 2, 12, { color: G3, bevel: 0.3 }),
    { type: 'model', name: 'br1', model: 'bracket4', at: [-6, 2, 0] },
    { type: 'model', name: 'br2', model: 'bracket4', at: [6, 1.5, 0] },
  ],
  // 9. fence: posts (array of 6) where only the first two sink into a rock
  fence_rock: [
    box3('ground', [0, -2, 0], 80, 2, 12, { color: '#556644' }),
    box3('post', [-30, 0, 0], 2, 14, 2, { array: { count: 6, step: [12, 0, 0] }, color: W, bevel: 0.25 }),
    box3('rock', [-24, 0, 0], 11, 6, 6, { color: '#777766', bevel: 1 }),
    box3('rail', [0, 10, 1.4], 64, 1.5, 0.8, { color: W, bevel: 0.2 }),
  ],
  // 10. socketed magazine flush (coplanar) with the receiver bottom, clip-animated panel flush with its frame front
  zf_socket: [
    box3('receiver', [0, 0, 0], 6, 8, 30, { color: D, bevel: 0 }),
    box3('mag', [0, -10, 5], 6, 10, 6, { color: D, bevel: 0 }),
    box3('frame', [0, 0, 20], 24, 32, 3, { color: W, bevel: 0 }),
    box3('panel', [0, 2, 20.5], 18, 26, 2, { color: '#996633', bevel: 0 }),
  ],
  // 11. merge:true with a beam through a block and a graze (H1: judge the built geometry)
  merged_bits: [
    box3('block', [0, 0, 0], 16, 16, 16, { bevel: 0.5 }),
    box3('beam', [0, 6, 0], 40, 3, 3, { bevel: 0.3 }),
    box3('cap', [0, 15.8, 0], 6, 2, 6, { bevel: 0.3 }),
  ],
  // 12. mirrored wings grazing the fuselage, engine pods (mirror) sunk into wing
  plane_wings: [
    box3('fuselage', [0, 0, 0], 6, 6, 40, { bevel: 1 }),
    box3('wing', [10.8, 2, 0], 16, 1, 10, { mirror: 'x', bevel: 0.25 }),
    cyl3('pod', [12, 0.4, 2], 1.5, 8, { rotate: [90, 0, 0], mirror: 'x' }),
    box3('tail', [0, 6, -18], 1, 6, 4, { bevel: 0.2 }),
  ],
  // 13. (5b) a static prop whose parts all have a parent and nothing articulates them (grouping, not
  // rigging): judged normally, the handle's gap and the crate's graze get fixes
  static_cart: [
    box3('deck', [0, 4, 0], 20, 2, 12, { bevel: 0.3 }),
    box3('handle', [-10.9, 6, 0], 1, 8, 1, { bevel: 0.2, parent: 'deck' }),
    box3('crate', [0, 5.6, 0], 8, 6, 8, { bevel: 0.3, parent: 'deck' }),
  ],
  // 14. (5b) a character before its clips: pivots on the limbs, no clips or poses; protected (the
  // arm's gap is held by its parent, the head graze is a joint; nothing on arm, head or torso moves)
  posed_rig: [
    box3('torso', [0, 10, 0], 8, 10, 4, { bevel: 0.4 }),
    box3('arm', [-5.4, 10, 0], 2, 9, 2, { bevel: 0.2, parent: 'torso', pivot: [0, 9, 0] }),
    box3('head', [0, 19.6, 0], 5, 5, 5, { bevel: 0.4, parent: 'torso', pivot: [0, 0, 0] }),
  ],
};
const EXTRA4 = {
  smg: { sockets: { stock_mount: { part: 'stock', at: [0, 4, -15] } }, clips: { cock: { keys: [{ t: 0, parts: { charging_handle: { at: [0, 0, 0] } } }, { t: 0.5, parts: { charging_handle: { at: [0, 0, -4] } } }] } } },
  door_hinges: { clips: { open: { keys: [{ t: 0, parts: { panel: { rot: [0, 0, 0] } } }, { t: 1, parts: { panel: { rot: [0, -90, 0] } } }] } } },
  character: { sockets: { hand_r: { part: 'arm_r', at: [0, 0, 0] } } },
  zf_socket: { sockets: { mag_well: { part: 'mag', at: [0, 0, 0] } }, clips: { open: { keys: [{ t: 0, parts: { panel: { rot: [0, 0, 0] } } }, { t: 1, parts: { panel: { rot: [0, -90, 0] } } }] } } },
  merged_bits: { merge: true },
};
/**
 * The fourth review's corpus. ship_ribs: a bevel on the arrayed antennas makes copy 2's gap grow
 * (the judge matches issues per copy: the label_judge mutant lets it through).
 */
export const REVIEW4 = Object.fromEntries(Object.entries(M4).map(([n, p]) => [n, EXTRA4[n] ? { parts: p, extra: EXTRA4[n] } : p]));

/**
 * The expected outcome of every corpus model after the fix loop (critique3d-run.js): the final
 * verdict, at most `rounds` rounds, at least `cmds` verified commands applied, and the largest move of a
 * part's centre as a share of its size (`move`, default 0.25; a floating fix may close a gap up to the
 * part's size). A model that ends with advice says so in its verdict (the critique stops there).
 */
export const EXPECT = {
  contained: { verdict: 'pass', rounds: 1, cmds: 1 },
  nicking: { verdict: 'pass', rounds: 1, cmds: 1 },
  mirrored: { verdict: 'pass', rounds: 1, cmds: 1 },
  arrayed: { verdict: 'pass', rounds: 1, cmds: 1 },
  array_inside: { verdict: 'pass', rounds: 1, cmds: 1 },
  beam_through: { verdict: 'pass', rounds: 1, cmds: 1 },
  plane_flush: { verdict: 'pass', rounds: 1, cmds: 1 },
  cut_pin: { verdict: 'fail', rounds: 0, cmds: 0 },
  parented: { verdict: 'pass', rounds: 1, cmds: 1 }, // 5b: a bare parent link is grouping: the lid 0.5 px off its box is a normal floating issue, closed by a move
  tube_through: { verdict: 'fail', rounds: 0, cmds: 0 },
  rims: { verdict: 'pass', rounds: 1, cmds: 1 },
  combined: { verdict: 'pass', rounds: 4, cmds: 4 },
  three_overlap: { verdict: 'pass', rounds: 2, cmds: 2 },
  bridge_two: { verdict: 'pass', rounds: 1, cmds: 1 },
  wedged_corner: { verdict: 'pass', rounds: 2, cmds: 2 },
  rot15: { verdict: 'pass', rounds: 1, cmds: 1 },
  rot45: { verdict: 'pass', rounds: 1, cmds: 1 },
  rot77: { verdict: 'pass', rounds: 1, cmds: 1 },
  scaled: { verdict: 'pass', rounds: 1, cmds: 1 },
  pivot: { verdict: 'pass', rounds: 0, cmds: 0 }, // 5b: B turns on a pivot of its own (rig-bound): seated in A, kept separate (info)
  turn: { verdict: 'pass', rounds: 0, cmds: 0 },
  cell: { verdict: 'pass', rounds: 1, cmds: 1 },
  mirror_body_self: { verdict: 'pass', rounds: 2, cmds: 2 },
  radial_one_hit: { verdict: 'pass', rounds: 2, cmds: 2 },
  nested_model: { verdict: 'pass', rounds: 1, cmds: 1 },
  bool_target_mirrored: { verdict: 'pass', rounds: 0, cmds: 0 },
  cutter_union_plus: { verdict: 'pass', rounds: 0, cmds: 0 },
  identical: { verdict: 'pass', rounds: 1, cmds: 1 },
  tiny_in_huge: { verdict: 'pass', rounds: 1, cmds: 1 },
  x_cross: { verdict: 'pass', rounds: 1, cmds: 1 },
  plate_stack: { verdict: 'pass', rounds: 0, cmds: 0 },
  decals_lights: { verdict: 'pass', rounds: 1, cmds: 1 },
  hull_on_hull: { verdict: 'fail', rounds: 0, cmds: 0 },
  gear_overlap: { verdict: 'fail', rounds: 0, cmds: 0 },
  door_overlap: { verdict: 'pass', rounds: 0, cmds: 0 },
  rims_mixed: { verdict: 'needs_work', rounds: 1, cmds: 1 }, // P0.1 thresholds: the remaining sharp rim is a warning (was an error at the 3 m view)
  glass_in_opaque: { verdict: 'needs_work', rounds: 0, cmds: 0 },
  glass_through: { verdict: 'needs_work', rounds: 0, cmds: 0 },
  red_through: { verdict: 'pass', rounds: 1, cmds: 1 },
  floating_cluster_overlap: { verdict: 'fail', rounds: 1, cmds: 1 },
  array_one_hits: { verdict: 'pass', rounds: 1, cmds: 1 },
  mirror_floating_and_zfight: { verdict: 'pass', rounds: 1, cmds: 1 },
  sharp_unbevelled: { verdict: 'pass', rounds: 2, cmds: 2 },
  overlap_3px: { verdict: 'pass', rounds: 1, cmds: 1 },
  chain4: { verdict: 'pass', rounds: 3, cmds: 3 },
  hub4: { verdict: 'pass', rounds: 4, cmds: 4 },
  nested_arrays: { verdict: 'pass', rounds: 1, cmds: 1 },
  mirrored_assembly: { verdict: 'pass', rounds: 0, cmds: 0 },
  tower_gap: { verdict: 'pass', rounds: 1, cmds: 1 },
  gear_gap: { verdict: 'pass', rounds: 1, cmds: 1 },
  on_hull_float: { verdict: 'fail', rounds: 1, cmds: 1 },
  radial_float: { verdict: 'fail', rounds: 1, cmds: 1 }, // ends with advice: the floating radial ring is never snapped in (its at is the ring radius: a resize)
  union_stranded: { verdict: 'fail', rounds: 0, cmds: 0 },
  glass_sink: { verdict: 'needs_work', rounds: 0, cmds: 0 },
  rig_child_through: { verdict: 'pass', rounds: 1, cmds: 1 }, // 5b: the arm only has a parent link (grouping): judged normally, fixed in one round
  wedged_lid: { verdict: 'pass', rounds: 2, cmds: 2 },
  rifle_basic: { verdict: 'pass', rounds: 15, cmds: 15, move: 0.4 }, // the floating scope group closes its gaps link by link: the mounts move 1 px (38% of their 2.6 px)
  rifle_sockets: { verdict: 'pass', rounds: 5, cmds: 5, move: 0.45 }, // the barrel floats 10 px off the receiver along its own axis: closed by a floating fix (42% of its 24 px); 5b: the bare-parented parts are joined or moved normally (5 rounds)
  pistol: { verdict: 'pass', rounds: 6, cmds: 6 },
  sword: { verdict: 'fail', rounds: 4, cmds: 4, move: 0.5 }, // review 6 M1: the blade is the smaller group (volume): it moves 18.5 px (46% of its size) down to the guard, which closes the gap the old body choice could not
  revolver_cylinder: { verdict: 'pass', rounds: 3, cmds: 3, move: 0.5 }, // the barrel floats 4.8 px in front of the frame along its axis: closed by a floating fix
  crate_handles: { verdict: 'fail', rounds: 3, cmds: 3 }, // ends with advice: the latch clips the lid, which turns on a pivot of its own (rig-bound): a clip is never moved and nothing is joined into a rig-bound part
  barrel_prop: { verdict: 'fail', rounds: 2, cmds: 2 },
  lamp_post: { verdict: 'pass', rounds: 6, cmds: 6 },
  table_set: { verdict: 'pass', rounds: 2, cmds: 2 },
  shelf_unit: { verdict: 'pass', rounds: 4, cmds: 4 }, // review 6 L2: the see-through jar flush on its board is an overlay (no z-fight fix needed)
  character_limbs: { verdict: 'needs_work', rounds: 10, cmds: 10 }, // ends with advice: arm_l (own pivot) and its hand stay as they are; the bare-parented limbs are judged and fixed normally (5b); the arm cylinders stay sharp (a chamfered revolve would retype them)
  robot_mirrored: { verdict: 'pass', rounds: 2, cmds: 2 },
  creature_rot: { verdict: 'needs_work', rounds: 4, cmds: 4 },
  ship_small: { verdict: 'needs_work', rounds: 4, cmds: 4 }, // review 6 L2: the see-through cockpit flush on the fuselage is an overlay
  ship_arrays: { verdict: 'pass', rounds: 3, cmds: 3 },
  ship_hull_kit: { verdict: 'fail', rounds: 1, cmds: 1 },
  room_props: { verdict: 'needs_work', rounds: 8, cmds: 8 }, // P0.1 thresholds: the sharp edges are cleared; ends with advice on an overlap
  room_corner_clutter: { verdict: 'fail', rounds: 3, cmds: 3 },
  rot37: { verdict: 'pass', rounds: 0, cmds: 0 },
  rot_skew: { verdict: 'pass', rounds: 1, cmds: 1 },
  scaled_nonuniform: { verdict: 'needs_work', rounds: 0, cmds: 0 }, // P0.1 thresholds: the sharp part is a warning at the 5 m view
  radial_spokes: { verdict: 'needs_work', rounds: 2, cmds: 2 }, // P0.1 thresholds (prop: crease 35 deg, 3 mm bevel, 5 m view): the sharp edges clear in 2 rounds; ends with advice on a spoke overlap
  mirrored_far: { verdict: 'pass', rounds: 2, cmds: 2 },
  nested_twice: { verdict: 'needs_work', rounds: 2, cmds: 2 },
  turn_cells: { verdict: 'pass', rounds: 1, cmds: 1 },
  pivot_rot: { verdict: 'pass', rounds: 0, cmds: 0 }, // 5b: the door turns on a pivot of its own (rig-bound): its contact with the frame is kept (info)
  glass_cabinet: { verdict: 'pass', rounds: 1, cmds: 1 }, // review 6 L2: the glass box flush on the base is an overlay
  glass_through_wall: { verdict: 'needs_work', rounds: 1, cmds: 1 },
  opacity_overlap: { verdict: 'needs_work', rounds: 1, cmds: 1 },
  thin_plates: { verdict: 'pass', rounds: 2, cmds: 2 },
  huge_ratio: { verdict: 'pass', rounds: 1, cmds: 1 },
  tiny_gap: { verdict: 'pass', rounds: 0, cmds: 0 },
  near_coplanar: { verdict: 'pass', rounds: 3, cmds: 3 },
  duplicate_parts: { verdict: 'pass', rounds: 1, cmds: 1 },
  tower_stack: { verdict: 'pass', rounds: 4, cmds: 4 },
  fence: { verdict: 'pass', rounds: 1, cmds: 1 },
  car_simple: { verdict: 'pass', rounds: 3, cmds: 3 },
  lantern_rig: { verdict: 'needs_work', rounds: 1, cmds: 1 }, // review 6 L2: the glass flush between cap and bottom is an overlay
  loft_blade: { verdict: 'fail', rounds: 0, cmds: 0 },
  revolve_vase: { verdict: 'pass', rounds: 2, cmds: 2 },
  float_many: { verdict: 'fail', rounds: 5, cmds: 5 },
  overlap_chain: { verdict: 'pass', rounds: 5, cmds: 5 },
  wedged_three: { verdict: 'pass', rounds: 3, cmds: 3 },
  socket_mag: { verdict: 'pass', rounds: 0, cmds: 0 },
  clip_door: { verdict: 'pass', rounds: 1, cmds: 1 },
  plane_through_box: { verdict: 'needs_work', rounds: 0, cmds: 0 },
  plane_double_through: { verdict: 'fail', rounds: 0, cmds: 0 },
  array_self: { verdict: 'needs_work', rounds: 1, cmds: 1 },
  mirror_self: { verdict: 'pass', rounds: 2, cmds: 2 },
  intersect_bool: { verdict: 'pass', rounds: 0, cmds: 0 },
  sliver_cut: { verdict: 'pass', rounds: 0, cmds: 0 },
  rot_near_coplanar: { verdict: 'pass', rounds: 2, cmds: 2 },
  zclose: { verdict: 'pass', rounds: 1, cmds: 1 },
  glass_coplanar: { verdict: 'pass', rounds: 1, cmds: 1 }, // review 6 L2: the glass box flush on A is an overlay
  tube_open_box: { verdict: 'fail', rounds: 0, cmds: 0 },
  hidden_inside_glass_less: { verdict: 'pass', rounds: 1, cmds: 1 },
  merge_overlap: { verdict: 'pass', rounds: 1, cmds: 1 },
  smg: { verdict: 'pass', rounds: 6, cmds: 6 }, // 5b: the bolt only has a parent link: joined normally; the clip-animated charging handle and the bolt form a joint (info)
  crate_banded: { verdict: 'pass', rounds: 2, cmds: 2 },
  door_hinges: { verdict: 'pass', rounds: 3, cmds: 3 }, // 5b: the static hinges are joined into the static frame; the clip-animated panel is never touched
  character: { verdict: 'needs_work', rounds: 3, cmds: 3 }, // ends with advice: the belt clips the pelvis (5b: static, but legs hang on it, so it is never joined); the pivoted arms and the torso that carries them never move
  ship_ribs: { verdict: 'fail', rounds: 2, cmds: 2 }, // ends with advice: the antenna bevel would grow copy 2's gap 9.8% (judged per copy): refused
  floating_orb: { verdict: 'fail', rounds: 2, cmds: 2 },
  odd_rot: { verdict: 'fail', rounds: 1, cmds: 1 },
  nested: { verdict: 'needs_work', rounds: 1, cmds: 1 },
  fence_rock: { verdict: 'pass', rounds: 2, cmds: 2 },
  zf_socket: { verdict: 'fail', rounds: 4, cmds: 4 },
  merged_bits: { verdict: 'pass', rounds: 2, cmds: 2 },
  plane_wings: { verdict: 'pass', rounds: 2, cmds: 2 },
  static_cart: { verdict: 'pass', rounds: 3, cmds: 3 }, // 5b: every part has a parent and nothing articulates: judged and fixed normally
  posed_rig: { verdict: 'pass', rounds: 0, cmds: 0 }, // 5b: pivots, no clips yet: protected (the arm gap is held by its parent, the head graze is a joint)
};
/** How many models of each corpus reach pass (at least). */
export const EXPECT_PASSES = { first: 44, third: 36, fourth: 8 };
