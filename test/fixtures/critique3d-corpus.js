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
