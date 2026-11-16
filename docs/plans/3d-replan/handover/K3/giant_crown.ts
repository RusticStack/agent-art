// K3: giant_crown. Heavy limbs (tubes from the trunk's axis, rising and thinning) carrying layered
// faceted foliage pads (rails masses), with gaps between pads for light. Origin at the crown base
// on the trunk axis. Nodes `limbs`, `foliage`. A stub of the trunk runs up the middle (limbs).
//   node docs/plans/3d-replan/handover/K3/giant_crown.ts
import * as L from "./lib.ts";

for (const lod of [0, 1]) {
  const rnd = L.rng(4242);
  const limbs: object[] = [];
  const pads: object[] = [];
  const H = 40;
  // the trunk's last stretch inside the crown (the crown is placed on the trunk at ~35 m)
  limbs.push({
    name: "spire",
    kind: "tube",
    spec: {
      path: [
        [0, 0, -1],
        [0.1, 0.05, 12],
        [0.25, 0.1, 26],
        [0.3, 0.15, 36],
      ],
      radius: [1.7, 1.35, 0.95, 0.45],
      facets: lod ? 6 : 10,
      ends: "flat",
      material: "bark",
    },
  });
  const N = 10;
  for (let i = 0; i < N; i++) {
    const z0 = 2 + (i / (N - 1)) * 26 + rnd() * 2;
    const az = i * 2.39996 + rnd() * 0.4; // golden angle round the trunk
    const len = 0.82 * (12 - (z0 / 30) * 6 + rnd() * 2.5);
    const rise = 0.35 + 0.25 * (z0 / 30) + rnd() * 0.15;
    const r0 = 0.8 - 0.35 * (z0 / 30);
    const pts: L.V3[] = [];
    for (let s = 0; s <= 4; s++) {
      const t = s / 4;
      const d = len * t;
      // the limb rises, then levels out (an elbow) and droops a little at the tip
      const up =
        len * (rise * t - 0.25 * rise * t * t) + 0.6 * Math.sin(t * 3 + i);
      const sw = 0.35 * Math.sin(t * 2.2 + i * 1.3) * t;
      pts.push([
        +(d * Math.cos(az) - sw * Math.sin(az)).toFixed(3),
        +(d * Math.sin(az) + sw * Math.cos(az)).toFixed(3),
        +(z0 + up).toFixed(3),
      ]);
    }
    limbs.push({
      name: `limb${i + 1}`,
      kind: "tube",
      spec: {
        path: pts,
        radius: pts.map((_, s) => +(r0 * (1 - 0.7 * (s / 4))).toFixed(3)),
        facets: lod ? 5 : 7,
        ends: "round",
        material: "bark",
      },
    });
    // a pad over the limb's outer half and one over its tip, layered
    const tip = pts[4]!;
    const mid = pts[2]!;
    const w = 4.2 + rnd() * 1.6 - (z0 / 30) * 1.4;
    pads.push(
      L.blob({
        name: `pad${i + 1}a`,
        c: [tip[0], tip[1], tip[2] + 0.9],
        rx: w,
        ry: w * (0.7 + 0.25 * rnd()),
        h: 2.8 + rnd(),
        rot: az,
        n: lod ? 5 : 10,
        ...(lod
          ? {
              profile: [
                [-0.5, 0.6],
                [0, 1],
                [0.5, 0.3],
              ],
            }
          : {}),
        seed: 10 + i,
        material: "canopy_leaves",
      }),
    );
    // a lower, offset pad under the tip: the layered look, light between the layers
    pads.push(
      L.blob({
        name: `pad${i + 1}c`,
        c: [
          tip[0] * 0.8 + 1.2 * Math.cos(az + 1.4),
          tip[1] * 0.8 + 1.2 * Math.sin(az + 1.4),
          tip[2] - 1.4,
        ],
        rx: w * 0.7,
        ry: w * 0.55,
        h: 2 + rnd() * 0.6,
        rot: az - 0.6,
        n: lod ? 5 : 9,
        ...(lod
          ? {
              profile: [
                [-0.5, 0.6],
                [0, 1],
                [0.5, 0.3],
              ],
            }
          : {}),
        seed: 70 + i,
        material: "canopy_leaves",
      }),
    );
    if (len > 6)
      pads.push(
        L.blob({
          name: `pad${i + 1}b`,
          c: [mid[0] * 1.05, mid[1] * 1.05, mid[2] + 1.3],
          rx: w * 0.75,
          ry: w * 0.6,
          h: 1.9 + rnd() * 0.8,
          rot: az + 0.5,
          n: lod ? 5 : 9,
          ...(lod
            ? {
                profile: [
                  [-0.5, 0.6],
                  [0, 1],
                  [0.5, 0.3],
                ],
              }
            : {}),
          seed: 40 + i,
          material: "canopy_leaves",
        }),
      );
  }
  // the top: two stacked pads round the spire's end
  pads.push(
    L.blob({
      name: "top1",
      c: [0.2, 0.1, 32.5],
      rx: 4.4,
      ry: 3.8,
      h: 4,
      seed: 77,
      material: "canopy_leaves",
    }),
    L.blob({
      name: "top2",
      c: [0.35, 0.2, 36.4],
      rx: 3.0,
      ry: 2.6,
      h: 3.8,
      seed: 78,
      material: "canopy_leaves",
      profile: [
        [-0.5, 0.6],
        [-0.1, 1],
        [0.3, 0.6],
        [0.5, 0.1],
      ],
    }),
  );

  const MATS = {
    bark: { colour: "#5e3624", roughness: 0.9, metallic: 0 },
    canopy_leaves: { colour: "#22403a", roughness: 0.8, metallic: 0 },
  };
  await L.make({
    name: lod ? "giant_crown_lod1" : "giant_crown",
    round: process.env.ROUND ?? "r1",
    crafts: [
      { op: "limbs", bodies: limbs },
      { op: "foliage", bodies: pads },
    ],
    materials: MATS,
    material: "canopy_leaves",
    assign: (b) => [
      {
        id: "bark",
        material: "bark",
        body: b.filter((x) => /^(limb|spire)/.test(x)),
      },
      {
        id: "canopy_leaves",
        material: "canopy_leaves",
        body: b.filter((x) => !/^(limb|spire)/.test(x)),
      },
    ],
    layers: (b) => {
      const leaves = b.filter((x) => !/^(limb|spire)/.test(x));
      return [
        // needle masses: blue-green tones in patches
        {
          id: "tone",
          kind: "pattern",
          on: { body: leaves },
          colour: "#22403a",
          opacity: 0.6,
          pattern: {
            type: "camo",
            scale_mm: 1400,
            colours: ["#284c40", "#1c362e", "#2e5040"],
            seed: 5,
            depth_mm: 0,
          },
        },
        // light on the tops of the pads, dark under them
        {
          id: "tops",
          kind: "fill",
          on: { body: leaves },
          mask: {
            outline: {
              loop: [
                [-30, -30],
                [30, -30],
                [30, 30],
                [-30, 30],
              ],
              view: "top",
            },
          },
          colour: "#36604a",
          opacity: 0.5,
        },
        {
          id: "unders",
          kind: "fill",
          on: { body: leaves },
          mask: {
            outline: {
              loop: [
                [-30, -30],
                [30, -30],
                [30, 30],
                [-30, 30],
              ],
              view: "bottom",
            },
          },
          colour: "#16271f",
          opacity: 0.6,
        },
        // needle sprays: fine knurl relief on the masses
        {
          id: "needles",
          kind: "pattern",
          on: { body: leaves },
          colour: "#2c4c3e",
          opacity: 0.35,
          pattern: {
            type: "knurl",
            scale_mm: 120,
            depth_mm: 6,
            colour2: "#1c3328",
          },
        },
        {
          id: "bark_tone",
          kind: "pattern",
          on: { body: b.filter((x) => /^(limb|spire)/.test(x)) },
          colour: "#5e3624",
          pattern: {
            type: "ribs",
            along: { direction: [0, 1, 0] },
            angle: 90,
            scale_mm: 80,
            depth_mm: 3,
            colour2: "#3a2016",
          },
        },
      ];
    },
    nodes: (b) => [
      {
        name: "limbs",
        bodies: b.filter((x) => /^(limb|spire)/.test(x)),
        pivot: [0, 0, 0],
      },
      {
        name: "foliage",
        bodies: b.filter((x) => !/^(limb|spire)/.test(x)),
        pivot: [0, 0, 0],
      },
    ],
    size: lod ? 512 : 1024,
    shading: {
      default: "flat",
      groups: [
        { body: "spire", shading: "smooth" },
        ...Array.from({ length: N }, (_, i) => ({
          body: `limb${i + 1}`,
          shading: "smooth",
        })),
      ],
    },
    views: [
      { az: 30, el: 10, name: "side az30" },
      { az: 120, el: 10, name: "side az120" },
      { az: 30, el: -35, name: "from below (as seen in game)" },
      { az: 0, el: 80, name: "from above (gaps)" },
    ],
    closes: [
      {
        name: "pads and limbs",
        box: [
          [-10, 8, -10],
          [0, 20, 0],
        ],
        az: 45,
        el: -10,
      },
      {
        name: "limb root",
        box: [
          [-3, -1, -3],
          [3, 6, 3],
        ],
        az: 200,
        el: -15,
      },
    ],
    cols: 3,
  });
}
await L.closeStudio();
process.exit(0);
