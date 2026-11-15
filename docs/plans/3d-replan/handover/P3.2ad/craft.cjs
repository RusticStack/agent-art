// craft.cjs <in A9.json> <out.json> [variant json]: the multi-view craft's pods (with their join to
// the wing) and its rear restated from P3.3l's final document (P3.2ad). A use of the rails body:
// sections in guides, ends, shares with blend, forms, paint. Every number is metres or degrees.
// The variant file overrides the named tables below (for the build rounds).
// Metres; Y up, nose +Z, the craft's left +X.
const fs = require("fs");
const [inF, outF, varF] = process.argv.slice(2);
const V = varF ? JSON.parse(fs.readFileSync(varF, "utf8")) : {};
const c = JSON.parse(fs.readFileSync(inF, "utf8"));
const B = Object.fromEntries(c.bodies.map((b) => [b.name, b]));
const v = (k, d) => (V[k] === undefined ? d : V[k]);

// ---------------------------------------------------------------- the wing's leading edge
// The wing (two rails of the hull, wing_top and wing_bot) runs into the pod's inner side: the
// shared stretch goes on forward along the pod's inner side, then the leading face turns in to
// the hull.
const h = B.hull.spec;
const HR = Object.fromEntries(h.rails.map((r) => [r.name, r]));
const shareTo = v("shareTo", 0.6);
const lead = v("lead", {
  // z: [x of wing_top, y of wing_top, x of wing_bot, y of wing_bot]
  0.45: [3.5, 0.14, 3.5, -0.45],
  0.6: [3.56, 0.14, 3.56, -0.45],
  0.72: [2.85, 0.2, 2.75, -0.42],
  0.9: [2.55, 0.25, 2.45, -0.42],
});
const leadZ = Object.keys(lead).map(Number);
for (const [name, k] of [
  ["wing_top", 0],
  ["wing_bot", 2],
]) {
  const r = HR[name];
  r.points = r.points.filter((p) => !(p[2] > 0.3 + 1e-6 && p[2] < 1.08 - 1e-6));
  for (const z of leadZ) r.points.push([lead[z][k], lead[z][k + 1], z]);
  r.points.sort((a, b) => a[2] - b[2]);
}
// the trailing edge: where the wing leaves the pod's inner side at the back (z -2.84 to -1.5)
const trail = v("trail", null);
const trailZ = trail ? Object.keys(trail).map(Number) : [];
if (trail)
  for (const [name, k] of [
    ["wing_top", 0],
    ["wing_bot", 2],
  ]) {
    const r = HR[name];
    r.points = r.points.filter(
      (p) => !(p[2] > -2.84 + 1e-6 && p[2] < -1.5 - 1e-6),
    );
    for (const z of trailZ) r.points.push([trail[z][k], trail[z][k + 1], z]);
    r.points.sort((a, b) => a[2] - b[2]);
  }
h.stations = [
  ...new Set([...h.stations.filter((z) => z !== 0.47), ...leadZ, ...trailZ]),
].sort((a, b) => a - b);
// paint bands that named the old station 0.47 keep their z ranges (they are ranges, not stations)

// ---------------------------------------------------------------- pod
const p = B.pod.spec;
const sec = (at, pts) => ({
  at,
  points: pts.map(([name, u, vv, fold]) => ({
    name,
    u,
    v: vv,
    ...(fold ? { fold } : {}),
  })),
});
// the pod's section, read off the front and back pictures (u inner 0 to outer 1, v bottom 0 to top 1)
const mid = v("podMid", [
  ["in_wing_top", 0, 0.9],
  ["in_upper", 0.13, 0.93],
  ["hood_in", 0.31, 1],
  ["hood_out", 0.8, 1],
  ["out_top", 0.92, 0.86],
  ["out_side", 1, 0.55],
  ["out_low", 0.97, 0.27],
  ["bot_out", 0.86, 0.05],
  ["bot_in", 0.54, 0],
  ["in_low", 0.19, 0.14],
  ["in_wing_bot", 0, 0.5],
]);
// the front ring: the mouth's outline (a low pentagon: straight top, upright outer side, flat
// bottom, a slanted inner side)
const front = v("podFront", [
  ["in_wing_top", 0.06, 0.72],
  ["in_upper", 0.2, 0.95],
  ["hood_in", 0.3, 1],
  ["hood_out", 0.8, 1],
  ["out_top", 0.97, 0.95],
  ["out_side", 1, 0.6],
  ["out_low", 1, 0.25],
  ["bot_out", 0.88, 0.04],
  ["bot_in", 0.3, 0],
  ["in_low", 0.08, 0.12],
  ["in_wing_bot", 0, 0.45],
]);
const frontZ = v("frontZ", 3.5);
const rearZ = v("rearZ", -2.6);
p.sections = [
  sec(rearZ, v("podRear", mid)),
  ...(V.dipSection ? [sec(V.dipSection[0], V.dipSection[1])] : []),
  sec(v("midTo", 2.0), mid),
  sec(frontZ, front),
];
p.guides = v("podGuides", {
  inner: v("podInner", null) || [
    [-2.6, 3.6],
    [-2.4, 3.47],
    [0.3, 3.47],
    [0.45, 3.5],
    [0.6, 3.56],
    [1.2, 3.68],
    [2.0, 3.75],
    [2.6, 3.82],
    [frontZ, v("frontInner", 3.9)],
  ],
  outer: [
    [rearZ, 5.12],
    [-2.0, 5.15],
    [1.0, 5.15],
    [1.6, 5.1],
    [2.2, 5.0],
    [2.6, 4.92],
    [frontZ, v("frontOuter", 4.75)],
  ],
  // a saddle: the broad rear shoulder, a dip where the wing comes in, the front hood falling to
  // the lip
  top: [
    [rearZ, 0.2],
    [-2.0, 0.27],
    [-0.9, 0.27],
    [-0.1, 0.17],
    [0.7, 0.14],
    [1.5, 0.2],
    [2.0, 0.18],
    [2.6, 0.02],
    [frontZ, v("frontTop", -0.35)],
  ],
  bottom: [
    [rearZ, -1.05],
    [-1.5, -1.12],
    [0.0, -1.18],
    [1.5, -1.2],
    [2.6, -1.15],
    [frontZ, v("frontBottom", -1.1)],
  ],
});
p.stations = v("podStations", [
  -2.6,
  -2.4,
  -2.0,
  -1.5,
  -0.9,
  -0.1,
  0.3,
  0.45,
  0.6,
  1.2,
  2.0,
  2.6,
  frontZ,
]);
p.shares = {
  rail: "wing_top",
  of: "hull",
  from: v("shareFrom", -2.4),
  to: shareTo,
  blend: v("blend", 0.12),
};
p.ends = v("podEnds", {
  front: {
    kind: "flat",
    rake: 45,
    sweep: 40,
    inset: 0.05,
    recess: 0.3,
    lip: { proud: 0.03, sides: ["top", "inner", "outer"] },
  },
  rear: { kind: "flat", inset: 0.08, recess: 0.1 },
});
p.forms = v("podForms", []);
p.paint = v("podPaint", [
  { material: "lip_red", end: "front", part: "recess" },
  { material: "mouth", end: "front", part: "cap" },
  { material: "machinery", end: "rear", part: "all" },
]);

// ---------------------------------------------------------------- nozzles: two rings each side
// centres and radius from the back picture
const ring = (cx, cy, r, z0, z1) => {
  const n = 12;
  const rails = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    const x = +(cx + r * Math.cos(a)).toFixed(3);
    const y = +(cy + r * Math.sin(a)).toFixed(3);
    rails.push({
      name: `n${i}`,
      points: [
        [x, y, z0],
        [x, y, z1],
      ],
    });
  }
  return rails;
};
const noz = v("nozzles", {
  r: 0.345,
  inner: [4.33, -0.28],
  outer: [5.03, -0.38],
  z: [-3.3, -2.35],
});
for (const [name, cxy] of [
  ["nozzle_in", noz.inner],
  ["nozzle_out", noz.outer],
]) {
  const s = B[name].spec;
  s.rails = ring(cxy[0], cxy[1], noz.r, noz.z[0], noz.z[1]);
  s.stations = [noz.z[0], noz.z[1]];
  s.ends = { front: "flat", rear: { kind: "flat", inset: 0.07, recess: 0.15 } };
}

// a bright metal for the thin lip round the pod's mouth
c.materials.brass = { colour: "#c9a45a", roughness: 0.25, metallic: 0.9 };
Object.assign(c.materials, V.materials ?? {});

for (const [k, f] of Object.entries(V.after ?? {})) {
  // a raw override: "after": { "<body>.<key>": value }
  const [b, key] = k.split(".");
  B[b].spec[key] = f;
}
fs.writeFileSync(outF, JSON.stringify(c, null, 1));
console.log(`wrote ${outF}`);
