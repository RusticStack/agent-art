// O1: a neutral made-up turnaround sheet (a 1.6 m two-legged puppet) for the figure tests and smoke renders.
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** A 1.6 m puppet: drawn left side only (mirror makes the right). */
export function puppet(extra = {}) {
  return {
    units: 'm',
    views: {
      front: { paths: [{ id: 'torso', pts: [[-0.16, 0.9], [0.16, 0.9], [0.2, 1.3], [0.12, 1.42], [-0.12, 1.42], [-0.2, 1.3]], depth: 0.2 }, { id: 'head', pts: box(-0.09, 1.45, 0.09, 1.66), depth: 0.2 }, { id: 'chest_plate', on: 'torso', pts: box(-0.12, 1.1, 0.12, 1.3), depth: [0, 0.3], material: 'armor' }] },
      side: { paths: [{ id: 'torso', pts: [[-0.1, 0.9], [0.1, 0.9], [0.12, 1.3], [0.08, 1.42], [-0.08, 1.42], [-0.12, 1.3]], depth: 0.4 }, { id: 'head', pts: box(-0.1, 1.45, 0.1, 1.66), depth: 0.2 }] },
    },
    figure: {
      joints: {
        pelvis: { front: [0, 0.95], side: [0, 0.95] },
        chest: { parent: 'pelvis', front: [0, 1.25], side: [0, 1.25] },
        neck: { parent: 'chest', front: [0, 1.42], side: [0, 1.42] },
        head: { parent: 'neck', front: [0, 1.5], side: [0, 1.5], tail: { front: [0, 1.66], side: [0, 1.66] } },
        shoulder_l: { parent: 'chest', front: [0.2, 1.36], side: [0, 1.36] },
        elbow_l: { parent: 'shoulder_l', front: [0.24, 1.1], side: [-0.03, 1.1] },
        wrist_l: { parent: 'elbow_l', front: [0.26, 0.86], side: [0, 0.86] },
        hip_l: { parent: 'pelvis', front: [0.09, 0.9], side: [0, 0.9] },
        knee_l: { parent: 'hip_l', front: [0.1, 0.5], side: [0.03, 0.5] },
        ankle_l: { parent: 'knee_l', front: [0.1, 0.08], side: [0, 0.08] },
      },
      limbs: [{ id: 'arm_l', chain: ['shoulder_l', 'elbow_l', 'wrist_l'], r: [0.05, 0.04, 0.032] }, { id: 'leg_l', chain: ['hip_l', 'knee_l', 'ankle_l'], w: [0.08, 0.06, 0.045], d: [0.085, 0.06, 0.05], shade: 'smooth' }],
      masses: [{ id: 'torso', bone: 'chest' }, { id: 'head', bone: 'head', sides: 8 }],
      hands: [{ id: 'hand_l', joint: 'wrist_l', style: 'five' }],
      feet: [{ id: 'foot_l', joint: 'ankle_l' }],
      shells: [{ id: 'helmet', on: 'head', keep: { above: 1.55 }, t: 0.012 }],
      ...extra,
    },
  };
}
