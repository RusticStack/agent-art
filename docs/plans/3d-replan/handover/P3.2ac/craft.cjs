// mk-ac.cjs <in K9.json> <out.json> [variant json]: the multi-view craft's volumes and parts restated (P3.2ac)
// Metres; Y up, nose +Z, the craft's left +X.
const fs = require("fs");
const [inF, outF, varF] = process.argv.slice(2);
const V = varF ? JSON.parse(fs.readFileSync(varF, "utf8")) : {};
const c = JSON.parse(fs.readFileSync(inF, "utf8"));
const B = Object.fromEntries(c.bodies.map((b) => [b.name, b]));
const r2 = (v) => Math.round(v * 1000) / 1000;
const lerp = (tab, z) => {
  if (z <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++)
    if (z <= tab[i][0]) {
      const [z0, a] = tab[i - 1];
      const [z1, b] = tab[i];
      return a + ((b - a) * (z - z0)) / (z1 - z0);
    }
  return tab[tab.length - 1][1];
};
// a rail's x and y at z (linear between its points)
const at = (rail, z) => {
  const P = rail.points;
  if (z <= P[0][2]) return [P[0][0], P[0][1]];
  for (let i = 1; i < P.length; i++)
    if (z <= P[i][2] + 1e-9) {
      const f = (z - P[i - 1][2]) / (P[i][2] - P[i - 1][2]);
      return [
        P[i - 1][0] + f * (P[i][0] - P[i - 1][0]),
        P[i - 1][1] + f * (P[i][1] - P[i - 1][1]),
      ];
    }
  const l = P[P.length - 1];
  return [l[0], l[1]];
};

// ---------------------------------------------------------------- hull
const h = B.hull.spec;
const R = Object.fromEntries(h.rails.map((r) => [r.name, r]));
const cz = V.canopyZ ?? [-1.9, 1.25];
h.stations = [...new Set([...h.stations, ...cz])].sort((a, b) => a - b);
const S = h.stations;
// canopy foot: the narrow glass seen from above (half width at z), on the top line less a little
const cHalf = V.canopyHalf ?? [
  [cz[0], 0],
  [-1.75, 0.3],
  [-1.3, 0.47],
  [-0.5, 0.52],
  [0.3, 0.49],
  [0.75, 0.4],
  [1.0, 0.28],
  [cz[1], 0],
];
const zIn = S.filter((z) => z >= cz[0] - 1e-9 && z <= cz[1] + 1e-9);
R.canopy_foot.points = zIn.map((z) => {
  const w = lerp(cHalf, z);
  const top = at(R.top_centre, z)[1];
  return [r2(w), r2(top - 0.04 * (w / 0.48)), z];
});
R.canopy_foot.with = [
  { rail: "top_centre", from: cz[1], to: 9.71 },
  { rail: "top_centre", from: -4.5, to: cz[0] },
];
// the frame round the glass: spine_foot comes in to the frame's edge round the canopy
const frame = V.frame ?? 0.14;
R.spine_foot.points = R.spine_foot.points.map((p) => {
  const z = p[2];
  if (z < -2.94 || z > 1.95) return p;
  const w = Math.max(lerp(cHalf, z), 0.32) + frame;
  const top = at(R.top_centre, z)[1];
  return [r2(w), r2(top - 0.1 - 0.15 * (w / 0.62)), z];
});
// deck channels: a sunk channel along the hood line each side of the spine
const chX = V.channelX ?? [
  [-4.5, 0.53],
  [-3.81, 0.66],
  [-2.94, 0.85],
  [-2.4, 0.92],
  [0.47, 0.95],
  [1.52, 0.92],
  [1.95, 0.88],
  [2.86, 0.82],
  [3.77, 0.78],
  [4.68, 0.74],
  [5.59, 0.7],
  [6.51, 0.66],
  [7.42, 0.6],
  [8.33, 0.55],
  [9.23, 0.47],
  [9.71, 0.36],
];
const chW = V.channelW ?? 0.06;
const chD = V.channelDepth ?? [
  [-4.5, 0.05],
  [9.0, 0.05],
  [9.71, 0],
];
const surf = (x, z) => {
  const a = at(R.spine_foot, z);
  const b = at(R.crown, z);
  const f = Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0])));
  return a[1] + f * (b[1] - a[1]);
};
const ch = { ch_in: [], ch_floor: [], ch_out: [] };
for (const z of S) {
  const x = lerp(chX, z);
  const d = lerp(chD, z);
  ch.ch_in.push([r2(x - chW), r2(surf(x - chW, z)), z]);
  ch.ch_floor.push([r2(x), r2(surf(x, z) - d), z]);
  ch.ch_out.push([r2(x + chW), r2(surf(x + chW, z)), z]);
}
if (!V.noChannels) {
  const i = h.rails.findIndex((r) => r.name === "crown");
  h.rails.splice(
    i,
    0,
    ...["ch_in", "ch_floor", "ch_out"].map((n) => ({ name: n, points: ch[n] })),
  );
}
// wing underside: a thin sheet at y -0.45 from the hull's lower body out to the pod
const wb = V.wingBot ?? -0.45;
const wbt = {
  0.47: [2.62, wb + 0.03],
  1.08: [2.02, wb + 0.03],
  1.52: [1.86, wb + 0.03],
  1.95: [1.7, wb],
  2.86: [1.45, -0.5],
};
R.wing_bot.points = R.wing_bot.points.map((p) => {
  const z = p[2];
  if (z >= -2.4 && z <= 0.3) return [3.47, wb, z];
  if (wbt[z]) return [...wbt[z], z];
  return p;
});
const flt = V.flank ?? [0.62, -0.48];
const fl = { 1.95: [0.62, -0.55], 2.86: [0.55, -0.56] };
R.flank_low.points = R.flank_low.points.map((p) => {
  const z = p[2];
  if (z >= -2.4 && z <= 1.52) return [...flt, z];
  if (fl[z]) return [...fl[z], z];
  return p;
});
// rails need points at the new stations? (linear between points: no)
h.ends.front = {
  kind: "round",
  length: V.noseLength ?? 1.0,
  steps: 4,
  plan: V.nosePlan ?? 2.2,
  side: V.noseSide ?? 1.2,
};
h.drawn = h.drawn.filter(
  (d) => !["hood", "blister", "flank hollow"].includes(d.name),
);
h.material = "silver";
h.paint = [
  { material: "shadow", from: "wing_bot", to: "flank_low", z: [-2.4, 1.95] },
  ...(V.noLeadShadow
    ? []
    : [
        {
          material: "shadow",
          from: "wing_top",
          to: "wing_bot",
          z: V.leadShadowZ ?? [0.3, 2.86],
        },
      ]),
  {
    material: "machinery",
    from: "flank_low",
    to: "keel",
    z: V.bellyZ ?? [-2.4, 2.86],
  },
  ...(V.noChannels
    ? []
    : [{ material: "groove", from: "ch_in", to: "ch_out", z: [-4.5, 9.71] }]),
];

// ---------------------------------------------------------------- canopy
const cs = B.canopy.spec;
cs.row = { rail: "canopy_foot", from: cz[0], to: cz[1] };
cs.crown = V.crown ?? [
  [cz[1], 0],
  [1.0, 0.22],
  [0.5, 0.45],
  [0, 0.57],
  [-0.6, 0.63],
  [-1.2, 0.6],
  [-1.5, 0.45],
  [cz[0], 0],
];
delete cs.fair;
cs.height = 0.7;
cs.walls = V.walls ?? 84;

// ---------------------------------------------------------------- spine behind the canopy (silver)
const spZ = V.spineZ ?? [-1.6, -2.0, -2.4, -2.7, -3.0];
const spTop = V.spineTop ?? [
  [-1.6, 1.86],
  [-2.3, 1.92],
  [-2.6, 1.8],
  [-3.0, 1.66],
];
const spHalf = V.spineHalf ?? [
  [-1.6, 0.36],
  [-2.0, 0.32],
  [-3.0, 0.3],
];
const hullTop = (z) => at(R.top_centre, z)[1];
const sp = (name, f) => ({
  name,
  points: spZ.map((z) => [...f(z), z].map(r2)),
});
const spine = {
  name: "spine",
  kind: "rails",
  weld: { into: "hull", depth: 0.05 },
  spec: {
    rails: [
      sp("s_top", (z) => [0, lerp(spTop, z)]),
      sp("s_crown", (z) => [0.6 * lerp(spHalf, z), lerp(spTop, z) - 0.04]),
      sp("s_side", (z) => [lerp(spHalf, z), lerp(spTop, z) - 0.2]),
      sp("s_foot", (z) => [lerp(spHalf, z) + 0.04, hullTop(z) - 0.12]),
      sp("s_bot", (z) => [0, hullTop(z) - 0.2]),
    ],
    stations: spZ,
    ends: {
      front: {
        kind: "round",
        length: V.spineNose ?? 0.4,
        steps: 3,
        plan: 2,
        side: 1.5,
      },
      rear: "flat",
    },
    material: "silver",
  },
};

// ---------------------------------------------------------------- second glass near the nose
const gz = [6.25, 6.6, 7.0, 7.4, 7.65];
const gHalf = [
  [6.25, 0.12],
  [6.6, 0.26],
  [7.0, 0.27],
  [7.4, 0.2],
  [7.65, 0.1],
];
const gr = (name, f) => ({ name, points: gz.map((z) => [...f(z), z].map(r2)) });
const noseGlass = {
  name: "nose_glass",
  kind: "rails",
  weld: { into: "hull", depth: 0.04 },
  spec: {
    rails: [
      gr("g_top", (z) => [0, hullTop(z) + 0.1]),
      gr("g_side", (z) => [0.7 * lerp(gHalf, z), hullTop(z) + 0.06]),
      gr("g_foot", (z) => [lerp(gHalf, z), hullTop(z) - 0.06]),
      gr("g_bot", (z) => [0, hullTop(z) - 0.12]),
    ],
    stations: gz,
    ends: {
      front: { kind: "round", length: 0.25, steps: 2, plan: 2, side: 1.5 },
      rear: { kind: "round", length: 0.15, steps: 2, plan: 2, side: 1.5 },
    },
    material: "canopy_glass",
  },
};

// ---------------------------------------------------------------- pods
const p = B.pod.spec;
const pt = (name, u, v) => ({ name, u, v });
const mid = p.section.points;
const front = V.podFront ?? [
  pt("in_wing_top", 0.04, 0.74),
  pt("in_upper", 0.17, 0.9),
  pt("hood_in", 0.36, 0.99),
  pt("hood_mid", 0.5, 1),
  pt("hood_out", 0.64, 0.99),
  pt("out_top", 0.8, 0.86),
  pt("out_side", 1, 0.55),
  pt("out_low", 0.93, 0.2),
  pt("bot_out", 0.7, 0),
  pt("bot_in", 0.35, 0.07),
  pt("in_low", 0.08, 0.25),
  pt("in_wing_bot", 0, 0.5),
];
delete p.section;
p.sections = [
  { at: -2.6, points: mid },
  { at: V.podMidEnd ?? 1.9, points: mid },
  { at: 3.6, points: front },
];
// the wing's bottom meets the pod's inner side at y wb
const ib = mid.find((q) => q.name === "in_wing_bot");
ib.v = r2((wb + 1.33) / 1.61);
p.guides = {
  inner: V.inner ?? [
    [-2.6, 3.6],
    [-2.4, 3.47],
    [0.3, 3.47],
    [1.2, 3.55],
    [1.9, 3.62],
    [2.4, 3.7],
    [2.8, 3.78],
    [3.6, 3.9],
  ],
  outer: V.outer ?? [
    [-2.6, 5.1],
    [-2.4, 5.15],
    [0.5, 5.2],
    [1.2, 5.15],
    [1.9, 5.04],
    [2.4, 4.93],
    [2.8, 4.82],
    [3.6, 4.66],
  ],
  top: V.top ?? [
    [-2.6, 0.1],
    [-1.5, 0.25],
    [1.2, 0.28],
    [2.0, 0.16],
    [2.8, -0.02],
    [3.6, -0.25],
  ],
  bottom: V.bottom ?? [
    [-2.6, -1.0],
    [-2.4, -1.05],
    [-1.5, -1.22],
    [-0.6, -1.3],
    [0.3, -1.33],
    [1.2, -1.35],
    [2.0, -1.33],
    [2.8, -1.25],
    [3.6, -1.12],
  ],
};
p.stations = V.podZ ?? [-2.6, -2.4, -1.5, -0.6, 0.3, 1.2, 1.9, 2.4, 2.8, 3.6];
p.ends = {
  front: {
    kind: "flat",
    rake: V.rake ?? 35,
    sweep: V.sweep ?? 15,
    inset: V.inset ?? 0.14,
    recess: V.recess ?? 0.35,
  },
  rear: { kind: "flat", inset: 0.1, recess: 0.12 },
};
p.material = "silver";
p.paint = [
  { material: "lip_red", end: "front", part: "recess" },

  { material: "mouth", end: "front", part: "cap" },
  { material: "machinery", end: "rear", part: "all" },
];

// nozzles: two round cans behind each pod (back picture), separate bodies welded into the pod
const ring = (cx, cy, r, zs, n = 10) => {
  const rails = [];
  for (let k = 0; k < n; k++) {
    const a = (2 * Math.PI * k) / n + Math.PI / 2;
    rails.push({
      name: `n${k}`,
      points: zs.map((z) => [
        r2(cx + r(z) * Math.cos(a)),
        r2(cy + r(z) * Math.sin(a)),
        z,
      ]),
    });
  }
  return rails;
};
const nz = [-2.35, -2.6, -2.85, -3.0];
const nr = (r0) => (z) => (z < -2.9 ? r0 * 0.92 : r0);
const nozzle = (name, cx, cy, r0) => ({
  name,
  kind: "rails",
  mirror: true,
  weld: { into: "hull", depth: 0.05 },
  spec: {
    mirror: false,
    rails: ring(cx, cy, nr(r0), nz),
    stations: nz,
    ends: { front: "flat", rear: { kind: "flat", inset: 0.06, recess: 0.12 } },
    material: "nozzle",
    paint: [
      { material: "mouth", end: "rear", part: "recess" },
      { material: "mouth", end: "rear", part: "cap" },
    ],
  },
});

// ---------------------------------------------------------------- rear: machinery spine between red cowls
const rs = B.rear.spec;
const rz = rs.stations;
const rTop = V.rearTop ?? [
  [-2.86, 1.58],
  [-4.0, 1.58],
  [-5.4, 1.56],
  [-7.0, 1.5],
  [-8.3, 1.42],
  [-8.63, 1.38],
];
const cowlTop = V.cowlTop ?? [
  [-2.86, 1.34],
  [-7.0, 1.36],
  [-8.63, 1.26],
];
const cowlOut = V.cowlOut ?? [
  [-2.86, 1.15],
  [-4.0, 1.06],
  [-6.33, 1.02],
  [-7.76, 0.96],
  [-8.63, 0.9],
];
const RR = Object.fromEntries(rs.rails.map((r) => [r.name, r]));
const rr = (name, f) => ({ name, points: rz.map((z) => [...f(z), z].map(r2)) });
rs.rails = [
  rr("r_top", (z) => [0, lerp(rTop, z)]),
  rr("r_crown", (z) => [0.34, lerp(rTop, z) - 0.06]),
  rr("r_groove", (z) => [0.44, lerp(cowlTop, z) - 0.32]),
  rr("r_cowl_top", (z) => [0.62, lerp(cowlTop, z)]),
  rr("r_shoulder", (z) => [lerp(cowlOut, z) - 0.1, lerp(cowlTop, z) - 0.14]),
  rr("r_cowl", (z) => [lerp(cowlOut, z), 1.0]),
  RR.r_low,
  RR.r_belly,
  RR.r_keel,
];
rs.material = "silver";
rs.paint = [
  { material: "machinery", from: "r_top", to: "r_groove", z: [-8.63, -2.86] },
  { material: "red", from: "r_groove", to: "r_low", z: [-8.63, -2.86] },
];
B.side_nacelle.spec.material = V.finMaterial ?? "silver";
const finDy = V.finDy ?? -0.4;
for (const r of B.side_nacelle.spec.rails)
  r.points = r.points.map((q) => [q[0], r2(q[1] + finDy), q[2]]);

c.bodies.push(
  spine,
  noseGlass,
  nozzle("nozzle_in", 4.3, -0.23, 0.29),
  nozzle("nozzle_out", 4.93, -0.34, 0.29),
);
if (V.drop) c.bodies = c.bodies.filter((b) => !V.drop.includes(b.name));

c.materials = {
  silver: { colour: "#aeb3b9", roughness: 0.3, metallic: 0.6 },
  red: { colour: "#b3262d", roughness: 0.35, metallic: 0.2 },
  lip_red: { colour: "#c8323a", roughness: 0.35, metallic: 0.2 },
  mouth: { colour: "#3a0d10", roughness: 0.8, metallic: 0 },
  shadow: { colour: "#3b3e44", roughness: 0.6, metallic: 0.3 },
  groove: { colour: "#5d6168", roughness: 0.5, metallic: 0.4 },
  machinery: { colour: "#4b4740", roughness: 0.6, metallic: 0.6 },
  nozzle: { colour: "#6b6e73", roughness: 0.4, metallic: 0.7 },
  canopy_glass: {
    colour: "#c07a2a",
    roughness: 0.05,
    metallic: 0,
    glass: { transmission: 0.5, ior: 1.5, thickness: 0.01, tint: "#c98a3a" },
  },
};
fs.writeFileSync(outF, JSON.stringify(c, null, 1));
console.log("wrote", outF);
