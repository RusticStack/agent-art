// P3.2af use run (not product code): writes the read sections of the multi-view craft's wing root
// and pod as one body (metres, x out from the centre line, y up) to a JSON file that join.cjs
// states. The numbers are the readings listed in ../P3.2af.md; the variant file may override any
// of the reading tables below by name (rounds 2 and 3).
//   node sections.cjs <base pod readings.json> <out sections.json> [variant.json]
// base readings: { "<z>": { "<point>": [x, y] } } of the earlier document's pod (14 points each).
// Metres; Y up, nose +Z, the craft's left +X.
const fs = require("node:fs");

const [baseFile, outFile, varFile] = process.argv.slice(2);
if (!outFile)
  throw new Error("usage: sections.cjs <base.json> <out.json> [variant.json]");
const base = JSON.parse(fs.readFileSync(baseFile, "utf8"));
const V = varFile ? JSON.parse(fs.readFileSync(varFile, "utf8")) : {};
const r2 = (v) => Math.round(v * 100) / 100;

// the wing root over the shared stretch: the edge the wing proper shares (x, top y, bottom y)
const edge = V.edge ?? {
  "-2.1": [3.15, 0.13, -0.45],
  "-1.5": [3.15, 0.12, -0.45],
  "-0.9": [3.15, 0.12, -0.42],
  "-0.4": [3.15, 0.12, -0.36],
  0: [3.15, 0.12, -0.28],
  0.3: [3.15, 0.12, -0.18],
  0.45: [3.15, 0.12, -0.1],
};
// ahead of the wing: the lip's nose (x, top y), its round in plan from the edge at z 0.45, and how
// far the recess under it reaches into the pod (1 full, 0 gone)
const lip = V.lip ?? {
  0.52: [3.3, 0.1, 1],
  0.6: [3.38, 0.08, 1],
  0.9: [3.44, 0.08, 1],
  1.25: [3.45, 0.08, 1],
  1.6: [3.48, 0.06, 1],
  2: [3.52, 0.02, 0.9],
  2.4: [3.58, -0.08, 0.5],
};
const L = V.lipShape ?? {
  thick: 0.06, // nose top to nose bottom
  under: [0.1, 0.09], // lip's underside: in, down from the nose top
  recessTop: [0.2, 0.12], // the recess's top corner under the lip
  recessLow: [0.18, 0.38],
  sideLow: [0.06, 0.58], // the flank coming back out below the recess
  roll: [0.16, 0.02], // the lip's top rolling over into the valley (in, down)
  upper: [0.32, -0.03], // the valley's far side, rising to the hood (in, up = negative down)
};
const W = V.root ?? {
  roll: [3.4, 0.08], // the wing's top rolling over into the pod's flank (the valley)
  upper: 0.1, // the flank's upper point at least this high
  under: [0.2, 0.04], // under the wing: in from the edge, down from the wing's bottom
  recessTop: [0.32, 0.1],
  recessLow: [0.37, 0.19],
  sideLow: [0.41, 0.29],
};
const order = [
  "in_wing_top",
  "root_roll",
  "in_upper",
  "hood_in",
  "ridge",
  "hood_out",
  "out_top",
  "out_side",
  "out_mid",
  "out_low",
  "bot_out",
  "bot_mid",
  "bot_in",
  "in_low",
  "in_side_low",
  "recess_low",
  "recess_top",
  "lip_under",
  "in_wing_bot",
];
const sharp = new Set(V.sharp ?? ["recess_top"]);
const zOf = (k) => Number(k);
const zs = [
  ...new Set(
    [...Object.keys(base), ...Object.keys(edge), ...Object.keys(lip)].map(zOf),
  ),
].sort((a, b) => a - b);
const baseAt = (z) => {
  const k = Object.keys(base).find((q) => Math.abs(zOf(q) - z) < 1e-9);
  if (!k) throw new Error(`no base reading at z ${z}`);
  return base[k];
};
const get = (tab, z) =>
  tab[Object.keys(tab).find((q) => Math.abs(zOf(q) - z) < 1e-9)];
const mix = (a, b, t) => [
  r2(a[0] + (b[0] - a[0]) * t),
  r2(a[1] + (b[1] - a[1]) * t),
];
const sections = zs.map((z) => {
  const b = baseAt(z);
  const P = {};
  for (const n of order) if (b[n]) P[n] = b[n].map(r2);
  const e = get(edge, z),
    l = get(lip, z);
  if (e) {
    const [x, t, bo] = e;
    P.in_wing_top = [x, t];
    P.in_wing_bot = [x, bo];
    P.root_roll = W.roll;
    P.in_upper = [P.in_upper[0], r2(Math.max(P.in_upper[1], W.upper))];
    P.lip_under = [r2(x + W.under[0]), r2(bo - W.under[1])];
    P.recess_top = [r2(x + W.recessTop[0]), r2(bo - W.recessTop[1])];
    P.recess_low = [r2(x + W.recessLow[0]), r2(bo - W.recessLow[1])];
    P.in_side_low = [r2(x + W.sideLow[0]), r2(bo - W.sideLow[1])];
  } else if (l) {
    const [x, t, k] = l;
    const at = (d) => [r2(x + d[0] * k), r2(t - d[1])];
    P.in_wing_top = [x, t];
    // the nose: straight down (nose 0), or rounded with the bottom point set in (nose 1)
    const nose = L.nose ?? 0;
    P.in_wing_bot = [
      r2(x + 0.01 + 0.03 * nose),
      r2(t - L.thick * (1 - 0.4 * nose)),
    ];
    P.root_roll = at(L.roll);
    // the valley's far side, kept inside the hood's inner point
    P.in_upper = [
      r2(
        Math.min(Math.max(P.in_upper[0], x + L.upper[0]), P.hood_in[0] - 0.06),
      ),
      r2(Math.max(P.in_upper[1], t - L.upper[1])),
    ];
    P.lip_under = at(L.under);
    P.recess_top = at(L.recessTop);
    P.recess_low = at(L.recessLow);
    P.in_side_low = [r2(x + L.sideLow[0] * k), r2(t - L.sideLow[1])];
  } else {
    // ends of the pod: the new points spread on the earlier outline
    P.root_roll = mix(P.in_wing_top, P.in_upper, 0.5);
    const lo = P.in_low,
      hi = P.in_wing_bot;
    P.in_side_low = mix(lo, hi, 0.2);
    P.recess_low = mix(lo, hi, 0.45);
    P.recess_top = mix(lo, hi, 0.7);
    P.lip_under = mix(lo, hi, 0.85);
  }
  return {
    at: z,
    unit: "m",
    points: order.map((n) => ({
      name: n,
      x: P[n][0],
      y: P[n][1],
      ...(sharp.has(n) ? {} : { fold: "soft" }),
    })),
  };
});
fs.writeFileSync(
  outFile,
  JSON.stringify(
    {
      edge,
      sections,
      nozzles: V.nozzles ?? {
        nozzle_in: [4.16, -0.3],
        nozzle_out: [4.87, -0.42],
      },
    },
    null,
    1,
  ),
);
for (const s of sections)
  console.log(`${s.at}: ${s.points.map((p) => `${p.x} ${p.y}`).join("; ")}`);
