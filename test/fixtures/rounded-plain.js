// Plain-point definitions (only [x,y] pairs, none of the path2d options) for every part type that
// P1.3 touches. Their exported .glb must be byte-identical to the base commit (next/3d before P1.3):
// test/rounded3d.test.js compares the sha256 of each export with the digests recorded below,
// computed by test/fixtures/rounded-digest.mjs run against `git archive next/3d` (see that file).
const SQ = [[0, 0], [24, 0], [24, 12], [0, 12]];
const L = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]];
const SUPP = [[0, 0], [6, 0], [6, 6], [8, 8], [8, 30], [5, 32], [0, 32]];
const RECT = [[-4, -3], [4, -3], [4, 3], [-4, 3]];

export const PLAIN_DEFS = {
  shape_xy: [{ type: 'shape', points: SQ, d: 6 }],
  shape_xz: [{ type: 'shape', plane: 'xz', points: L, d: 5, texture: '#8a8f99' }],
  shape_zy: [{ type: 'shape', plane: 'zy', points: [[0, 0], [30, 0], [26, 8], [4, 10]], d: 7 }],
  shape_loft: [{ type: 'shape', points: SQ, d: 20, scale_end: [0.5, 0.25], shift_end: [2, 1] }],
  shape_loft_about: [{ type: 'shape', points: L, d: 12, scale_end: 0.6, about: [4, 4], texture: '#b0a090' }],
  loft: [{ type: 'loft', points: SQ, d: 16 }],
  loft_zy: [{ type: 'loft', plane: 'zy', points: [[0, 0], [32, 0], [32, 8], [0, 8]], d: 16, scale_end: [1, 0.5] }],
  revolve: [{ type: 'revolve', profile: SUPP, segments: 12 }],
  revolve_arc: [{ type: 'revolve', profile: [[0, 0], [10, 0], [10, 14], [4, 20], [4, 28]], arc: 140, segments: 8, smooth: false }],
  revolve_inside: [{ type: 'revolve', profile: [[6, 0], [8, 0], [8, 20], [6, 20]], inside: true, segments: 10 }],
  dome: [{ type: 'dome', r: 10, rings: 5, segments: 14 }],
  tube_profile: [{ type: 'tube', path: [[0, 0, 0], [0, 0, 30], [16, 0, 40]], profile: RECT, texture: '#7d838d' }],
  sweep_profile_catmull: [{ type: 'sweep', path: [[0, 0, 0], [0, 10, 20], [0, 0, 40]], curve: 'catmull', segments: 5, profile: [[-3, 0], [0, 4], [3, 0], [0, -2]], twist: 20 }],
  tube_circle: [{ type: 'tube', path: [[0, 0, 0], [0, 12, 0], [10, 20, 4]], r: 2, sides: 10 }],
  tube_cable: [{ type: 'tube', from: [0, 40, 0], to: [64, 40, 0], sag: 10, r: 0.5, sides: 4 }],
};

/** sha256 of the exported .glb per definition, computed on the base commit (next/3d, cced28e). */
export const PLAIN_DIGESTS = {
  shape_xy: '16f6a4be484c0cfd4f909bd3889a87c22d09c90461f0ca75bc66f213929113a7',
  shape_xz: 'caac9ee4e727068b85d309061ef692efd1f8bfdb6cb564dbf31e7821d1655af5',
  shape_zy: 'dabeec1a550f513a8b627675bb04cc24442685cf593e6a1afe94c8579dff6392',
  shape_loft: 'b78241d3ad17992a67216a42c5771bbe5cd73325db3fd2d8bea5e7c693c0d690',
  shape_loft_about: 'c386125b90a9b1e825646af8afbcc8080c2197e0b1c4fe11abc7943c86ae4137',
  loft: '2481840ede21ba2fe7f4ce99b3cb175c1ec097084db835111d0dfa44610546ed',
  loft_zy: 'a3e49b7dc8e62b294d1f45f5a24b9d1737e1df7f5ea76bc105a669547f6adfa8',
  revolve: 'b6fcc09cc61f8e28a11b48b67386a6c8004a28ac18aaec0ad45b278d4a0c44ed',
  revolve_arc: '433cb8e48e7c086a1792ef4a041bf05136db34996a0752d0acfde6940d056300',
  revolve_inside: '835e350e4db93d0534e8c04eb6a30556cded9e4c8425788bed9cc97456a94094',
  dome: '70914b064566a4a109107daed4412d7d8a259dda8bec042fa0941340c8b44c79',
  tube_profile: '93f00df9f2a77751e15c75c816791fe134bdc501c5802429ed21bfdf152453d1',
  sweep_profile_catmull: 'a998d5d7d85f39fcd7222bcd065c2fe1847d3e05dc3a68b3d3d4334fee3711b7',
  tube_circle: '217f1fa1e25fe32ef837e16c07715bfd236754e0a6295399fa1a4edfb7976bbd',
  tube_cable: 'f0222f3a9718994a7fdeff60426527f6470967fc9778d6553e8476ec45b48938',
};
