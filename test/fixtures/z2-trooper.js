// A made-up armoured figure (neutral): angular helmet with its own form and a visor, layered plates, gloved hands.
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const oct = (x0, y0, x1, y1, c) => [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
export default function trooper(over = {}) {
  return {
    units: 'm',
    materials: { armor: '#7d848c', suit: '#30343a', glove: '#3a3e45', boot: '#34373c', accent: '#c8452c', visor: '#12161c', helm: '#d9dcdf', strap: '#25282d' },
    views: {
      front: { paths: [
        { id: 'torso', pts: [[-0.17, 1.02], [0.17, 1.02], [0.2, 1.2], [0.27, 1.42], [0.2, 1.52], [-0.2, 1.52], [-0.27, 1.42], [-0.2, 1.2]], depth: 0.3 },
        { id: 'pelvis', pts: [[-0.18, 0.9], [0.18, 0.9], [0.2, 1.06], [-0.2, 1.06]], depth: 0.25 },
        { id: 'head', pts: oct(-0.095, 1.55, 0.095, 1.79, 0.04), depth: 0.22 },
        { id: 'helm_form', pts: [[-0.08, 1.53], [0.08, 1.53], [0.125, 1.6], [0.135, 1.72], [0.09, 1.83], [-0.09, 1.83], [-0.135, 1.72], [-0.125, 1.6]], depth: 0.3 },
        { id: 'chest_plate', on: 'torso', pts: [[-0.2, 1.25], [0.2, 1.25], [0.24, 1.4], [0.16, 1.49], [-0.16, 1.49], [-0.24, 1.4]], depth: [0, 0.4], t: 0.03, bevel: 0.01, gap: 0.008, steps: [{ inset: 0.03, rise: 0.012 }], material: 'armor' },
        { id: 'abs_1', on: 'torso', pts: oct(-0.13, 1.14, 0.13, 1.23, 0.02), depth: [0, 0.4], t: 0.022, bevel: 0.006, gap: 0.006, material: 'armor' },
        { id: 'abs_2', on: 'torso', pts: oct(-0.12, 1.04, 0.12, 1.13, 0.02), depth: [0, 0.4], t: 0.02, bevel: 0.006, gap: 0.006, material: 'armor' },
        { id: 'belt', on: 'pelvis', pts: box(-0.2, 0.98, 0.2, 1.05), depth: [0, 0.4], t: 0.02, bevel: 0.005, material: 'accent', mirror: true },
        { id: 'thigh_l', on: 'leg_l', pts: oct(0.06, 0.62, 0.22, 0.88, 0.03), depth: [0, 0.4], t: 0.022, bevel: 0.007, gap: 0.006, material: 'armor' },
        { id: 'shin_l', on: 'leg_l', pts: [[0.07, 0.18], [0.19, 0.18], [0.2, 0.42], [0.13, 0.5], [0.06, 0.42]], depth: [0, 0.4], t: 0.024, bevel: 0.007, steps: [{ inset: 0.02, rise: 0.008 }], material: 'armor' },
        { id: 'fore_l', on: 'arm_l', pts: oct(0.28, 0.98, 0.42, 1.14, 0.02), depth: [0, 0.4], t: 0.02, bevel: 0.006, material: 'armor', mirror: true },
      ] },
      side: { paths: [
        { id: 'torso', pts: [[-0.13, 1.02], [0.12, 1.02], [0.16, 1.3], [0.12, 1.5], [-0.12, 1.52], [-0.17, 1.3]], depth: 0.5 },
        { id: 'pelvis', pts: [[-0.14, 0.9], [0.13, 0.9], [0.13, 1.06], [-0.14, 1.06]], depth: 0.4 },
        { id: 'head', pts: oct(-0.11, 1.55, 0.11, 1.79, 0.04), depth: 0.22 },
        { id: 'helm_form', pts: [[-0.13, 1.53], [0.1, 1.53], [0.155, 1.6], [0.16, 1.7], [0.11, 1.8], [0.0, 1.83], [-0.12, 1.81], [-0.16, 1.68]], depth: 0.3 },
      ] },
      top: { paths: [
        { id: 'helm_form', pts: [[0.16, 0.05], [0.16, -0.05], [0.09, -0.12], [-0.08, -0.135], [-0.16, -0.07], [-0.16, 0.07], [-0.08, 0.135], [0.09, 0.12]], depth: 0.3 },
      ] },
      back: { paths: [
        { id: 'back_plate', on: 'torso', pts: [[-0.21, 1.15], [0.21, 1.15], [0.25, 1.42], [0.18, 1.5], [-0.18, 1.5], [-0.25, 1.42]], t: 0.03, bevel: 0.01, gap: 0.008, steps: [{ inset: 0.035, rise: 0.012 }], material: 'armor' },
      ] },
    },
    figure: {
      joints: {
        pelvis: { front: [0, 1.0], side: [0, 1.0] },
        chest: { parent: 'pelvis', front: [0, 1.3], side: [0, 1.3] },
        neck: { parent: 'chest', front: [0, 1.52], side: [0, 1.52] },
        head: { parent: 'neck', front: [0, 1.62], side: [0, 1.62], tail: { front: [0, 1.82], side: [0, 1.82] } },
        shoulder_l: { parent: 'chest', front: [0.27, 1.44], side: [0, 1.44] },
        elbow_l: { parent: 'shoulder_l', front: [0.33, 1.16], side: [-0.04, 1.16] },
        wrist_l: { parent: 'elbow_l', front: [0.37, 0.92], side: [0.02, 0.92] },
        hip_l: { parent: 'pelvis', front: [0.12, 0.95], side: [0, 0.95] },
        knee_l: { parent: 'hip_l', front: [0.13, 0.53], side: [0.04, 0.53] },
        ankle_l: { parent: 'knee_l', front: [0.13, 0.1], side: [0, 0.1] },
      },
      limbs: [
        { id: 'arm_l', chain: ['shoulder_l', 'elbow_l', 'wrist_l'], r: [0.08, 0.065, 0.055], sides: 8, shade: 'flat', bulk: [[0, 1], [0.25, 1.15], [0.5, 1], [0.75, 1.12], [1, 1]] },
        { id: 'leg_l', chain: ['hip_l', 'knee_l', 'ankle_l'], w: [0.11, 0.085, 0.065], d: [0.115, 0.09, 0.07], sides: 8, shade: 'flat', bulk: [[0, 1], [0.25, 1.12], [0.5, 1], [0.75, 1.1], [1, 1]] },
      ],
      masses: [{ id: 'torso', bone: 'chest', sides: 10 }, { id: 'pelvis', bone: 'pelvis', sides: 10 }, { id: 'head', bone: 'head', sides: 8 }],
      hands: [{ id: 'hand_l', joint: 'wrist_l', style: 'five', length: 0.2, width: 0.105, thick: 0.042 }],
      feet: [{ id: 'foot_l', joint: 'ankle_l', length: 0.3, width: 0.13 }],
      shells: [{ id: 'helmet', on: 'head', form: 'helm_form', keep: { above: 1.545 }, t: 0.02, bevel: 0.008, material: 'helm', shade: 'flat', visor: { pts: [[-0.085, 1.63], [0.085, 1.63], [0.11, 1.7], [0.07, 1.745], [-0.07, 1.745], [-0.11, 1.7]], material: 'visor' } }],
      lames: [
        { id: 'pauldron_l', joint: 'shoulder_l', n: 3, len: 0.07, overlap: 0.35, t: 0.016, bevel: 0.006, arc: 240, face: [1, 0.6, 0], gap: 0.02, grow: 0.02 },
        { id: 'knee_l', joint: 'knee_l', n: 1, len: 0.09, t: 0.02, bevel: 0.007, arc: 160, gap: 0.012 },
        { id: 'elbow_pad_l', joint: 'elbow_l', n: 1, len: 0.07, t: 0.016, bevel: 0.005, arc: 150, gap: 0.01 },
      ],
      attach: [
        { id: 'pack', bone: 'chest', at: [0, 1.32, -0.24], size: [0.36, 0.42, 0.12], bevel: 0.02 },
        { id: 'pouch_l', bone: 'pelvis', at: [0.2, 0.98, 0.06], size: [0.07, 0.09, 0.06], bevel: 0.008 },
      ],
      step: 0.015,
      ...over,
    },
  };
}
