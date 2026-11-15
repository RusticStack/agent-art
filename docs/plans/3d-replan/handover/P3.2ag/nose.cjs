// nose readings (round 2: tip finer, one more station; flank and bilge drawn in) (round 1), on top of the underside round 2: every point restated at z 4.68 to 10.4 from
// the plan half width (above picture, row scans), top and bottom (left picture, column scans) and the
// section's shape read in the front picture (hood domed, widest two thirds up, sides drawn in to a round bottom)
const U = require("./underside.cjs");
const NOSE = {
  // z: [half width, top, bottom]
  4.68: [1.23, 0.9, -1.15],
  5.59: [1.13, 0.8, -1.07],
  6.51: [1.05, 0.66, -0.95],
  7.42: [0.93, 0.53, -0.79],
  8.33: [0.8, 0.39, -0.61],
  9.23: [0.61, 0.24, -0.42],
  9.71: [0.5, 0.17, -0.29],
  10.15: [0.35, 0.12, -0.18],
  10.4: [0.2, 0.08, -0.11],
  10.6: [0.1, 0.05, -0.06],
};
const P = {
  spine: [0.4, 0.02],
  crown: [0.75, 0.08],
  shoulder: 0.66,
  flank: [0.7, 0.34],
  bilge: [0.48, 0.12],
  belly: [0.25, 0.03],
};
const fs = require("fs");
const old = JSON.parse(
  fs.readFileSync(process.argv[2], "utf8"),
).bodies[0].spec.rails.find((r) => r.name === "top_centre").points;
const lerp = (tab, z) => {
  for (let i = 0; i + 1 < tab.length; i++) {
    const [a, b] = [tab[i], tab[i + 1]];
    if (z >= a[0] && z <= b[0])
      return a[1] + ((z - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
  }
  return tab[z < tab[0][0] ? 0 : tab.length - 1][1];
};
const oldTop = old.map((p) => [p[2], p[1]]);
const newTop = (z) =>
  z >= 4.68
    ? lerp(
        Object.entries(NOSE).map(([k, v]) => [+k, v[1]]),
        z,
      )
    : lerp(oldTop, z);
module.exports = {
  stations: [
    -4.5, -3.81, -2.94, -2.84, -2.4, -2.1, -1.9, -1.5, -0.6, 0.3, 0.45, 0.52,
    0.7, 0.9, 1.08, 1.45, 1.52, 1.95, 2.86, 3.77, 4.68, 5.59, 6.51, 7.42, 8.33,
    9.23, 9.71, 10.15, 10.4, 10.6,
  ],
  order: U.order,
  fold: { ...U.fold, crown: "soft", shoulder: "soft" },
  with: [
    {
      name: "canopy_foot",
      with: [
        { rail: "top_centre", from: 1.45, to: 10.6 },
        { rail: "top_centre", from: -4.5, to: -1.9 },
      ],
    },
    {
      name: "nac_top",
      with: [
        { rail: "shoulder", from: 3.77, to: 10.6 },
        { rail: "shoulder", from: -4.5, to: -2.94 },
      ],
    },
    {
      name: "nac_out",
      with: [
        { rail: "shoulder", from: 3.77, to: 10.6 },
        { rail: "shoulder", from: -4.5, to: -2.94 },
      ],
    },
    { name: "wing_top", with: [{ rail: "shoulder", from: 4.68, to: 10.6 }] },
    { name: "wing_bot", with: [{ rail: "shoulder", from: 4.68, to: 10.6 }] },
  ],
  set: { ends: { front: { kind: "point", length: 0.15 }, rear: "flat" } },
  apply(T, z) {
    const n = NOSE[String(z)];
    if (!n) return U.apply(T, z);
    const [W, Tp, B] = n,
      h = Tp - B;
    T.top_centre = [0, Tp];
    T.canopy_foot = [0, Tp];
    T.spine_foot = [P.spine[0] * W, Tp - P.spine[1] * h];
    T.crown = [P.crown[0] * W, Tp - P.crown[1] * h];
    T.shoulder = [W, B + P.shoulder * h];
    for (const k of ["nac_top", "nac_out", "wing_top", "wing_bot"])
      T[k] = T.shoulder;
    T.flank_low = [P.flank[0] * W, B + P.flank[1] * h];
    T.bilge = [P.bilge[0] * W, B + P.bilge[1] * h];
    T.belly = [P.belly[0] * W, B + P.belly[1] * h];
    T.keel = [0, B];
  },
  others(doc) {
    const g = doc.bodies.find((b) => b.name === "nose_glass");
    for (const r of g.spec.rails)
      r.points = r.points.map(([x, y, z]) => [
        x,
        Math.round((y + newTop(z) - lerp(oldTop, z)) * 1000) / 1000,
        z,
      ]);
  },
};
