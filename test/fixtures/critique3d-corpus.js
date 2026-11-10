// art_asset critique convergence corpus (test/critique3d.test.js): small smooth-style models (prop
// class, px units), each with one kind of problem, plus one model combining four. Applying the top
// issue's fix as written must reach zero warnings and errors within four rounds. Boxes carry a bevel
// so only the problem under test is reported.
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
