// K3: the ground props: rock (four shapes as nodes), stepping_stone, moss_mound, stump,
// fallen_log, fallen_giant, understory_tree, shrub, backdrop_trunk. Masses are rails bodies stated
// as sections in metres (L.blob, or sections written here), branches and roots are tubes.
//   node docs/plans/3d-replan/handover/K3/ground.ts <slot>
import * as L from "./lib.ts";

const ROUND = process.env.ROUND ?? "r1";
const BIG: L.V2[] = [
  [-50, -50],
  [50, -50],
  [50, 50],
  [-50, 50],
];
const topMask = (soft = 0) => ({
  outline: { loop: BIG, view: "top" },
  ...(soft ? { soft } : {}),
});
const all = (b: string[]) => b;

const STONE = { colour: "#7c7f7a", roughness: 0.85, metallic: 0 };
const MOSS = { colour: "#47662a", roughness: 0.95, metallic: 0 };
const BARK = { colour: "#5a4636", roughness: 0.9, metallic: 0 };

/** Stone layers: tone patches, grain, moss caps on top, dark wet foot. */
const stoneLayers = (mossy: number, wetFoot = false) => [
  {
    id: "tone",
    kind: "pattern",
    colour: "#7c7f7a",
    opacity: 0.6,
    pattern: {
      type: "camo",
      scale_mm: 260,
      colours: ["#6c6f6b", "#8a8c86", "#737066"],
      seed: 2,
      depth_mm: 0,
    },
  },
  {
    id: "grain",
    kind: "pattern",
    colour: "#7a7d78",
    opacity: 0.2,
    pattern: { type: "knurl", scale_mm: 22, depth_mm: 1.2, colour2: "#5e605c" },
  },
  {
    id: "cavities",
    kind: "fill",
    mask: { occlusion: [0, 0.55], soft: 0.15 },
    colour: "#4a4c48",
    opacity: 0.6,
  },
  ...(wetFoot
    ? [
        {
          id: "wet",
          kind: "fill",
          mask: { height: { axis: "y", from: -1, to: 0.12 }, soft: 0.2 },
          colour: "#3e403c",
          roughness: 0.3,
          opacity: 0.7,
        },
      ]
    : []),
  ...(mossy
    ? [
        {
          id: "moss_cap",
          kind: "pattern",
          mask: [
            topMask(0.25),
            { height: { axis: "y", from: 0.15, to: 9 }, soft: 0.45 },
            { curvature: [-1, 0.6] },
          ],
          colour: "#3f5e26",
          roughness: 0.95,
          opacity: mossy,
          pattern: {
            type: "camo",
            scale_mm: 220,
            colours: ["#38561f", "#4c6c2a", "#6e726a"],
            seed: 4,
            depth_mm: 0,
          },
        },
      ]
    : []),
];

/** Wood and bark layers for logs and stumps: furrows round the length, moss on top, rot at the ends. */
const barkLayers = (along: L.V3, mossy: number, mossFrom = 0.25) => [
  {
    id: "furrows",
    kind: "pattern",
    colour: "#5a4636",
    pattern: {
      type: "ribs",
      along: { direction: along },
      angle: 90,
      scale_mm: 45,
      depth_mm: 3,
      colour2: "#3a2c22",
    },
  },
  {
    id: "tone",
    kind: "pattern",
    colour: "#5a4636",
    opacity: 0.5,
    pattern: {
      type: "camo",
      scale_mm: 500,
      colours: ["#4d3c30", "#6a5646", "#585048"],
      seed: 6,
      depth_mm: 0,
    },
  },
  {
    id: "moss_top",
    kind: "fill",
    mask: [
      topMask(0.35),
      { height: { axis: "y", from: mossFrom, to: 99 }, soft: 0.15 },
    ],
    colour: "#4a6a2c",
    roughness: 0.95,
    opacity: mossy * 0.7,
  },
  {
    id: "damp",
    kind: "fill",
    mask: { occlusion: [0, 0.5], soft: 0.15 },
    colour: "#2e2620",
    opacity: 0.6,
  },
];

const views = (s: number) => [
  { az: 30, el: 18, name: "az30" },
  { az: 150, el: 18, name: "az150" },
  { az: 260, el: 45, name: "az260 high" },
  { az: 90, el: 3, name: "low side (ground line)" },
];

const slot = process.argv[2] ?? "rock";
const run: Record<string, () => Promise<unknown>> = {
  async rock() {
    const shapes = [
      {
        rx: 0.8,
        ry: 0.65,
        h: 1.15,
        n: 9,
        seed: 31,
        prof: [
          [-0.5, 0.85],
          [-0.2, 1],
          [0.1, 0.95],
          [0.32, 0.7],
          [0.5, 0.25],
        ],
      },
      {
        rx: 0.75,
        ry: 0.5,
        h: 0.85,
        n: 8,
        seed: 32,
        prof: [
          [-0.5, 0.9],
          [-0.1, 1],
          [0.25, 0.8],
          [0.5, 0.35],
        ],
      },
      {
        rx: 0.65,
        ry: 0.55,
        h: 0.95,
        n: 8,
        seed: 33,
        prof: [
          [-0.5, 0.9],
          [-0.15, 1],
          [0.2, 0.8],
          [0.42, 0.55],
          [0.5, 0.3],
        ],
      },
      {
        rx: 0.8,
        ry: 0.7,
        h: 0.7,
        n: 10,
        seed: 34,
        prof: [
          [-0.5, 0.95],
          [-0.1, 1],
          [0.3, 0.85],
          [0.5, 0.5],
        ],
      },
    ];
    return L.make({
      name: "rock",
      round: ROUND,
      crafts: shapes.map((s, i) => ({
        op: `rock_${i + 1}`,
        bodies: [
          L.blob({
            name: `rock_${i + 1}`,
            c: [0, 0, s.h * 0.5 - 0.3],
            rx: s.rx,
            ry: s.ry,
            h: s.h,
            n: s.n,
            seed: s.seed,
            jitter: 0.2,
            profile: s.prof as never,
            rot: i,
            tilt: [0.15 * (i - 1.5), 0.1],
            material: "stone",
          }),
        ],
        // side by side 2 m apart along x; each node's pivot on the ground at its own centre
        after: (m: L.RM) => L.turnY(m, 0, [(i - 1.5) * 2, 0, 0]),
      })),
      materials: { stone: STONE },
      material: "stone",
      assign: (b) => [{ id: "stone", material: "stone", body: all(b) }],
      layers: () => stoneLayers(0.75, true),
      nodes: () =>
        [0, 1, 2, 3].map((i) => ({
          name: `rock_${i + 1}`,
          bodies: [`rock_${i + 1}`],
          pivot: [(i - 1.5) * 2, 0, 0],
        })),
      size: 1024,
      views: [
        { az: 20, el: 20, name: "the four, az20" },
        { az: 200, el: 25, name: "the four, az200" },
        { az: 90, el: 70, name: "from above" },
      ],
      closes: [0, 1, 2, 3].map((i) => ({
        name: `rock_${i + 1}`,
        box: [
          [(i - 1.5) * 2 - 0.9, -0.3, -0.9],
          [(i - 1.5) * 2 + 0.9, 0.9, 0.9],
        ] as [L.V3, L.V3],
        az: 30 + 70 * i,
        el: 15,
      })),
      cols: 4,
    });
  },
  async stepping_stone() {
    return L.make({
      name: "stepping_stone",
      round: ROUND,
      crafts: [
        {
          op: "stone",
          bodies: [
            L.blob({
              name: "stone",
              c: [0, 0, 0.0],
              rx: 0.45,
              ry: 0.4,
              h: 0.6,
              n: 9,
              seed: 41,
              jitter: 0.12,
              profile: [
                [-0.5, 0.82],
                [-0.2, 0.98],
                [0.15, 1],
                [0.38, 0.92],
                [0.5, 0.62],
              ],
              material: "stone",
            }),
          ],
        },
      ],
      materials: { stone: STONE },
      material: "stone",
      assign: (b) => [{ id: "stone", material: "stone", body: b }],
      layers: () => [
        ...stoneLayers(0, true),
        {
          id: "dry_top",
          kind: "fill",
          mask: [
            topMask(),
            { height: { axis: "y", from: 0.22, to: 1 }, soft: 0.04 },
          ],
          colour: "#8e8f88",
          roughness: 0.8,
          opacity: 0.7,
        },
      ],
      size: 512,
      views: views(1),
      closes: [
        {
          name: "wet side and dry top",
          box: [
            [-0.5, -0.3, -0.5],
            [0.5, 0.35, 0.5],
          ],
          az: 45,
          el: 10,
        },
      ],
    });
  },
  async moss_mound() {
    return L.make({
      name: "moss_mound",
      round: ROUND,
      crafts: [
        {
          op: "mound",
          bodies: [
            L.blob({
              name: "mound",
              c: [0, 0, 0.06],
              rx: 0.75,
              ry: 0.6,
              h: 0.62,
              n: 11,
              seed: 51,
              jitter: 0.1,
              profile: [
                [-0.5, 1],
                [-0.25, 1.02],
                [0.05, 0.9],
                [0.3, 0.6],
                [0.5, 0.15],
              ],
              material: "moss",
            }),
          ],
        },
      ],
      materials: { moss: MOSS },
      material: "moss",
      assign: (b) => [{ id: "moss", material: "moss", body: b }],
      layers: () => [
        {
          id: "cushion",
          kind: "pattern",
          colour: "#47662a",
          opacity: 0.5,
          pattern: {
            type: "knurl",
            scale_mm: 14,
            depth_mm: 1.5,
            colour2: "#34501f",
          },
        },
        {
          id: "tone",
          kind: "pattern",
          colour: "#47662a",
          opacity: 0.6,
          pattern: {
            type: "camo",
            scale_mm: 240,
            colours: ["#3b5a22", "#5a7c30", "#4e6e2a"],
            seed: 3,
            depth_mm: 0,
          },
        },
        {
          id: "tips",
          kind: "fill",
          mask: topMask(),
          colour: "#6d8a34",
          opacity: 0.35,
        },
        {
          id: "foot",
          kind: "fill",
          mask: { height: { axis: "y", from: -1, to: 0.06 }, soft: 0.06 },
          colour: "#2e4420",
          opacity: 0.7,
        },
      ],
      size: 512,
      shading: { default: "smooth", crease_deg: 70 },
      views: views(1),
      closes: [
        {
          name: "cushion close",
          box: [
            [-0.8, -0.1, -0.6],
            [0.8, 0.4, 0.6],
          ],
          az: 40,
          el: 25,
        },
      ],
    });
  },
  async stump() {
    const rnd = L.rng(61);
    const roots = [0, 1, 2, 3, 4].map((i) => {
      const a = (i / 5) * Math.PI * 2 + rnd() * 0.5;
      const len = 0.35 + 0.2 * rnd();
      return {
        name: `root${i + 1}`,
        kind: "tube",
        spec: {
          path: [0, 1, 2, 3].map((s) => {
            const t = s / 3;
            const r = 0.3 + len * t;
            return [
              +(r * Math.cos(a)).toFixed(3),
              +(r * Math.sin(a)).toFixed(3),
              +(0.3 - 0.45 * t).toFixed(3),
            ];
          }),
          radius: [0.16, 0.13, 0.09, 0.05],
          facets: 6,
          ends: "round",
          material: "bark",
        },
      };
    });
    const secs = [-0.15, 0.1, 0.35, 0.6, 0.78].map((z, si) => ({
      at: z,
      unit: "m",
      points: Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2;
        const r =
          (0.5 + 0.12 * Math.exp(-z / 0.2)) *
          (1 + 0.06 * Math.sin(3 * a + si) + 0.04 * Math.sin(7 * a));
        return {
          name: `p${i}`,
          x: +(r * Math.cos(a)).toFixed(4),
          y: +(r * Math.sin(a)).toFixed(4),
        };
      }),
    }));
    return L.make({
      name: "stump",
      round: ROUND,
      crafts: [
        {
          op: "stump",
          bodies: [
            {
              name: "stump",
              kind: "rails",
              spec: {
                rails: [],
                mirror: false,
                sections: secs,
                material: "bark",
                split: "fold",
                // a rotten hollow in the top, its rim standing
                ends: {
                  front: {
                    kind: "flat",
                    disc: { radius: 0.34, depth: 0.14, material: "rot" },
                  },
                },
                materials: {
                  rot: { colour: "#3a2a1e", roughness: 0.95, metallic: 0 },
                },
              },
            },
            ...roots,
          ],
        },
      ],
      materials: {
        bark: BARK,
        rot: { colour: "#3a2a1e", roughness: 0.95, metallic: 0 },
      },
      material: "bark",
      assign: (b) => [{ id: "bark", material: "bark", body: b }],
      layers: () => [
        ...barkLayers([0, 1, 0], 0.6, 0.3),
        {
          id: "cut_face",
          kind: "pattern",
          mask: [
            topMask(),
            { height: { axis: "y", from: 0.93, to: 2 }, soft: 0.01 },
          ],
          colour: "#6e5038",
          pattern: {
            type: "camo",
            scale_mm: 120,
            colours: ["#5c4330", "#7a5a3c", "#4a3626"],
            seed: 11,
            depth_mm: 0,
          },
        },
        {
          id: "rot_top",
          kind: "pattern",
          on: { region: "stump:front" },
          colour: "#5c4330",
          pattern: {
            type: "camo",
            scale_mm: 90,
            colours: ["#3b2a1e", "#6e5038", "#2c2018"],
            seed: 9,
            depth_mm: 0,
          },
        },
      ],
      size: 1024,
      shading: { default: "smooth", crease_deg: 50 },
      views: views(1),
      closes: [
        {
          name: "rotten top",
          box: [
            [-0.6, 0.4, -0.6],
            [0.6, 0.85, 0.6],
          ],
          az: 30,
          el: 50,
        },
        {
          name: "roots into soil",
          box: [
            [-0.9, -0.1, -0.9],
            [0.9, 0.5, 0.9],
          ],
          az: 200,
          el: 12,
        },
      ],
    });
  },
  async fallen_log() {
    // along z in the toolset's frame (a rails body grows along z), turned to lie along x
    const rnd = L.rng(71);
    const len = 8;
    const zs = [-4, -3.3, -2, -0.8, 0.5, 1.8, 3, 3.6, 4];
    const secs = zs.map((z, si) => {
      const r = 0.43 - 0.05 * ((z + 4) / 8);
      const sag = -0.06 * Math.cos((z / len) * Math.PI);
      return {
        at: z,
        unit: "m",
        points: Array.from({ length: 14 }, (_, i) => {
          const a = (i / 14) * Math.PI * 2;
          const rr =
            r * (1 + 0.05 * Math.sin(4 * a + si * 0.7) + 0.03 * (rnd() - 0.5));
          return {
            name: `p${i}`,
            x: +(rr * Math.cos(a)).toFixed(4),
            y: +(0.3 + sag + rr * Math.sin(a)).toFixed(4),
          };
        }),
      };
    });
    // broken branch stubs
    const stubs = [
      { z: -1.4, a: 1.1, l: 0.45 },
      { z: 0.9, a: 2.3, l: 0.35 },
      { z: 2.4, a: 0.4, l: 0.55 },
      { z: -2.6, a: -0.3, l: 0.3 },
    ].map((s, i) => {
      const dir: L.V3 = [Math.cos(s.a), Math.sin(s.a) * 0.6 + 0.15, 0.3];
      const p0: L.V3 = [0.1 * dir[0], 0.3 + 0.1 * dir[1], s.z];
      return {
        name: `stub${i + 1}`,
        kind: "tube",
        spec: {
          path: [
            p0,
            [
              p0[0] + dir[0] * (0.35 + 0.5 * s.l),
              p0[1] + dir[1] * (0.35 + 0.5 * s.l),
              s.z + dir[2] * s.l,
            ],
          ],
          radius: [0.15, 0.1],
          facets: 6,
          ends: "flat",
          material: "bark",
        },
      };
    });
    return L.make({
      name: "fallen_log",
      round: ROUND,
      crafts: [
        {
          op: "log",
          turn: false,
          bodies: [
            {
              name: "log",
              kind: "rails",
              spec: {
                rails: [],
                mirror: false,
                sections: secs,
                material: "bark",
                split: "fold",
                ends: {
                  front: {
                    kind: "flat",
                    disc: { radius: 0.28, depth: 0.1, material: "rot" },
                  },
                  rear: {
                    kind: "flat",
                    disc: { radius: 0.3, depth: 0.16, material: "rot" },
                  },
                },
                materials: {
                  rot: { colour: "#3a2a1e", roughness: 0.95, metallic: 0 },
                },
              },
            },
            ...stubs,
          ],
          after: (m: L.RM) => L.turnY(m, Math.PI / 2),
        },
      ],
      materials: {
        bark: BARK,
        rot: { colour: "#3a2a1e", roughness: 0.95, metallic: 0 },
      },
      material: "bark",
      assign: (b) => [{ id: "bark", material: "bark", body: b }],
      layers: () => [
        ...barkLayers([1, 0, 0], 0.8, 0.58),
        {
          id: "litter_line",
          kind: "fill",
          mask: { height: { axis: "y", from: -1, to: 0.08 }, soft: 0.06 },
          colour: "#2e2a1e",
          opacity: 0.8,
        },
        {
          id: "end_grain",
          kind: "pattern",
          on: { region: ["log:front", "log:rear"] },
          colour: "#6a4c34",
          pattern: {
            type: "camo",
            scale_mm: 60,
            colours: ["#3b2a1e", "#7a5a3c"],
            seed: 2,
            depth_mm: 0,
          },
        },
      ],
      size: 1024,
      shading: { default: "smooth", crease_deg: 50 },
      views: views(1),
      closes: [
        {
          name: "broken end",
          box: [
            [3.3, -0.2, -0.7],
            [4.3, 0.9, 0.7],
          ],
          az: 70,
          el: 12,
        },
        {
          name: "stubs and moss",
          box: [
            [-2, -0.1, -0.8],
            [1, 1.2, 0.8],
          ],
          az: 20,
          el: 30,
        },
      ],
    });
  },
  async fallen_giant() {
    const rnd = L.rng(81);
    const zs = [-13.8, -12, -8, -3, 2, 7, 11, 13.2, 14.4];
    const secs = zs.map((z, si) => {
      const t = (z + 14) / 28;
      const r = 1.75 - 0.5 * t + 0.35 * Math.exp(-(z + 13.8) / 1.5);
      return {
        at: z,
        unit: "m",
        points: Array.from({ length: 22 }, (_, i) => {
          const a = (i / 22) * Math.PI * 2;
          const rr =
            r *
            (1 -
              0.06 * Math.pow(0.5 + 0.5 * Math.cos(9 * a + si * 0.3), 3) +
              0.03 * (rnd() - 0.5));
          // the broken end splintered: its last ring jagged
          const jag = z > 14 ? 1 - 0.25 * Math.abs(Math.sin(5 * a + 1)) : 1;
          return {
            name: `p${i}`,
            x: +(rr * jag * Math.cos(a)).toFixed(4),
            y: +(r - 0.3 + rr * jag * Math.sin(a)).toFixed(4),
          };
        }),
      };
    });
    const plateSecs = [-15.4, -15.0, -14.3, -13.6].map((z, si) => ({
      at: z,
      unit: "m",
      points: Array.from({ length: 16 }, (_, i) => {
        const a = (i / 16) * Math.PI * 2;
        const w = [0.8, 1, 0.97, 0.75][si]!;
        const rr =
          2.45 * w * (1 + 0.14 * Math.sin(3 * a + 1) + 0.08 * Math.sin(7 * a));
        return {
          name: `q${i}`,
          x: +(rr * Math.cos(a)).toFixed(4),
          y: +(2.05 + rr * 0.95 * Math.sin(a)).toFixed(4),
        };
      }),
    }));
    const plateRoots = [0.3, 1.0, 1.8, 2.5, 3.2, 4.0, 4.7, 5.5].map((a, i) => ({
      name: `proot${i + 1}`,
      kind: "tube",
      spec: {
        path: [
          [2.0 * Math.cos(a), 2.05 + 1.9 * Math.sin(a), -14.6],
          [
            2.7 * Math.cos(a + 0.1),
            2.05 + 2.6 * Math.sin(a + 0.1),
            -14.9 - 0.2 * (i % 2),
          ],
          [3.1 * Math.cos(a + 0.2), 2.05 + 3.0 * Math.sin(a + 0.2), -15.3],
        ].map((p) => p.map((v) => +v.toFixed(3))),
        radius: [0.45, 0.3, 0.16],
        facets: 7,
        ends: "round",
        material: "bark",
      },
    }));
    const lift = (m: L.RM) => L.turnY(m, Math.PI / 2, [0.5, 0, 0]);
    return L.make({
      name: "fallen_giant",
      round: ROUND,
      crafts: [
        {
          op: "trunk",
          turn: false,
          bodies: [
            {
              name: "trunk",
              kind: "rails",
              spec: {
                rails: [],
                mirror: false,
                sections: secs,
                material: "giant_bark",
                split: "fold",
                ends: {
                  front: {
                    kind: "flat",
                    disc: { radius: 0.84, depth: 0.5, material: "rot" },
                  },
                },
                materials: {
                  rot: { colour: "#3a2a1e", roughness: 0.95, metallic: 0 },
                },
              },
            },
          ],
          after: lift,
        },
        {
          op: "plate",
          turn: false,
          bodies: [
            {
              name: "root_plate",
              kind: "rails",
              spec: {
                rails: [],
                mirror: false,
                sections: plateSecs,
                material: "earth",
                split: "fold",
              },
            },
            ...plateRoots,
          ],
          after: lift,
        },
      ],
      materials: {
        giant_bark: { colour: "#5e3a28", roughness: 0.9, metallic: 0 },
        earth: { colour: "#3b2e22", roughness: 1, metallic: 0 },
        bark: BARK,
        rot: { colour: "#3a2a1e", roughness: 0.95, metallic: 0 },
      },
      material: "giant_bark",
      assign: (b) => [
        {
          id: "giant_bark",
          material: "giant_bark",
          body: b.filter((x) => x === "trunk" || x.startsWith("proot")),
        },
        { id: "earth", material: "earth", body: ["root_plate"] },
      ],
      layers: (b) => [
        ...barkLayers([1, 0, 0], 0.7, 2.7).map((l: any) => ({
          ...l,
          on: { body: b.filter((x) => x !== "root_plate") },
        })),
        {
          id: "earth_clods",
          kind: "pattern",
          on: { body: ["root_plate"] },
          colour: "#3b2e22",
          pattern: {
            type: "camo",
            scale_mm: 300,
            colours: ["#2a2018", "#4d3b2a", "#5a5040", "#3a5228"],
            seed: 5,
            depth_mm: 0,
          },
        },
        {
          id: "earth_relief",
          kind: "pattern",
          on: { body: ["root_plate"] },
          colour: "#3b2e22",
          opacity: 0.6,
          pattern: {
            type: "knurl",
            scale_mm: 90,
            depth_mm: 8,
            colour2: "#241a12",
          },
        },
        {
          id: "fern_strip",
          kind: "pattern",
          on: { body: ["trunk"] },
          mask: [topMask(), { height: { axis: "y", from: 2.4, to: 9 } }],
          colour: "#47662a",
          opacity: 0.45,
          pattern: {
            type: "camo",
            scale_mm: 1400,
            colours: ["#3c5a24", "#4e7a2c", "#425e28"],
            seed: 12,
            depth_mm: 0,
          },
        },
      ],
      nodes: (b) => [
        { name: "trunk", bodies: ["trunk"], pivot: [0, 0, 0] },
        {
          name: "root_plate",
          bodies: b.filter((x) => x !== "trunk"),
          pivot: [-14.3, 0, 0],
        },
      ],
      size: 2048,
      shading: { default: "smooth", crease_deg: 45 },
      views: [
        { az: 20, el: 15, name: "az20" },
        { az: 160, el: 15, name: "az160" },
        { az: 270, el: 20, name: "root plate end" },
        { az: 90, el: 25, name: "broken crown end" },
      ],
      closes: [
        {
          name: "root plate face",
          box: [
            [-16.5, -0.5, -3.5],
            [-12.5, 5, 3.5],
          ],
          az: 270,
          el: 8,
        },
        {
          name: "broken end",
          box: [
            [12.5, -0.3, -2],
            [15.5, 3.2, 2],
          ],
          az: 70,
          el: 15,
        },
        {
          name: "mossy top",
          box: [
            [-4, 1, -2.2],
            [4, 3.6, 2.2],
          ],
          az: 10,
          el: 45,
        },
      ],
      cols: 4,
    });
  },
  async understory_tree() {
    for (const lod of [0, 1]) {
      const rnd = L.rng(91);
      const trunkPath: L.V3[] = [
        [0, 0, -0.3],
        [0.15, 0.05, 4],
        [0.05, 0.25, 8],
        [0.35, 0.3, 11.5],
        [0.3, 0.45, 14],
      ];
      const pads = [];
      const branches = [];
      const tiers = [
        { z: 6.2, r: 2.6 },
        { z: 8.3, r: 2.3 },
        { z: 10.2, r: 1.9 },
        { z: 12.0, r: 1.5 },
        { z: 13.6, r: 1.0 },
      ];
      for (const [i, t] of tiers.entries()) {
        const a = i * 2.2 + rnd();
        const off = t.r * 0.45;
        const c: L.V3 = [
          0.25 + off * Math.cos(a),
          0.3 + off * Math.sin(a),
          t.z,
        ];
        pads.push(
          L.blob({
            name: `leaves${i + 1}`,
            c,
            rx: t.r,
            ry: t.r * 0.8,
            h: 1.5 + 0.4 * rnd(),
            n: lod ? 6 : 10,
            rot: a,
            seed: 100 + i,
            jitter: 0.25,
            tilt: [0.12 * Math.cos(a), 0.12 * Math.sin(a)],
            profile: [
              [-0.5, 0.55],
              [-0.15, 1],
              [0.2, 0.85],
              [0.5, 0.2],
            ],
            material: "understory_leaves",
          }),
        );
        if (i < 3)
          pads.push(
            L.blob({
              name: `leaves${i + 1}b`,
              c: [
                0.25 - off * 0.8 * Math.cos(a),
                0.3 - off * 0.8 * Math.sin(a),
                t.z + 0.5,
              ],
              rx: t.r * 0.65,
              ry: t.r * 0.55,
              h: 1.1,
              n: lod ? 5 : 8,
              rot: a + 1,
              seed: 140 + i,
              jitter: 0.25,
              material: "understory_leaves",
            }),
          );
        if (i < 4)
          branches.push({
            name: `branch${i + 1}`,
            kind: "tube",
            spec: {
              path: [
                [0.2, 0.3, t.z - 0.8],
                [c[0] * 0.6 + 0.1, c[1] * 0.6 + 0.12, t.z - 0.3],
                [c[0], c[1], t.z - 0.1],
              ],
              radius: [0.07, 0.05, 0.03],
              facets: lod ? 4 : 5,
              ends: "flat",
              material: "bark",
            },
          });
      }
      await L.make({
        name: lod ? "understory_tree_lod1" : "understory_tree",
        round: ROUND,
        crafts: [
          {
            op: "trunk",
            bodies: [
              {
                name: "trunk",
                kind: "tube",
                spec: {
                  path: trunkPath,
                  radius: [0.3, 0.22, 0.15, 0.09, 0.05],
                  facets: lod ? 5 : 8,
                  ends: "flat",
                  material: "bark",
                },
              },
              ...branches,
            ],
          },
          { op: "foliage", bodies: pads },
        ],
        materials: {
          understory_leaves: { colour: "#3e7028", roughness: 0.6, metallic: 0 },
          bark: { colour: "#6a6458", roughness: 0.85, metallic: 0 },
        },
        material: "understory_leaves",
        assign: (b) => [
          {
            id: "bark",
            material: "bark",
            body: b.filter((x) => !x.startsWith("leaves")),
          },
          {
            id: "understory_leaves",
            material: "understory_leaves",
            body: b.filter((x) => x.startsWith("leaves")),
          },
        ],
        layers: (b) => {
          const lv = b.filter((x) => x.startsWith("leaves"));
          return [
            {
              id: "tone",
              kind: "pattern",
              on: { body: lv },
              colour: "#4a8030",
              opacity: 0.5,
              pattern: {
                type: "camo",
                scale_mm: 700,
                colours: ["#4a8232", "#356224", "#528a36"],
                seed: 2,
                depth_mm: 0,
              },
            },
            {
              id: "tops",
              kind: "fill",
              on: { body: lv },
              mask: topMask(0.3),
              colour: "#629a3e",
              opacity: 0.3,
            },
            {
              id: "unders",
              kind: "fill",
              on: { body: lv },
              mask: { outline: { loop: BIG, view: "bottom" } },
              colour: "#33592a",
              opacity: 0.6,
            },
            {
              id: "bark_lines",
              kind: "pattern",
              on: { body: b.filter((x) => !x.startsWith("leaves")) },
              colour: "#6a6458",
              pattern: {
                type: "ribs",
                along: { direction: [0, 1, 0] },
                angle: 90,
                scale_mm: 25,
                depth_mm: 1,
                colour2: "#4e4a42",
              },
            },
          ];
        },
        nodes: (b) => [
          {
            name: "trunk",
            bodies: b.filter((x) => !x.startsWith("leaves")),
            pivot: [0, 0, 0],
          },
          {
            name: "foliage",
            bodies: b.filter((x) => x.startsWith("leaves")),
            pivot: [0, 6, 0],
          },
        ],
        size: lod ? 512 : 1024,
        shading: {
          default: "flat",
          groups: [{ body: "trunk", shading: "smooth" }],
        },
        views: [
          { az: 30, el: 8, name: "az30" },
          { az: 150, el: 8, name: "az150" },
          { az: 30, el: -30, name: "from below" },
          { az: 0, el: 80, name: "from above" },
        ],
        closes: [
          {
            name: "foliage tiers",
            box: [
              [-3, 5.5, -3],
              [3, 11, 3],
            ],
            az: 60,
            el: 5,
          },
          {
            name: "trunk foot",
            box: [
              [-0.6, -0.3, -0.6],
              [0.6, 1.5, 0.6],
            ],
            az: 30,
            el: 10,
          },
        ],
      });
    }
  },
  async shrub() {
    const rnd = L.rng(111);
    const blobs = [];
    const stems = [];
    const N = 8;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + rnd() * 0.5;
      const d = i === 0 ? 0 : 0.5 + 0.2 * rnd();
      const z = i === 0 ? 0.75 : 0.28 + 0.2 * rnd();
      const c: L.V3 = [d * Math.cos(a), d * Math.sin(a), z];
      blobs.push(
        L.blob({
          name: `leaves${i + 1}`,
          c,
          rx: 0.45 + 0.12 * rnd(),
          ry: 0.4 + 0.1 * rnd(),
          h: 0.55 + 0.15 * rnd(),
          n: 8,
          rot: a,
          seed: 120 + i,
          jitter: 0.22,
          material: "understory_leaves",
        }),
      );
      stems.push({
        name: `stem${i + 1}`,
        kind: "tube",
        spec: {
          path: [
            [0, 0, -0.1],
            [c[0] * 0.5, c[1] * 0.5, z * 0.45],
            [c[0] * 0.85, c[1] * 0.85, z - 0.15],
          ],
          radius: [0.035, 0.025, 0.015],
          facets: 4,
          ends: "flat",
          material: "bark",
        },
      });
    }
    return L.make({
      name: "shrub",
      round: ROUND,
      crafts: [
        { op: "stems", bodies: stems },
        { op: "leaves", bodies: blobs },
      ],
      materials: {
        understory_leaves: { colour: "#3f7a32", roughness: 0.6, metallic: 0 },
        bark: { colour: "#4e4236", roughness: 0.85, metallic: 0 },
      },
      material: "understory_leaves",
      assign: (b) => [
        {
          id: "bark",
          material: "bark",
          body: b.filter((x) => x.startsWith("stem")),
        },
        {
          id: "understory_leaves",
          material: "understory_leaves",
          body: b.filter((x) => x.startsWith("leaves")),
        },
      ],
      layers: (b) => {
        const lv = b.filter((x) => x.startsWith("leaves"));
        return [
          {
            id: "tone",
            kind: "pattern",
            on: { body: lv },
            colour: "#3f7a32",
            opacity: 0.6,
            pattern: {
              type: "camo",
              scale_mm: 180,
              colours: ["#356a2a", "#4e8e3a", "#2d5a24"],
              seed: 4,
              depth_mm: 0,
            },
          },
          {
            id: "gloss_tops",
            kind: "fill",
            on: { body: lv },
            mask: topMask(),
            colour: "#5c9c44",
            roughness: 0.3,
            opacity: 0.45,
          },
          {
            id: "dark_inside",
            kind: "fill",
            on: { body: lv },
            mask: { occlusion: [0, 0.6], soft: 0.15 },
            colour: "#1e3a1a",
            opacity: 0.7,
          },
        ];
      },
      size: 1024,
      shading: { default: "flat" },
      views: views(1),
      closes: [
        {
          name: "leaf masses close",
          box: [
            [-0.9, 0.2, -0.9],
            [0.9, 1.4, 0.9],
          ],
          az: 40,
          el: 20,
        },
      ],
    });
  },
  async backdrop_trunk() {
    const secs = [-0.5, 3, 15, 35, 60, 80].map((z) => {
      const r =
        2.9 *
        (1 - 0.55 * (Math.max(0, z) / 80)) *
        (1 + 0.25 * Math.exp(-Math.max(z, 0) / 3));
      return {
        at: z,
        unit: "m",
        points: Array.from({ length: 9 }, (_, i) => {
          const a = (i / 9) * Math.PI * 2;
          return {
            name: `p${i}`,
            x: +(r * Math.cos(a)).toFixed(3),
            y: +(r * Math.sin(a)).toFixed(3),
          };
        }),
      };
    });
    return L.make({
      name: "backdrop_trunk",
      round: ROUND,
      crafts: [
        {
          op: "trunk",
          bodies: [
            {
              name: "trunk",
              kind: "rails",
              spec: {
                rails: [],
                mirror: false,
                sections: secs,
                material: "giant_bark",
              },
            },
          ],
        },
      ],
      materials: {
        giant_bark: { colour: "#5c3828", roughness: 0.9, metallic: 0 },
      },
      material: "giant_bark",
      assign: (b) => [{ id: "giant_bark", material: "giant_bark", body: b }],
      layers: () => [
        {
          id: "tone",
          kind: "pattern",
          colour: "#5c3828",
          opacity: 0.5,
          pattern: {
            type: "camo",
            scale_mm: 6000,
            colours: ["#4e3428", "#6a4030"],
            seed: 3,
            depth_mm: 0,
          },
        },
        {
          id: "foot_moss",
          kind: "fill",
          mask: { height: { axis: "y", from: -1, to: 4 }, soft: 3 },
          colour: "#3a5226",
          opacity: 0.6,
        },
      ],
      size: 256,
      shading: { default: "smooth", crease_deg: 60 },
      views: [
        { az: 30, el: 5, name: "whole" },
        { az: 30, el: 30, name: "az30 high" },
      ],
      closes: [
        {
          name: "foot",
          box: [
            [-4, -0.5, -4],
            [4, 8, 4],
          ],
          az: 30,
          el: 10,
        },
      ],
    });
  },
};

if (!run[slot])
  throw new Error(`no slot ${slot}; one of ${Object.keys(run).join(", ")}`);
await run[slot]!();
await L.closeStudio();
process.exit(0);
