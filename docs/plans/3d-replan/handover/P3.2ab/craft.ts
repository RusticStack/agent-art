// P3.2ab (not product code): writes <out>.json, the multi-view craft as rails bodies. Numbers read off
// the outlines (outl.txt) and the pictures; each rail names its picture line in the comments.
import fs from "node:fs";
// Run: node docs/plans/3d-replan/handover/P3.2ab/craft.ts <out dir> <name>
const P = process.argv[2] ?? ".";
const out = process.argv[3] ?? "craft";
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
type V2 = [number, number];
const lerp = (tab: V2[], z: number) => {
  // tab: [z, v] sorted by z descending or ascending
  const t = [...tab].sort((a, b) => a[0] - b[0]);
  if (z <= t[0][0]) return t[0][1];
  if (z >= t[t.length - 1][0]) return t[t.length - 1][1];
  for (let i = 1; i < t.length; i++)
    if (z <= t[i][0]) {
      const [z0, v0] = t[i - 1];
      const [z1, v1] = t[i];
      return v0 + ((v1 - v0) * (z - z0)) / (z1 - z0);
    }
  return t[t.length - 1][1];
};
const TIP: [number, number, number] = [0, -0.03, 10.82];
// left picture, centre-body outline: top and keel (z, y)
const TOP: V2[] = [
  [10.27, 0.09],
  [9.72, 0.21],
  [9.17, 0.32],
  [8.62, 0.44],
  [8.07, 0.54],
  [7.52, 0.6],
  [6.96, 0.65],
  [6.4, 0.71],
  [5.85, 0.76],
  [5.29, 0.82],
  [4.73, 0.87],
  [4.17, 0.93],
  [3.62, 0.97],
  [3.06, 1.01],
  [2.5, 1.05],
  [1.94, 1.09],
  [1.38, 1.12],
  [0.82, 1.16],
  [0.26, 1.2],
  [-0.29, 1.24],
  [-0.85, 1.28],
  [-1.41, 1.32],
  [-1.97, 1.4],
  [-2.52, 1.47],
  [-3.08, 1.53],
  [-4.19, 1.52],
  [-4.75, 1.51],
];
const KEEL: V2[] = [
  [10.51, -0.08],
  [9.95, -0.19],
  [9.4, -0.3],
  [8.85, -0.4],
  [8.3, -0.51],
  [7.75, -0.59],
  [7.2, -0.68],
  [6.65, -0.77],
  [6.09, -0.83],
  [5.53, -0.88],
  [4.97, -0.93],
  [4.41, -0.99],
  [3.85, -1.04],
  [3.33, -1.24],
  [2.78, -1.3],
  [2.22, -1.34],
  [1.66, -1.39],
  [1.1, -1.42],
  [0.54, -1.4],
  [-0.02, -1.39],
  [-0.58, -1.38],
  [-1.13, -1.34],
  [-1.69, -1.25],
  [-2.24, -1.17],
  [-2.8, -1.09],
  [-3.36, -1.01],
  [-3.91, -0.93],
  [-4.47, -0.85],
];
// left picture, the long side line from the nose back (deck corner height)
const EDGE_Y: V2[] = [
  [10.77, 0],
  [10.04, 0.06],
  [9.06, 0.14],
  [8.34, 0.19],
  [7.36, 0.27],
  [6.39, 0.34],
  [5.41, 0.39],
  [4.44, 0.44],
  [3.46, 0.49],
  [2.48, 0.54],
  [1.5, 0.59],
  [0.53, 0.64],
  [-0.45, 0.69],
  [-1.43, 0.74],
  [-2.4, 0.77],
  [-3.37, 0.78],
  [-4.5, 0.78],
];
// top picture: the hood band's feet (x) and left picture: their height
const SPINE_X: V2[] = [
  [10.65, 0.05],
  [10.4, 0.12],
  [10.11, 0.2],
  [9.1, 0.4],
  [8.1, 0.44],
  [7.0, 0.47],
  [5.5, 0.48],
  [4.5, 0.5],
  [3.5, 0.53],
  [2.5, 0.6],
  [1.93, 0.66],
  [1.52, 0.8],
  [0.47, 0.95],
  [-2.2, 0.95],
  [-2.94, 0.8],
  [-3.36, 0.6],
  [-4.5, 0.4],
];
const SPINE_Y: V2[] = [
  [9.02, 0.21],
  [8.03, 0.35],
  [7.03, 0.49],
  [6.03, 0.62],
  [5.03, 0.72],
  [4.03, 0.82],
  [3.03, 0.87],
  [2.02, 0.92],
];
// top picture: the hull's own plan (deck corner x), under the wing glove
const SHOULDER_X: V2[] = [
  [10.65, 0.13],
  [10.4, 0.3],
  [9.71, 0.56],
  [10.11, 0.45],
  [9.23, 0.76],
  [8.33, 0.98],
  [7.42, 1.16],
  [6.51, 1.28],
  [5.59, 1.33],
  [-1.0, 1.33],
  [-2.2, 1.3],
  [-2.94, 1.22],
  [-3.36, 1.12],
  [-4.5, 0.85],
];
// top picture: the plan edge (wing leading edge, pod inner side, trailing edge)
const WING_X: V2[] = [
  [6.51, 1.28],
  [5.59, 1.45],
  [4.68, 1.57],
  [3.77, 1.69],
  [2.86, 1.83],
  [1.95, 2.04],
  [1.08, 2.32],
  [0.47, 2.91],
  [0.3, 3.47],
  [-2.4, 3.47],
  [-2.84, 2.52],
  [-3.81, 1.93],
  [-4.5, 1.6],
];
// top picture: the canopy's foot (teardrop), half widths
const CANOPY_X: V2[] = [
  [1.52, 0],
  [1.08, 0.5],
  [0.47, 0.62],
  [0.3, 0.64],
  [-0.6, 0.68],
  [-1.5, 0.62],
  [-2.2, 0.53],
  [-2.72, 0.38],
  [-2.94, 0],
];

const STATIONS = [
  -4.5, -3.81, -2.94, -2.84, -2.4, -1.5, -0.6, 0.3, 0.47, 1.08, 1.52, 1.95,
  2.86, 3.77, 4.68, 5.59, 6.51, 7.42, 8.33, 9.23, 9.71, 10.11, 10.4, 10.65,
  10.82,
];
const top = (z: number) => lerp(TOP, z);
const keel = (z: number) => lerp(KEEL, z);
const spineX = (z: number) => lerp(SPINE_X, z);
const shoulderX = (z: number) => lerp(SHOULDER_X, z);
const shoulderY = (z: number) => lerp(EDGE_Y, z);
// P3.2ab: a softly crowned top. Front picture: the deck 1.12 m at the centre, 1.1 at x 0.38, 0.97 at
// x 0.94, 0.7 at the hood edge x 1.33: the fall goes as (x / edge)^2.2 of the whole drop. The deck
// stops at 1.15 m (behind it the spine and canopy rise above it).
const deck = (z: number) => Math.min(top(z), 1.15);
const crownY = (x: number, z: number) =>
  deck(z) - (deck(z) - shoulderY(z)) * Math.pow(x / shoulderX(z), 2.2);
const spineY = (z: number) => crownY(spineX(z), z);
const crownX = (z: number) => spineX(z) + 0.55 * (shoulderX(z) - spineX(z));
const wingX = (z: number) => lerp(WING_X, z);
// front picture: the wing's top falls from the flank to the pod; its bottom
// P3.2ab: the wing top falls from the hull's shoulder to the pod's top inner edge (front picture:
// wing top 0.27 near the hull, 0.07 to 0.14 at the pod), no step at either end
const POD_WING_TOP = 0.14;
const wingTopAt = (x: number, z: number) => {
  const base = shoulderY(z) - 0.03;
  const t = Math.max(0, Math.min(1, (x - 1.33) / (3.47 - 1.33)));
  return base + (POD_WING_TOP - base) * Math.sqrt(t);
};
const wingTopY = (z: number) => wingTopAt(wingX(z), z);
// top + back pictures: the wing thins behind the pod to its trailing edge
const THICK: V2[] = [
  [-4.5, 0.22],
  [-2.84, 0.4],
  [-2.4, 0.74],
];
// front picture: the wing bottom -0.5 at the hull, -0.73 at the pod (a thick root)
const wingBotY = (z: number) =>
  z < -2.4
    ? wingTopY(z) - lerp(THICK, z)
    : Math.max(-0.5 - 0.1 * (wingX(z) - 1.33), 0.5 * keel(z));
// top + front pictures: the nacelle on the wing root (top x, its outer foot on the wing top)
const NAC_X: V2[] = [
  [-2.84, 1.66],
  [-2.4, 1.82],
  [-1.5, 1.9],
  [-0.6, 1.9],
  [1.08, 1.85],
  [1.95, 1.72],
  [2.86, 1.55],
];
const NAC_Y: V2[] = [
  [-2.84, 0.66],
  [-2.4, 0.7],
  [1.08, 0.7],
  [1.95, 0.66],
  [2.86, 0.57],
];
const NAC_Z = [-2.84, -2.4, -1.5, -0.6, 0.3, 0.47, 1.08, 1.52, 1.95, 2.86];
const nacOutX = (z: number) => Math.min(lerp(NAC_X, z) + 0.32, wingX(z) - 0.12);
const nacOutY = (z: number) => wingTopAt(nacOutX(z), z) + 0.02;
const shared = (z: number) => z <= 0.3 + 1e-9 && z >= -2.4 - 1e-9;
const trailing = (z: number) => z < -2.4;
const wingBotX = (z: number) =>
  shared(z) || trailing(z)
    ? wingX(z)
    : Math.max(wingX(z) - 0.45, shoulderX(z) - 0.05);
// front picture: the hull's V; the flank break where the wing's bottom meets it
const flankY = (z: number) => wingBotY(z) - 0.02;
const flankX = (z: number) =>
  0.9 * (shoulderX(z) / 1.33) * (1 - flankY(z) / keel(z));

const body = STATIONS.filter((z) => z < 10.82);
const pts = (f: (z: number) => [number, number], zs = body) => [
  ...zs.map((z) => [r4(f(z)[0]), r4(f(z)[1]), z]),
  TIP,
];
const nose = (from: number) => ({ rail: "shoulder", from, to: 10.82 });

const hull = {
  name: "hull",
  kind: "rails",
  spec: {
    rails: [
      // left picture: the top line of the centre body
      { name: "top_centre", points: pts((z) => [0, top(z)]) },
      // top picture: the canopy's foot; rises out of the centre line at its front and back
      {
        name: "canopy_foot",
        points: pts(
          (z) => {
            const x = lerp(CANOPY_X, z);
            return [x, top(z) - 0.06 * (x / 0.68)];
          },
          body.filter((z) => z >= -2.94 && z <= 1.52),
        ),
        with: [
          { rail: "top_centre", from: 1.52, to: 10.82 },
          { rail: "top_centre", from: -4.5, to: -2.94 },
        ],
      },
      // top + left pictures: the hood band's foot, then round the canopy, then the rear deck
      {
        name: "spine_foot",
        points: pts((z) => [spineX(z), spineY(z)]),
      },
      // front picture: the crown's fall between the hood band and the hood edge
      { name: "crown", points: pts((z) => [crownX(z), crownY(crownX(z), z)]) },
      // left picture: the long side line; top picture: the hull's plan (deck corner)
      {
        name: "shoulder",
        points: pts((z) => [shoulderX(z), shoulderY(z)]),
      },
      // top + front pictures: the nacelle's crest and its outer foot, out of the shoulder
      {
        name: "nac_top",
        points: [
          ...NAC_Z.map((z) => [r4(lerp(NAC_X, z)), r4(lerp(NAC_Y, z)), z]),
        ],
        with: [
          { rail: "shoulder", from: 3.77, to: 10.82 },
          { rail: "shoulder", from: -4.5, to: -2.94 },
        ],
      },
      {
        name: "nac_out",
        points: [...NAC_Z.map((z) => [r4(nacOutX(z)), r4(nacOutY(z)), z])],
        with: [
          { rail: "shoulder", from: 3.77, to: 10.82 },
          { rail: "shoulder", from: -4.5, to: -2.94 },
        ],
      },
      // top picture: the plan edge (wing leading edge, pod side, trailing edge); front: wing top
      {
        name: "wing_top",
        points: pts(
          (z) => [wingX(z), wingTopY(z)],
          body.filter((z) => z < 6.51),
        ),
        with: [nose(6.51)],
      },
      // front picture: the wing's lower edge
      {
        name: "wing_bot",
        points: pts(
          (z) => [wingBotX(z), wingBotY(z)],
          body.filter((z) => z < 6.51),
        ),
        with: [nose(6.51)],
      },
      // front picture: where the wing's bottom meets the hull's V (flank break)
      { name: "flank_low", points: pts((z) => [flankX(z), flankY(z)]) },
      // left picture: the keel line of the centre body
      { name: "keel", points: pts((z) => [0, keel(z)]) },
    ],
    stations: STATIONS,
    ends: { front: "point", rear: "flat" },
    drawn: [
      // top picture: the hood character line
      {
        name: "hood",
        line: [
          [0.1, 10.3],
          [0.55, 6.5],
          [0.95, 3],
          [1.08, 1.6],
        ],
        kind: "raised",
        by: 0.03,
      },
      // persp + top: the hollow on the flank behind the wing root
      {
        name: "flank hollow",
        line: [
          [1.2, 3.6],
          [1.45, 2.8],
          [1.45, -0.8],
          [1.2, -0.8],
          [1.2, 3.6],
        ],
        kind: "sunk",
        by: 0.05,
      },
      // top picture: the blister ahead of the canopy and the hatch behind the hood band
      {
        name: "blister",
        line: [
          [0.2, 7.6],
          [0.28, 6.9],
          [0.2, 6.3],
          [-0.2, 6.3],
          [-0.28, 6.9],
          [-0.2, 7.6],
          [0.2, 7.6],
        ],
        kind: "raised",
        by: 0.06,
        mirror: false,
      },
      {
        name: "hatch",
        line: [
          [-0.43, 3.3],
          [0.43, 3.3],
          [0.43, 1.95],
          [-0.43, 1.95],
          [-0.43, 3.3],
        ],
        kind: "raised",
        by: 0.02,
        mirror: false,
      },
    ],
    outlines: ["top_body", "left_cb", "front_body"],
  },
};

// P3.2ab pod: a closed ring of 11 rails sharing the wing's tip face (wing_top, wing_bot) over the
// wing's chord at the pod, z -2.4 to 0.3; the last station is the mouth ring, raked so the hood
// falls forward over a low mouth.
const POD_Z = [-2.6, -2.4, -1.5, -0.6, 0.3, 1.2, 1.9, 2.4, 2.8, 3.65];
const POD_END = 3.65;
// top picture: pod inner and outer plan; left picture: its top falling to the hood's tip, bottom
const P_IN: V2[] = [
  [-2.6, 3.62],
  [-2.4, 3.47],
  [1.2, 3.47],
  [1.9, 3.5],
  [2.4, 3.56],
  [2.8, 3.62],
];
const P_OUT: V2[] = [
  [-2.6, 5.12],
  [-2.4, 5.17],
  [0.3, 5.19],
  [1.2, 5.2],
  [1.9, 5.1],
  [2.4, 4.9],
  [2.8, 4.72],
];
const P_TOP: V2[] = [
  [-2.6, 0.27],
  [1.2, 0.28],
  [1.9, 0.21],
  [2.4, 0.13],
  [2.8, 0.05],
];
const P_BOT: V2[] = [
  [-2.6, -1.15],
  [-2.4, -1.18],
  [-1.5, -1.28],
  [-0.6, -1.33],
  [0.3, -1.36],
  [1.2, -1.38],
  [1.9, -1.38],
  [2.4, -1.36],
  [2.8, -1.3],
];
// front picture: the pod's section (fractions across its width and height) and the mouth's surround
const ring: { name: string; u: number; v: number; m: [number, number] }[] = [
  { name: "p_in_top", u: 0.04, v: 0.8, m: [3.95, -0.4] },
  { name: "p_top_in", u: 0.28, v: 0.96, m: [4.02, -0.26] },
  { name: "p_crest", u: 0.5, v: 1, m: [4.3, -0.24] },
  { name: "p_top_out", u: 0.77, v: 0.92, m: [4.58, -0.26] },
  { name: "p_out_top", u: 0.96, v: 0.71, m: [4.68, -0.38] },
  { name: "p_out_mid", u: 1, v: 0.54, m: [4.75, -0.62] },
  { name: "p_out_bot", u: 0.95, v: 0.3, m: [4.78, -0.9] },
  { name: "p_bot_out", u: 0.77, v: 0.02, m: [4.68, -1.08] },
  { name: "p_bot_in", u: 0.32, v: 0.11, m: [4.1, -1.06] },
  { name: "p_in_low", u: 0.1, v: 0.22, m: [3.9, -0.92] },
  { name: "p_in_bot", u: 0.01, v: 0.49, m: [3.88, -0.68] },
];
const pod = {
  name: "pod",
  kind: "rails",
  spec: {
    mirror: false,
    rails: ring.map((r) => ({
      name: r.name,
      points: POD_Z.map((z) => {
        if (z === POD_END) return [r.m[0], r.m[1], z];
        const xi = lerp(P_IN, z);
        const xo = lerp(P_OUT, z);
        const yt = lerp(P_TOP, z);
        const yb = lerp(P_BOT, z);
        return [r4(xi + r.u * (xo - xi)), r4(yb + r.v * (yt - yb)), z];
      }),
    })),
    stations: POD_Z,
    shares: { rail: "wing_top", of: "hull", from: -2.4, to: 0.3 },
    ends: {
      // left + front pictures: the mouth face leans back 52 deg from its top at z 4.2 to its foot at 3.1
      front: { kind: "flat", rake: 52.6, inset: 0.1, recess: 0.1 },
      // back picture: the engine face, a recess in the rear block
      rear: { kind: "flat", inset: 0.1, recess: 0.3 },
    },
    outlines: ["top_pod", "left_pod2", "front_pod"],
  },
};

const canopy = {
  name: "canopy",
  kind: "canopy",
  spec: {
    on: "hull",
    row: { rail: "canopy_foot", from: -2.94, to: 1.52 },
    // left picture: the glass top over its foot, highest at z -1.2 (behind the foot's widest
    // point), falling steeply into the spine behind; front picture: a round dome
    height: 0.61,
    n: 2.4,
    sink: 0.05,
    facets: { across: 4 },
    crown: [
      [1.52, 0],
      [1.08, 0.2],
      [0.5, 0.42],
      [0, 0.55],
      [-0.6, 0.6],
      [-1.2, 0.61],
      [-1.8, 0.52],
      [-2.4, 0.3],
      [-2.94, 0],
    ],
    walls: 80,
  },
};

// P3.2ab rear block: a mirrored rails body welded into the hull. Top picture: its plan (half widths);
// left picture: its top line and the aft body's keel; back picture: its section (a crowned top,
// the cowl's side widest at y 1.05, a lower side falling in to the keel). The tail cone tapers
// from its rear face to a point.
const RZ = [-2.86, -4.0, -4.5, -5.4, -6.33, -7.0, -7.76, -8.3, -8.63];
const R_W: V2[] = [
  [-2.86, 1.27],
  [-3.62, 1.22],
  [-4.24, 1.2],
  [-5.49, 1.08],
  [-6.49, 0.96],
  [-7.5, 0.88],
  [-8.25, 0.83],
  [-8.63, 0.75],
];
const R_TOP: V2[] = [
  [-2.86, 1.6],
  [-4.0, 1.8],
  [-5.4, 1.8],
  [-7.02, 1.6],
  [-8.48, 1.4],
  [-8.63, 1.35],
];
const R_KEEL: V2[] = [
  [-2.86, -0.9],
  [-4.5, -0.75],
  [-5.4, -0.61],
  [-6.33, -0.3],
  [-7.76, 0],
  [-8.48, 0.12],
  [-8.63, 0.2],
];
const rw = (z: number) => lerp(R_W, z);
const rt = (z: number) => lerp(R_TOP, z);
const rk = (z: number) => lerp(R_KEEL, z);
const rpts = (f: (z: number) => [number, number]) =>
  RZ.map((z) => [r4(f(z)[0]), r4(f(z)[1]), z]);
const rear = {
  name: "rear",
  kind: "rails",
  weld: { into: "hull", depth: 0.05 },
  spec: {
    rails: [
      { name: "r_top", points: rpts((z) => [0, rt(z)]) },
      { name: "r_crown", points: rpts((z) => [0.55 * rw(z), rt(z) - 0.08]) },
      { name: "r_shoulder", points: rpts((z) => [0.9 * rw(z), rt(z) - 0.32]) },
      { name: "r_cowl", points: rpts((z) => [rw(z), 1.05]) },
      {
        name: "r_low",
        points: rpts((z) => [0.82 * rw(z), Math.max(0.4, rk(z) + 0.35)]),
      },
      { name: "r_belly", points: rpts((z) => [0.4 * rw(z), rk(z) + 0.12]) },
      { name: "r_keel", points: rpts((z) => [0, rk(z)]) },
    ],
    stations: RZ,
    ends: {
      // the block's front leans back over the spine behind the canopy
      front: { kind: "flat", rake: -35 },
      // left + top pictures: the tail cone, 2.2 m long, to a point
      rear: { kind: "point", length: 2.17 },
    },
  },
};
// top + side pictures: the side nacelles on the rear block (swept boxes)
const NZ = [-4.36, -4.6, -5.04, -5.91, -7.0, -7.66];
const N_OUT: V2[] = [
  [-4.36, 1.3],
  [-4.6, 1.6],
  [-5.04, 2.23],
  [-5.91, 2.15],
  [-7.0, 1.45],
  [-7.66, 0.95],
];
const nac = (name: string, x: (z: number) => number, y: number) => ({
  name,
  points: NZ.map((z) => [r4(x(z)), y, z]),
});
const sideNac = {
  name: "side_nacelle",
  kind: "rails",
  mirror: true,
  weld: { into: "rear", depth: 0.05 },
  spec: {
    mirror: false,
    rails: [
      nac("n_in_top", () => 0.85, 0.9),
      nac("n_out_top", (z) => lerp(N_OUT, z), 0.84),
      nac("n_out_bot", (z) => lerp(N_OUT, z) - 0.04, 0.7),
      nac("n_in_bot", () => 0.85, 0.62),
    ],
    stations: NZ,
    ends: { front: "flat", rear: "flat" },
  },
};

fs.writeFileSync(
  `${P}/${out}.json`,
  JSON.stringify(
    { join: true, bodies: [hull, pod, canopy, rear, sideNac] },
    null,
    1,
  ),
);
console.log(`wrote ${out}.json`);
