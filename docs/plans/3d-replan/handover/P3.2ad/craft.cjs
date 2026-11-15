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

// ---------------------------------------------------------------- rear (with "rear": true)
// The rear restated as separate bodies: a silver spine behind the canopy, a centre body whose top
// is a sunk trough holding dark machinery blocks, a red cowl each side standing off it as its own
// shell, a swept fin each side. Tables are [z, ...values]; every body is a rails body.
const railsOf = (names, table) =>
  names.map((name, i) => ({
    name,
    points: table.map((row) => [row[1 + 2 * i], row[2 + 2 * i], row[0]]),
  }));
const boxRails = (x0, x1, y0, y1, zs) =>
  railsOf(
    ["b_in_top", "b_out_top", "b_out_bot", "b_in_bot"],
    zs.map((z) => [z, x0, y1, x1, y1, x1, y0, x0, y0]),
  );
if (V.rear) {
  const R = V.rear === true ? {} : V.rear;
  // spine: half section [z, x, y] per rail (top centre, crown, side, foot, bottom inside the hull)
  const sp = B.spine.spec;
  const spT = R.spine ?? [
    [-1.6, 0, 1.86, 0.216, 1.82, 0.36, 1.66, 0.4, 1.226, 0, 1.146],
    [-2.0, 0, 1.86, 0.216, 1.82, 0.32, 1.66, 0.36, 1.281, 0, 1.201],
    [-2.4, 0, 1.86, 0.2, 1.82, 0.3, 1.66, 0.34, 1.335, 0, 1.255],
    [-3.0, 0, 1.7, 0.2, 1.66, 0.3, 1.55, 0.32, 1.42, 0, 1.36],
    [-3.6, 0, 1.63, 0.19, 1.6, 0.29, 1.52, 0.3, 1.42, 0, 1.36],
    [-4.2, 0, 1.57, 0.18, 1.55, 0.27, 1.48, 0.28, 1.4, 0, 1.34],
  ];
  sp.rails = railsOf(["s_top", "s_crown", "s_side", "s_foot", "s_bot"], spT);
  sp.stations = spT.map((r) => r[0]);
  sp.ends = {
    front: { kind: "round", length: 0.4, steps: 3, plan: 2, side: 1.5 },
    rear: { kind: "round", length: 0.5, steps: 3, plan: 2, side: 1.2 },
  };
  // centre body: half section from the trough floor's centre to the keel
  const rr = B.rear.spec;
  const rT = R.centre ?? [
    // z, floor centre, floor edge, rim in, rim out, side, ledge, belly, keel
    [
      -2.86, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 1.1, 0.4,
      0.508, -0.78, 0, -0.9,
    ],
    [
      -4.0, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 1.2, 0.4,
      0.483, -0.676, 0, -0.796,
    ],
    [
      -4.5, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 1.22, 0.4,
      0.47, -0.63, 0, -0.75,
    ],
    [
      -5.4, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 1.25, 0.4,
      0.436, -0.49, 0, -0.61,
    ],
    [
      -6.33, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 1.2, 0.4,
      0.392, -0.18, 0, -0.3,
    ],
    [
      -7.0, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 1.05, 0.4,
      0.368, -0.04, 0, -0.16,
    ],
    [
      -7.76, 0, 1.22, 0.38, 1.22, 0.45, 1.45, 0.52, 1.42, 0.53, 0.5, 0.9, 0.42,
      0.345, 0.12, 0, 0,
    ],
    [
      -8.63, 0, 1.2, 0.36, 1.2, 0.43, 1.4, 0.5, 1.38, 0.51, 0.55, 0.62, 0.55,
      0.3, 0.32, 0, 0.2,
    ],
    [
      -9.4, 0, 1.15, 0.22, 1.15, 0.27, 1.3, 0.32, 1.28, 0.33, 0.72, 0.34, 0.7,
      0.2, 0.55, 0, 0.5,
    ],
  ];
  rr.rails = railsOf(
    [
      "r_floor",
      "r_floor_edge",
      "r_rim",
      "r_rim_out",
      "r_side",
      "r_low",
      "r_belly",
      "r_keel",
    ],
    rT,
  );
  rr.stations = rT.map((r) => r[0]);
  rr.ends = {
    front: { kind: "flat", rake: -35 },
    rear: { kind: "point", length: R.tail ?? 1.35 },
  };
  rr.paint = [
    { material: "machinery", from: "r_floor", to: "r_rim", z: [-9.4, -2.86] },
  ];
  // cowls: a ring each side [z, x, y] for inner top, outer top, outer bottom, inner bottom
  const cT = R.cowl ?? [
    [-2.9, 0.6, 0.7, 0.75, 0.68, 0.85, 0.5, 0.6, 0.48],
    [-3.5, 0.58, 1.0, 0.8, 0.98, 1.1, 0.42, 0.58, 0.38],
    [-4.0, 0.58, 1.12, 0.82, 1.1, 1.2, 0.4, 0.58, 0.36],
    [-5.0, 0.57, 1.15, 0.85, 1.13, 1.27, 0.38, 0.57, 0.34],
    [-6.0, 0.57, 1.15, 0.85, 1.13, 1.3, 0.38, 0.57, 0.34],
    [-7.0, 0.57, 1.15, 0.83, 1.13, 1.15, 0.38, 0.57, 0.34],
    [-8.0, 0.56, 1.15, 0.8, 1.13, 1.0, 0.4, 0.56, 0.36],
    [-9.0, 0.56, 1.1, 0.75, 1.08, 0.9, 0.5, 0.56, 0.48],
    [-9.5, 0.56, 0.95, 0.7, 0.93, 0.78, 0.66, 0.56, 0.64],
  ];
  const cowl = {
    name: "cowl",
    kind: "rails",
    mirror: true,
    weld: { into: "rear", depth: 0.05 },
    spec: {
      mirror: false,
      rails: railsOf(["c_in_top", "c_out_top", "c_out_bot", "c_in_bot"], cT),
      stations: cT.map((r) => r[0]),
      ends: R.cowlEnds ?? {
        front: { kind: "round", length: 0.3, steps: 2, plan: 2, side: 1.5 },
        rear: { kind: "point", length: 0.35 },
      },
      material: "red",
      paint: R.cowlPaint ?? [
        {
          material: "silver",
          from: "c_in_top",
          to: "c_out_top",
          z: [-9.5, -2.9],
        },
      ],
    },
  };
  // fin: a swept plate each side, red on top, silver edges
  const fn = B.side_nacelle.spec;
  const fT = R.fin ?? [
    [-4.4, 0.9, 0.44, 1.1, 0.44, 1.08, 0.24, 0.9, 0.24],
    [-5.0, 0.9, 0.44, 1.55, 0.44, 1.53, 0.24, 0.9, 0.24],
    [-5.8, 0.9, 0.44, 2.1, 0.44, 2.08, 0.24, 0.9, 0.24],
    [-6.1, 0.9, 0.44, 2.1, 0.44, 2.08, 0.24, 0.9, 0.24],
    [-7.0, 0.9, 0.44, 1.5, 0.44, 1.48, 0.24, 0.9, 0.24],
    [-7.6, 0.9, 0.44, 1.0, 0.44, 0.98, 0.24, 0.9, 0.24],
  ];
  fn.rails = railsOf(["n_in_top", "n_out_top", "n_out_bot", "n_in_bot"], fT);
  fn.stations = fT.map((r) => r[0]);
  fn.paint = [
    { material: "red", from: "n_in_top", to: "n_out_top", z: [-7.6, -4.4] },
  ];
  // machinery blocks in the trough: a core and a rod each side, dark
  const zs = R.blockZ ?? [-4.7, -6.5, -9.0];
  const core = {
    name: "mach_core",
    kind: "rails",
    weld: { into: "rear", depth: 0.03 },
    spec: {
      mirror: false,
      rails: boxRails(-0.14, 0.14, 1.18, R.coreTop ?? 1.4, zs),
      stations: zs,
      ends: { front: "flat", rear: "flat" },
      material: "machinery",
    },
  };
  const rod = {
    name: "mach_rod",
    kind: "rails",
    mirror: true,
    weld: { into: "rear", depth: 0.03 },
    spec: {
      mirror: false,
      rails: boxRails(0.22, 0.32, 1.18, R.rodTop ?? 1.36, zs),
      stations: zs,
      ends: { front: "flat", rear: "flat" },
      material: R.rodMaterial ?? "nozzle",
    },
  };
  c.bodies.push(cowl, core, rod);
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
