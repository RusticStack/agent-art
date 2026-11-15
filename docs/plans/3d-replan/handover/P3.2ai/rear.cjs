// The rear's readings for bodies.cjs (round 3, the one kept): the round housing as half sections
// (an ellipse per station), the centre spike, the red shells (cowl) wrapping the housing's
// shoulders, and the rear body's top lowered inside the housing. Metres; Y up, nose +Z, left +X.
const V = process.env.RV ?? "1";
const ell = (a, cy, b, angs) =>
  angs.map((t) => [
    a * Math.sin((t * Math.PI) / 180),
    cy + b * Math.cos((t * Math.PI) / 180),
  ]);
const HA = [0, 30, 60, 90, 120, 150, 180];
const housingRows = [
  // z, half width a, centre y, half height b
  [-2.9, 0.5, 1.02, 0.48],
  [-3.5, 0.58, 1.05, 0.53],
  [-4.4, 0.6, 1.05, 0.53],
  [-5.5, 0.6, 1.05, 0.53],
  [-7.0, 0.6, 1.05, 0.53],
  [-8.0, 0.6, 1.05, 0.52],
  [-8.6, 0.58, 1.05, 0.5],
  [-9.0, 0.55, 1.04, 0.46],
  [-9.4, 0.5, 1.03, 0.4],
];
const spikeRows = [
  [-9.3, 0.3, 1.05, 0.3],
  [-9.6, 0.3, 1.04, 0.29],
  [-9.9, 0.21, 1.01, 0.2],
  [-10.2, 0.12, 0.98, 0.11],
  [-10.45, 0.06, 0.96, 0.055],
];
const SA = [0, 45, 90, 135, 180];
// shell rows: z, outer x, top y, bottom y; the section a shell leaning out at the top
const shellRows = [
  [-2.9, 0.78, 1.25, 0.8],
  [-3.5, 0.98, 1.36, 0.66],
  [-4.4, 1.07, 1.4, 0.58],
  [-5.5, 1.08, 1.4, 0.56],
  [-7.0, 1.06, 1.38, 0.56],
  [-8.0, 1.02, 1.34, 0.6],
  [-8.6, 0.97, 1.3, 0.64],
  [-9.0, 0.9, 1.26, 0.7],
  [-9.4, 0.8, 1.2, 0.76],
];
// the shell wraps over the housing's shoulder (inner top on the housing at x 0.3), widest near its top, drawn in below
const shell = shellRows.map(([z, xo, yt, yb]) => {
  const xt = 0.32,
    xb = 0.55,
    h = yt - yb;
  return [
    z,
    [
      [xt, yt + 0.1],
      [xt + 0.45 * (xo - xt), yt + 0.03],
      [xo - 0.04, yt - 0.18 * h],
      [xo, yt - 0.45 * h],
      [xo - 0.12, yb + 0.15 * h],
      [xb + 0.1, yb],
      [xb, yb],
    ],
  ];
});
module.exports = {
  remove: ["mach_core", "mach_rod"],
  bodies: {
    housing: {
      centre: true,
      body: { weld: { into: "rear", depth: 0.05 } },
      profile: [
        ["h_top"],
        ["h_30", "soft"],
        ["h_60", "soft"],
        ["h_side", "soft"],
        ["h_120", "soft"],
        ["h_150", "soft"],
        ["h_bot"],
      ],
      stations: housingRows.map(([z, a, cy, b]) => [z, ell(a, cy, b, HA)]),
      set: {
        ends: {
          front: "flat",
          rear: { kind: "flat", inset: 0.1, recess: 0.12 },
        },
        material: "silver",
        paint: [
          { material: "machinery", from: "h_top", to: "h_30", z: [-9.4, -3.5] },
          { material: "machinery", end: "rear", part: "recess" },
          { material: "machinery", end: "rear", part: "cap" },
        ],
      },
    },
    spike: {
      centre: true,
      body: { weld: { into: "housing", depth: 0.05 } },
      profile: [
        ["p_top"],
        ["p_45", "soft"],
        ["p_side", "soft"],
        ["p_135", "soft"],
        ["p_bot"],
      ],
      stations: spikeRows.map(([z, a, cy, b]) => [z, ell(a, cy, b, SA)]),
      set: {
        ends: { front: "flat", rear: { kind: "point", length: 0.27 } },
        material: "silver",
      },
    },
    cowl: {
      body: { mirror: true, weld: { into: "rear", depth: 0.05 } },
      profile: [
        ["k_in_top"],
        ["k_top_out", "soft"],
        ["k_shoulder", "soft"],
        ["k_out_mid", "soft"],
        ["k_out_low", "soft"],
        ["k_bot_out", "soft"],
        ["k_in_bot"],
      ],
      stations: shell,
      set: {
        ends: {
          front: { kind: "taper", length: 0.3, scale: 0.6 },
          rear: { kind: "taper", length: 0.25, scale: 0.7 },
        },
        material: "red",
        paint: [
          { material: "silver", from: "k_out_low", to: "k_in_bot" },
          {
            material: "silver",
            from: "k_in_top",
            to: "k_in_bot",
            z: [-9.4, -9.0],
          },
        ],
      },
    },
  },
  edit(doc) {
    const rear = doc.bodies.find((b) => b.name === "rear");
    const s = rear.spec;
    // the trough's top rails lowered inside the housing (per station: y of floor, floor edge, rim, rim out; x of rim, rim out)
    const top = {
      r_floor: [0, 1.0],
      r_floor_edge: [0.3, 1.0],
      r_rim: [0.4, 0.95],
      r_rim_out: [0.45, 0.9],
    };
    for (const r of s.rails) {
      const t = top[r.name];
      if (!t) continue;
      r.points = r.points.map(([x, y, z]) => {
        const k = z < -8 ? (z < -9 ? 0.6 : 0.85) : 1;
        return [Math.min(x, t[0] * k), t[1] - (z < -9 ? 0.1 : 0), z];
      });
    }
    s.ends = { front: s.ends.front, rear: "flat" };
    s.paint = [
      { material: "machinery", from: "r_rim_out", to: "r_side", z: [-9.4, -4] },
    ];
  },
};
