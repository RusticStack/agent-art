// underside readings (round 2: bottom narrower, sides drawn in; rear and z 4.68 restated too; round 1): keel line from the left picture's lower outline; the lower section a broad U
// from the front and back pictures' lower outline (front: x 0.1 -1.42, 0.3 -1.27, 0.7 -1.20, 0.9 -1.07,
// 1.1 -0.93, 1.3 -0.63; back: x 0.1 -1.25, 0.5 -1.13, 0.9 -1.10, 1.1 -0.97): flank_low out at x 1.1, two
// rails (belly, bilge) on a quarter ellipse between flank_low and the keel.
const K = {
  "-4.5": -0.85,
  "-3.81": -0.94,
  "-2.94": -1.07,
  "-2.84": -1.08,
  "-2.4": -1.05,
  "-2.1": -1.05,
  "-1.9": -1.05,
  "-1.5": -1.05,
  "-0.6": -1.14,
  0.3: -1.27,
  0.45: -1.29,
  0.52: -1.3,
  0.7: -1.31,
  0.9: -1.33,
  1.08: -1.34,
  1.45: -1.36,
  1.52: -1.36,
  1.95: -1.37,
  2.86: -1.25,
  3.77: -1.21,
  4.68: -1.15,
};
// flank_low (x, height above the keel) where restated
const FL = {
  "-4.5": [0.75, 0.38],
  "-3.81": [0.8, 0.4],
  "-2.94": [0.88, 0.42],
  "-2.84": [0.9, 0.42],
  "-2.4": [0.95, 0.42],
  "-2.1": [1.0, 0.45],
  "-1.9": [1.02, 0.46],
  "-1.5": [1.05, 0.47],
  "-0.6": [1.1, 0.49],
  0.3: [1.1, 0.49],
  0.45: [1.1, 0.49],
  0.52: [1.1, 0.49],
  0.7: [1.1, 0.49],
  0.9: [1.1, 0.49],
  1.08: [1.1, 0.49],
  1.45: [1.1, 0.5],
  1.52: [1.1, 0.5],
  1.95: [1.05, 0.52],
  2.86: [0.95, 0.55],
  3.77: [0.8, 0.6],
  4.68: [0.62, 0.6],
};
const ell = (fx, fy, k, deg) => {
  const a = (deg * Math.PI) / 180;
  return [fx * Math.sin(a), fy - (fy - k) * Math.cos(a)];
};
module.exports = {
  order: [
    "top_centre",
    "canopy_foot",
    "spine_foot",
    "crown",
    "shoulder",
    "nac_top",
    "nac_out",
    "wing_top",
    "wing_bot",
    "flank_low",
    "bilge",
    "belly",
    "keel",
  ],
  fold: { flank_low: "soft", bilge: "soft", belly: "soft" },
  apply(T, z) {
    const key = String(z);
    if (K[key] !== undefined) {
      const k = K[key];
      T.keel = [0, k];
      T.flank_low = [FL[key][0], k + FL[key][1]];
    }
    const [fx, fy] = T.flank_low,
      k = T.keel[1];
    T.bilge = [0.68 * fx, k + 0.42 * (fy - k)];
    T.belly = [0.28 * fx, k + 0.16 * (fy - k)];
  },
};
