// Neutral made-up figure pieces for the Z2 checks: a faceted head with a carved face, a hand on a forearm, two arms
// (one with a muscle profile, one plain). Metres.
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A faceted head: front + side outlines and an angular top section, carved eye sockets, a brow, a nose, a mouth line. */
export function headBp(extra = {}) {
  return {
    units: 'm',
    materials: { skin: '#b8917a', cavity: '#3a2e2a', eye: '#e4e2da', brow: '#a17e69' },
    views: {
      front: { paths: [
        { id: 'head', pts: [[-0.05, 1.5], [0.05, 1.5], [0.078, 1.56], [0.085, 1.66], [0.07, 1.74], [0.03, 1.77], [-0.03, 1.77], [-0.07, 1.74], [-0.085, 1.66], [-0.078, 1.56]], depth: 0.2, material: 'skin' },
        { id: 'neck', pts: box(-0.045, 1.42, 0.045, 1.52), depth: 0.1, material: 'skin' },
        { id: 'socket_l', on: 'head', carve: true, op: 'cut', pts: [[0.018, 1.632], [0.058, 1.636], [0.062, 1.652], [0.02, 1.656]], depth: [0, 0.3], sink: 0.01, chamfer: 0.004 },
        { id: 'socket_r', on: 'head', carve: true, op: 'cut', pts: [[-0.058, 1.636], [-0.018, 1.632], [-0.02, 1.656], [-0.062, 1.652]], depth: [0, 0.3], sink: 0.01, chamfer: 0.004 },
        { id: 'brow', on: 'head', carve: true, op: 'add', pts: [[-0.068, 1.662], [0.068, 1.662], [0.06, 1.682], [-0.06, 1.682]], depth: [0, 0.3], t: 0.008, bevel: 0.004 },
        { id: 'nose', on: 'head', carve: true, op: 'add', pts: [[-0.012, 1.595], [0.012, 1.595], [0.007, 1.662], [-0.007, 1.662]], depth: [0, 0.3], t: 0.016, bevel: 0.006 },
        { id: 'mouth', on: 'head', carve: true, op: 'groove', open: true, pts: [[-0.03, 1.556], [0, 1.553], [0.03, 1.556]], depth: [0, 0.3], w: 0.006, sink: 0.004 },
      ] },
      side: { paths: [
        { id: 'head', pts: [[-0.06, 1.5], [0.05, 1.5], [0.09, 1.53], [0.098, 1.6], [0.09, 1.7], [0.06, 1.76], [-0.02, 1.775], [-0.09, 1.73], [-0.105, 1.64], [-0.08, 1.55]], depth: 0.17 },
        { id: 'neck', pts: box(-0.05, 1.42, 0.04, 1.52), depth: 0.09 },
      ] },
      top: { paths: [
        { id: 'head', pts: [[0.098, 0.03], [0.098, -0.03], [0.06, -0.07], [-0.02, -0.085], [-0.085, -0.055], [-0.105, 0], [-0.085, 0.055], [-0.02, 0.085], [0.06, 0.07]], depth: 0.2 },
      ] },
    },
    figure: {
      mirror: false,
      joints: { neck: { front: [0, 1.44], side: [0, 1.44] }, head: { parent: 'neck', front: [0, 1.52], side: [0, 1.52], tail: { front: [0, 1.77], side: [0, 1.77] } } },
      masses: [{ id: 'head', bone: 'head', stations: 12, material: 'skin' }, { id: 'neck', bone: 'neck', sides: 8, material: 'skin' }],
      eyes: [{ id: 'eye_a', bone: 'head', at: [0.04, 1.644, 0.078], r: 0.011 }, { id: 'eye_b', bone: 'head', at: [-0.04, 1.644, 0.078], r: 0.011 }],
      step: 0.008,
      ...extra,
    },
  };
}
/** A hand on a forearm stub (palm toward +z). */
export function handBp(hand = {}) {
  return {
    units: 'm', materials: { suit: '#5a6068', glove: '#8a9098' }, views: {},
    figure: {
      mirror: false,
      joints: { elbow_l: { front: [0, 0.3], side: [0, 0.3] }, wrist_l: { parent: 'elbow_l', front: [0, 0.2], side: [0, 0.2] } },
      limbs: [{ id: 'arm_l', chain: ['elbow_l', 'wrist_l'], r: [0.045, 0.038], sides: 8 }],
      hands: [{ id: 'hand_l', joint: 'wrist_l', style: 'five', length: 0.2, width: 0.105, thick: 0.042, palm: [0, 0, 1], ...hand }],
    },
  };
}
/** Two arms hanging from a bar of a chest: the left with a muscle profile and volume-keeping elbow, the right plain. */
export function armsBp() {
  const arm = (s, n, extra) => ({ id: `arm_${n}`, chain: [`shoulder_${n}`, `elbow_${n}`, `wrist_${n}`], r: [0.055, 0.045, 0.036], sides: 10, ...extra });
  return {
    units: 'm', materials: { suit: '#7b828b' }, views: {},
    figure: {
      mirror: false,
      joints: {
        chest: { front: [0, 1.4], side: [0, 1.4] },
        shoulder_l: { parent: 'chest', front: [0.2, 1.4], side: [0, 1.4] }, elbow_l: { parent: 'shoulder_l', front: [0.22, 1.1], side: [-0.02, 1.1] }, wrist_l: { parent: 'elbow_l', front: [0.24, 0.84], side: [0.02, 0.84] },
        shoulder_r: { parent: 'chest', front: [-0.2, 1.4], side: [0, 1.4] }, elbow_r: { parent: 'shoulder_r', front: [-0.22, 1.1], side: [-0.02, 1.1] }, wrist_r: { parent: 'elbow_r', front: [-0.24, 0.84], side: [0.02, 0.84] },
      },
      limbs: [
        arm(1, 'l', { segments: 6, bulk: [[0, 1.1], [0.12, 1.3, 1.2], [0.3, 1.38, 1.3], [0.46, 0.95], [0.5, 0.9], [0.6, 1.2, 1.12], [0.75, 1.05], [1, 0.9]], keep_volume: true }),
        arm(-1, 'r', { segments: 6 }),
      ],
    },
  };
}
