// N4 kit run (not product code): the forest kit's nature props, each from statements through the
// nature tools (branches, foliage masses and domes, sheet, displace, bark along frame lines, facing
// masks), exported to the game's slot contract. Orchestration only; every shape and texel comes
// from a tool call. Run: node docs/plans/3d-replan/handover/N4/kit.ts <slot> <round>
// with AGENT_ART_HOME set to a temp folder. Output: C:\dev-overflow\claude-tmp\N4\final\.
import * as L from "./lib.ts";

type V3 = [number, number, number];
const which = process.argv[2] ?? "giant_fern";
const round = process.argv[3] ?? "r1";
const t0 = performance.now();
const secs = () => +((performance.now() - t0) / 1000).toFixed(0);

const EYE = (az: number, name?: string) => ({
  az,
  el: 4,
  name: name ?? `eye height az${az}`,
});

// ---------------------------------------------------------------- shared surface statements
/** Bark along the body's own frame lines, moss on upward faces low down (not on ends and plates). */
const barkLayers = (
  paths: object[],
  regions: string[],
  o: {
    colour?: string;
    colour2?: string;
    scale?: number;
    depth?: number;
    mossTop?: number;
    moss?: boolean;
  } = {},
) => {
  const on = {
    on: { region: regions.filter((n) => !/\.(end|start|plate)~/.test(n)) },
  };
  return [
    {
      id: "bark",
      kind: "pattern",
      ...on,
      colour: o.colour ?? "#8c5638",
      pattern: {
        type: "bark",
        frame: "body",
        paths,
        scale_mm: o.scale ?? 230,
        depth_mm: o.depth ?? 24,
        stretch: 6,
        colour2: o.colour2 ?? "#2a140b",
        seed: 3,
      },
    },
    ...(o.moss === false
      ? []
      : [
          {
            id: "moss",
            kind: "fill",
            ...on,
            colour: "#4f6b26",
            opacity: 0.9,
            roughness: 0.95,
            mask: {
              all: [
                {
                  any: [
                    {
                      facing: {
                        direction: [0, 1, 0],
                        from_deg: 15,
                        to_deg: 45,
                        noise: { degrees: 14, scale_mm: 700, seed: 4 },
                      },
                    },
                    // in the hollows and crotches (the shaded side low down)
                    { occlusion: [0, 0.5] },
                  ],
                },
                { noise: { scale_mm: 2600, from: -0.2, to: 0.2, seed: 6 } },
                { height: { axis: "y", from: -1, to: o.mossTop ?? 2.5 } },
              ],
              breakup: { scale_mm: 500, amount: 0.3, seed: 8, sharp: false },
            },
          },
        ]),
  ];
};
const ringLayers = (
  regions: string[],
  origin: V3,
  axis: V3,
  colour = "#b07a4e",
) => {
  const ends = regions.filter((n) => /\.(end|start)~/.test(n));
  return ends.length
    ? [
        {
          id: "rings",
          kind: "pattern",
          on: { region: ends },
          colour,
          pattern: {
            type: "ribs",
            frame: "radial",
            axis,
            origin,
            scale_mm: 90,
            depth_mm: 1,
            colour2: "#7a4e30",
          },
        },
      ]
    : [];
};
const names = (m: any) => m.regions.map((g: any) => g.name) as string[];

// ---------------------------------------------------------------- giant_fern
if (which === "giant_fern" || which === "small_fern") {
  const big = which === "giant_fern";
  const r = L.craft(which, [
    {
      name: "fern",
      kind: "sheet",
      spec: big
        ? {
            length: 1.75,
            width: 0.03,
            droop: 100,
            twist: 8,
            stations: 5,
            leaflets: {
              count: 10,
              length: [
                [0, 0.1],
                [0.3, 0.3],
                [0.55, 0.28],
                [0.85, 0.15],
                [1, 0.06],
              ],
              width: 0.45,
              angle: 62,
              droop: 18,
              fold: 22,
              shape: [
                [0, 1],
                [0.45, 0.72],
                [1, 0],
              ],
              base: "broad",
              alternate: true,
              stations: 2,
              from: 0.12,
              to: 0.97,
            },
            array: {
              count: 7,
              seed: 7,
              tilt: [18, 48],
              length: [0.8, 1.08],
              droop: [-12, 12],
            },
            crown: {
              height: 0.06,
              radius: 0.09,
              sides: 7,
              fiddleheads: 0,
              curl_length: 0.22,
            },
            material: "fern_fronds",
          }
        : {
            length: 0.5,
            width: 0.012,
            droop: 70,
            twist: 6,
            stations: 3,
            leaflets: {
              count: 6,
              length: [
                [0, 0.04],
                [0.35, 0.09],
                [1, 0.02],
              ],
              width: 0.45,
              angle: 60,
              droop: 14,
              fold: 18,
              shape: [
                [0, 1],
                [0.45, 0.72],
                [1, 0],
              ],
              base: "broad",
              alternate: true,
              stations: 1,
              from: 0.15,
              to: 0.95,
            },
            array: {
              count: 6,
              seed: 3,
              tilt: [25, 55],
              length: [0.75, 1.1],
              droop: [-10, 10],
            },
            material: "fern_fronds",
          },
    },
  ]);
  const m = r.mesh;
  const fr = L.pick(m, (n) => !n.includes("sheet.crown"));
  const st = L.pick(m, (n) => n.includes("sheet.crown"));
  const sets: L.Set[] = [];
  const fronds = L.surface(which, {
    mesh: fr,
    materials: {
      fern_fronds: { colour: "#4c8a2a", roughness: 0.7, metallic: 0 },
    },
    assign: [{ id: "f", material: "fern_fronds", body: ["fern"] }],
    layers: [
      {
        id: "base_dark",
        kind: "fill",
        mask: { near: { point: [0, 0.1, 0], radius: big ? 0.45 : 0.15 } },
        colour: "#365f1e",
        opacity: 0.7,
      },
      {
        id: "tips",
        kind: "fill",
        mask: {
          near: { point: [0, 0.1, 0], radius: big ? 1.2 : 0.35 },
          invert: true,
        },
        colour: "#8cbf4a",
        opacity: 0.55,
      },
    ],
    size: 1024,
  });
  sets.push({ s: fronds, material: "fern_fronds", set: "fronds" });
  if (st.triangles.length) {
    const stock = L.surface(`${which}_stock`, {
      mesh: st,
      materials: { bark: { colour: "#5a3a22", roughness: 0.92, metallic: 0 } },
      assign: [{ id: "s", material: "bark", body: ["fern"] }],
      layers: [
        {
          id: "fibre",
          kind: "pattern",
          colour: "#6b4628",
          pattern: {
            type: "ribs",
            frame: "body",
            axis: [0, 1, 0],
            origin: [0, 0, 0],
            scale_mm: 14,
            depth_mm: 2,
            colour2: "#3a2414",
          },
        },
      ],
      size: 256,
    });
    sets.push({ s: stock, material: "bark", set: "stock" });
  }
  const e = L.exportKit(which, sets, {
    colour: { from: [0, 0, 0], radius: big ? [0.15, 1.5] : [0.05, 0.45] },
    sway: ["fern_fronds"],
    densityClass: "prop",
  });
  const b = L.box(m);
  L.say(`box ${b.size.join(" x ")} m`);
  const R = big ? 1.4 : 0.45;
  await L.sheet(
    which,
    round,
    e.file,
    [
      EYE(30, "eye height (1.6 m) az30"),
      { az: 150, el: 12, name: "az150" },
      { az: 270, el: 12, name: "az270" },
      { az: 30, el: 80, name: "from above" },
    ],
    [
      {
        name: "arm's length, az30",
        box: [
          [-R * 0.5, 0, -R * 0.5],
          [R * 0.5, R * 0.7, R * 0.5],
        ],
        az: 30,
        el: 20,
      },
      {
        name: "stock and frond bases",
        box: [
          [-0.25 * R, 0, -0.25 * R],
          [0.25 * R, 0.3 * R, 0.25 * R],
        ],
        az: 60,
        el: 15,
      },
      {
        name: "leaflets on a rib",
        box: [
          [0.1 * R, 0.3 * R, 0.1 * R],
          [0.7 * R, 0.9 * R, 0.7 * R],
        ],
        az: 45,
        el: 40,
      },
    ],
    { before: big ? "giant_fern-r5-own.png" : "small_fern-r6-own.png" },
  );
  L.deliver(which, {
    state: "done",
    files: `kit/${which}.glb`,
    mb: +e.full.mb.toFixed(2),
    tris: `${e.full.tris}`,
    budget: big ? "900" : "300",
    size: b.size.join(" x "),
    secs: secs(),
  });
}

// ---------------------------------------------------------------- giant_trunk (four variants)
if (which.startsWith("giant_trunk")) {
  const v = which === "giant_trunk" ? 0 : Number(which.slice(-1)) - 1;
  const rnd = L.rng(101 + v * 37);
  const nFl = [5, 6, 7, 6][v];
  const lean: [number, number] = [
    [0.25, -0.1],
    [-0.15, 0.22],
    [0.1, 0.25],
    [-0.22, -0.12],
  ][v] as [number, number];
  // the foot: the first 12 m, flanges standing on roots that snake over the ground and dive
  const roots = Array.from({ length: nFl }, (_, i) => {
    const a = ((i / nFl) * 360 + (rnd() * 2 - 1) * 14) * (Math.PI / 180);
    const c = Math.cos(a),
      s = Math.sin(a);
    const L1 = 3.4 + rnd() * 1.6;
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [c * 1.6, 1.3, s * 1.6],
        [c * 3.3, 0.55, s * 3.3],
        [c * (3 + L1 * 0.45), 0.28, s * (3 + L1 * 0.45)],
        [c * (3 + L1 * 0.8), 0.08, s * (3 + L1 * 0.8)],
        [c * (3 + L1), -0.5, s * (3 + L1)],
      ] as V3[],
      radius: [0.7, 0.5, 0.36, 0.26, 0.16],
      blend: 0.35,
      end: "taper",
      wander: { amplitude: 0.4, wavelength: 2.8, seed: 10 + i + v * 20 },
      flange: {
        top: 5 + rnd() * 2.2,
        thickness: 0.36,
        edge: 0.15,
        reach: 3.4 + rnd() * 1.8,
        sweep: 2.2,
        wave: 0.1,
      },
    };
  });
  const forks = [0, 2].slice(0, nFl > 5 ? 2 : 1).map((k, j) => {
    const p = roots[k].path;
    const m = p[2];
    const dir = [p[3][0] - p[1][0], 0, p[3][2] - p[1][2]];
    const l = Math.hypot(dir[0], dir[2]);
    const side: V3 = [-dir[2] / l, 0, dir[0] / l];
    const sg = j ? -1 : 1;
    return {
      name: `fork${j + 1}`,
      from: roots[k].name,
      path: [
        [m[0], m[1] + 0.05, m[2]],
        [
          m[0] + (dir[0] / l) * 1.2 + side[0] * sg * 1.0,
          0.12,
          m[2] + (dir[2] / l) * 1.2 + side[2] * sg * 1.0,
        ],
        [
          m[0] + (dir[0] / l) * 2.2 + side[0] * sg * 2.0,
          -0.45,
          m[2] + (dir[2] / l) * 2.2 + side[2] * sg * 2.0,
        ],
      ] as V3[],
      radius: [0.26, 0.19, 0.11],
      blend: 0.25,
      end: "taper",
      wander: { amplitude: 0.2, wavelength: 1.5, seed: 30 + j + v * 20 },
    };
  });
  const r = L.craft(which, [
    {
      name: "foot",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "trunk",
            path: [
              [0, -0.4, 0],
              [0, 3, 0],
              [0, 6, 0],
              [0, 9, 0],
            ],
            radius: [2.75, 2.4, 2.27, 2.2],
            flutes: { count: 13, depth: 0.04 },
            hollows: { depth: 0.36, to: 6.5, wall: 0.4 },
            end: "cut",
          },
          ...roots,
          ...forks,
        ],
        ground: { y: 0, depth: 0.2 },
        resolution: 0.068,
        displace: {
          kind: "furrows",
          depth: 0.08,
          wavelength: 0.8,
          stretch: 8,
          seed: 2 + v,
        },
        facets: { size: 0.32 },
        seed: 3 + v,
        material: "giant_bark",
      },
    },
    {
      name: "column",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "column",
            path: [
              [0, 8.4, 0],
              [0, 25, 0],
              [0, 45, 0],
              [0, 60, 0],
              [0, 72, 0],
            ],
            radius: [2.2, 1.85, 1.45, 1.12, 0.82],
            flutes: { count: 13, depth: 0.04 },
            lean,
            start: "cut",
            end: "cut",
          },
        ],
        displace: {
          kind: "furrows",
          depth: 0.08,
          wavelength: 0.8,
          stretch: 8,
          seed: 2 + v,
        },
        facets: { size: 0.75 },
        material: "giant_bark",
      },
    },
  ]);
  // nodes: `roots` (roots, forks and their flanges), `trunk` (the trunk's foot and the column)
  const mesh = L.regroup(r.mesh, (n) =>
    /:(root|fork)\d/.test(n) ? "roots" : "trunk",
  );
  const regs = names(mesh);
  const frames = [...r.craft.frames.foot, ...r.craft.frames.column];
  const rootRegs = regs.filter((n) => n.startsWith("roots:"));
  const s = L.surface(which, {
    mesh,
    materials: {
      giant_bark: { colour: "#6e3f2a", roughness: 0.88, metallic: 0 },
    },
    assign: [{ id: "bark", material: "giant_bark", body: ["trunk", "roots"] }],
    layers: [
      ...barkLayers(
        frames,
        regs.filter((n) => n.startsWith("trunk:")),
        { mossTop: 3.5 },
      ),
      // roots: the bark runs in long strands along each root, moss in soft patches on top
      ...barkLayers(frames, rootRegs, {
        scale: 200,
        depth: 18,
        mossTop: 2,
      }).map((l: any) =>
        l.id === "bark"
          ? { ...l, id: "root_bark", pattern: { ...l.pattern, stretch: 12 } }
          : {
              ...l,
              id: "root_moss",
              mask: {
                all: [
                  {
                    facing: {
                      direction: [0, 1, 0],
                      from_deg: 10,
                      to_deg: 50,
                      noise: { degrees: 12, scale_mm: 900, seed: 14 },
                    },
                  },
                  { noise: { scale_mm: 1800, from: -0.1, to: 0.25, seed: 16 } },
                ],
                breakup: {
                  scale_mm: 600,
                  amount: 0.25,
                  seed: 18,
                  sharp: false,
                },
              },
            },
      ),
      // rings only on the column's top; the foot's top and the column's start are hidden inside
      ...ringLayers(
        regs.filter((n) => n.includes("column.end")),
        [lean[0], 72, lean[1]],
        [0, 1, 0],
      ),
    ],
    size: 2048,
  });
  const name = which;
  const e = L.exportKit(name, [{ s, material: "giant_bark", set: "bark" }], {
    nodes: [
      { name: "trunk", bodies: ["trunk"] },
      { name: "roots", bodies: ["roots"] },
    ],
    densityClass: "large_nature",
    tiling: { metres: 3, lines: frames, texels: 1024 },
    lod: { ratio: 0.25, mapSize: 512 },
  });
  const b = L.box(mesh);
  L.say(`box ${b.size.join(" x ")} m`);
  await L.sheet(
    name,
    round,
    e.file,
    [
      EYE(30, "whole, az30"),
      EYE(150, "whole, az150"),
      { az: 30, el: 60, name: "foot from above" },
    ],
    [
      {
        name: "first 3 m at eye height, az30",
        box: [
          [-4, 0, -4],
          [4, 3, 4],
        ],
        az: 30,
        el: 4,
      },
      {
        name: "first 3 m, az150",
        box: [
          [-4, 0, -4],
          [4, 3, 4],
        ],
        az: 150,
        el: 4,
      },
      {
        name: "first 3 m, az270",
        box: [
          [-4, 0, -4],
          [4, 3, 4],
        ],
        az: 270,
        el: 4,
      },
      {
        name: "flanges into roots, az210",
        box: [
          [-7, 0, -7],
          [7, 7, 7],
        ],
        az: 210,
        el: 8,
      },
      {
        name: "root on the ground, from above",
        box: [
          [-8, -0.3, -8],
          [8, 1.5, 8],
        ],
        az: 60,
        el: 35,
      },
      {
        name: "column 25 to 45 m",
        box: [
          [-2.5, 25, -2.5],
          [2.5, 45, 2.5],
        ],
        az: 30,
        el: 0,
      },
    ],
    {
      lodFile: e.lodFile,
      before: v === 0 ? "giant_trunk-r3-own.png" : `giant_trunk_${v + 1}-r3-own.png`,
    },
  );
  // the four variants share one row: each run fills its own part
  L.deliver("giant_trunk", {
    state: "done",
    budget: "9000 + lod1",
    [`v${v + 1}`]: `${name}.glb ${e.full.mb.toFixed(2)} MB ${e.full.tris} (lod1 ${e.lod!.mb.toFixed(2)} MB ${e.lod!.tris})`,
  });
  L.say(`time ${secs()} s`);
}

// ---------------------------------------------------------------- giant_crown
if (which === "giant_crown" || which === "giant_crown_full") {
  // origin at the crown's base on the trunk axis (the trunk's 35 m); the stem runs up inside the
  // trunk's top and ends at 37 m (the trunk's top, where the game sets the limbs' highest point).
  // `giant_crown_full`: the same statements with the triangles the masses want (a second file).
  const full = which === "giant_crown_full";
  const rnd = L.rng(707);
  const stem: V3[] = [
    [0, 0, 0],
    [0, 12, 0],
    [0, 26, 0],
    [0, 37, 0],
  ];
  // small dead stubs below the live crown (torn ends)
  const stubs = Array.from({ length: 7 }, (_, i) => {
    const y = 0.6 + i * 0.7 + rnd() * 0.4;
    const a = i * 2.4 + rnd() * 0.5;
    const c = Math.cos(a),
      s = Math.sin(a);
    const l = 1.6 + rnd() * 1.4;
    return {
      name: `stub${i + 1}`,
      from: "stem",
      path: [
        [c * 0.6, y, s * 0.6],
        [c * l, y + 0.15 + rnd() * 0.3, s * l],
      ] as V3[],
      radius: [0.24, 0.13],
      blend: 0.2,
      end: "torn",
    };
  });
  // live limbs in tiers (whorls of four): long and drooping low down, shorter and rising higher up;
  // heavy at the stem, tapering, the longer ones forking once
  const limbs: object[] = [];
  const forks: object[] = [];
  const TIERS = 9;
  for (let k = 0; k < TIERS; k++) {
    const y0 = 4.5 + k * 3.4 + rnd() * 0.6;
    const h = (y0 - 4.5) / 29;
    // six limbs a whorl low down, four near the top
    const per = h < 0.45 ? 6 : h < 0.75 ? 5 : 4;
    for (let j = 0; j < per; j++) {
      const a = k * 0.7 + (j * 2 * Math.PI) / per + (rnd() - 0.5) * 0.5;
      const c = Math.cos(a),
        s = Math.sin(a);
      // lengths vary a lot (an old crown, not a cone); now and then a limb is missing (a gap)
      const R = (13.2 - h * 9) * (0.7 + 0.6 * rnd());
      if (rnd() < 0.12) continue;
      // low limbs rise a little and sag at the tip; high limbs rise
      const mid = 0.9 + h * 1.5;
      const tip = -2.4 + h * 4.8;
      const r0 = 0.62 - h * 0.32;
      const name = `limb${k + 1}_${j + 1}`;
      const P: V3[] = [
        [c * 0.6, y0, s * 0.6],
        [c * R * 0.3, y0 + mid * 0.8, s * R * 0.3],
        [c * R * 0.62, y0 + mid, s * R * 0.62],
        [c * R, y0 + tip, s * R],
      ];
      limbs.push({
        name,
        from: "stem",
        path: P,
        radius: [r0, r0 * 0.62, r0 * 0.4, 0.15],
        blend: 0.55,
        end: "taper",
        wander: { amplitude: 0.45, wavelength: 3.5, seed: 50 + k * 4 + j },
      });
      if (R > 6) {
        // a fork leaving at about half the limb's length, off to one side
        const sg = rnd() < 0.5 ? -1 : 1;
        const b = a + sg * (0.55 + rnd() * 0.25);
        const m = P[2];
        const fl = R * 0.45;
        forks.push({
          name: `fork${k + 1}_${j + 1}`,
          from: name,
          path: [
            [m[0] * 0.92, m[1] - 0.05, m[2] * 0.92],
            [
              m[0] + Math.cos(b) * fl * 0.5,
              m[1] + 0.3,
              m[2] + Math.sin(b) * fl * 0.5,
            ],
            [m[0] + Math.cos(b) * fl, m[1] - 0.6 + h * 1.5, m[2] + Math.sin(b) * fl],
          ] as V3[],
          radius: [r0 * 0.38, r0 * 0.28, 0.15],
          blend: 0.3,
          end: "taper",
        });
      }
    }
  }
  // the top: three short limbs rising out of the stem's end
  const tops = [0, 1, 2].map((k) => {
    const a = k * 2.1 + 0.5;
    return {
      name: `top${k + 1}`,
      from: "stem",
      path: [
        [Math.cos(a) * 0.2, 32, Math.sin(a) * 0.2],
        [Math.cos(a) * 1.8, 34.4, Math.sin(a) * 1.8],
        [Math.cos(a) * 3.2, 36.4, Math.sin(a) * 3.2],
      ] as V3[],
      radius: [0.3, 0.22, 0.15],
      blend: 0.3,
      end: "taper",
    };
  });
  const leafy = [...limbs, ...forks, ...tops].map((b: any) => b.name);
  const r = L.craft(which, [
    {
      name: "limbs",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "stem",
            path: stem,
            radius: [1.35, 1.05, 0.78, 0.55],
            start: "cut",
            end: "cut",
          },
          ...stubs,
          ...limbs,
          ...forks,
          ...tops,
        ],
        displace: {
          kind: "furrows",
          depth: 0.04,
          wavelength: 0.45,
          stretch: 7,
        },
        facets: { triangles: full ? 4000 : 2000 },
        material: "giant_bark",
      },
    },
    {
      name: "foliage",
      kind: "foliage",
      spec: {
        on: "limbs",
        branches: leafy,
        clump: {
          shape: "mass",
          size: 2.6,
          thickness: 0.42,
          droop: 1.1,
          lift: 0.3,
          tiers: 1,
          merge: 1.0,
          taper: 0.55,
          from: 0.22,
          raggedness: 0.14,
          gaps: 0.2,
        },
        seed: 9,
        facets: { triangles: full ? 14000 : 4500 },
        material: "canopy_leaves",
      },
    },
  ]);
  const m = r.mesh;
  const bark = L.pick(m, (n) => !n.startsWith("foliage:"));
  const leaves = L.pick(m, (n) => n.startsWith("foliage:"));
  const sb = L.surface(`${which}_limbs`, {
    mesh: bark,
    materials: {
      giant_bark: { colour: "#6e3f2a", roughness: 0.88, metallic: 0 },
    },
    assign: [{ id: "bark", material: "giant_bark", body: ["limbs"] }],
    layers: [
      ...barkLayers(r.craft.frames.limbs, names(bark), {
        scale: 170,
        depth: 10,
        moss: false,
      }),
      {
        id: "moss_top",
        kind: "fill",
        colour: "#556f2a",
        opacity: 0.85,
        mask: {
          all: [
            {
              facing: {
                direction: [0, 1, 0],
                from_deg: 10,
                to_deg: 40,
                noise: { degrees: 12, scale_mm: 900 },
              },
            },
            { noise: { scale_mm: 3000, from: -0.1, to: 0.3, seed: 3 } },
          ],
        },
      },
      ...ringLayers(names(bark), [0, 0, 0], [0, 1, 0], "#9a6a44"),
    ],
    size: 1024,
  });
  // needles as plain tone with painted clusters at a scale that survives the mips (no fine pattern):
  // lit tops, dark undersides, lighter tips of the sprays
  const sl = L.surface(`${which}_leaves`, {
    mesh: leaves,
    materials: {
      canopy_leaves: { colour: "#2b5236", roughness: 0.82, metallic: 0 },
    },
    assign: [{ id: "leaves", material: "canopy_leaves", body: ["foliage"] }],
    layers: [
      {
        id: "lit",
        kind: "fill",
        colour: "#5d8c4c",
        opacity: 0.85,
        mask: {
          all: [
            {
              facing: {
                direction: [0, 1, 0],
                from_deg: 10,
                to_deg: 55,
                noise: { degrees: 14, scale_mm: 2200 },
              },
            },
            { noise: { scale_mm: 1800, from: -0.35, to: 0.25, seed: 23 } },
          ],
        },
      },
      {
        id: "under",
        kind: "fill",
        colour: "#1a3322",
        opacity: 0.6,
        mask: { facing: { direction: [0, -1, 0], from_deg: 5, to_deg: 60 } },
      },
      // painted clusters over everything (also the undersides): two tones at a size that holds
      {
        id: "clusters",
        kind: "fill",
        colour: "#21432c",
        opacity: 0.6,
        mask: { noise: { scale_mm: 1400, from: 0.05, to: 0.4, seed: 21 } },
      },
      {
        id: "sprays",
        kind: "fill",
        colour: "#3d6b45",
        opacity: 0.5,
        mask: { noise: { scale_mm: 1100, from: 0.3, to: 0.6, seed: 27 } },
      },
      {
        id: "deep",
        kind: "fill",
        colour: "#10241a",
        opacity: 0.6,
        mask: { occlusion: [0, 0.45] },
      },
    ],
    size: 1024,
  });
  const e = L.exportKit(
    which,
    [
      { s: sb, material: "giant_bark", set: "limbs" },
      { s: sl, material: "canopy_leaves", set: "leaves" },
    ],
    {
      nodes: [
        { name: "limbs", bodies: ["limbs"] },
        { name: "foliage", bodies: ["foliage"] },
      ],
      colour: { from: [0, 20, 0], radius: [2, 14] },
      sway: ["canopy_leaves"],
      densityClass: "large_nature",
      // the copy stops at chart borders (about 55 % of the asked cut): asked low to land near a quarter
      lod: { ratio: 0.1, mapSize: 256 },
    },
  );
  const b = L.box(m);
  L.say(`box ${b.size.join(" x ")} m`);
  // the crown's origin is at 35 m: a camera on the ground is 35 m under it
  await L.sheet(
    which,
    round,
    e.file,
    [
      { az: 30, el: 5, name: "side az30" },
      { az: 150, el: 5, name: "side az150" },
      {
        name: "from the ground (1.7 m, 9 m out), looking up",
        camera: { fov: 75, position: [9, -33.3, 3], target: [0, 18, 0] },
      },
      {
        name: "from a deck (15 m, 8 m out), looking up and along",
        camera: { fov: 75, position: [8, -20, -2], target: [-6, 10, 4] },
      },
      {
        name: "straight up from the trunk's foot",
        camera: { fov: 80, position: [2.5, -33.3, 0.5], target: [0, 20, 0] },
      },
      { az: 30, el: 85, name: "from above (gaps)" },
    ],
    [
      {
        name: "a limb's mass, side",
        box: [
          [-14, 2, -14],
          [0, 14, 0],
        ],
        az: 225,
        el: 10,
      },
      {
        name: "stubs and limbs at the stem, from below",
        box: [
          [-5, -1, -5],
          [5, 12, 5],
        ],
        az: 60,
        el: -35,
      },
    ],
    { lodFile: e.lodFile, before: "giant_crown-r5-own.png" },
  );
  L.deliver(which === "giant_crown" ? "giant_crown" : "giant_crown_full", {
    state: "done",
    files: `kit/${which}.glb, kit/${which}_lod1.glb`,
    mb: `${e.full.mb.toFixed(2)} (lod1 ${e.lod!.mb.toFixed(2)})`,
    tris: `${e.full.tris} (${e.lod!.tris})`,
    budget: full ? "over the contract: what the masses want" : "7000 + lod1",
    size: b.size.join(" x "),
  });
  L.say(`time ${secs()} s`);
}

// ---------------------------------------------------------------- one-craft props
/** One craft, one surface per material set, export, sheet, delivery row. */
async function prop(o: {
  bodies: object[];
  sets: {
    material: string;
    def: object;
    keep: (region: string) => boolean;
    layers: (regions: string[], frames: any) => object[];
    size: number;
  }[];
  regroup?: (region: string) => string;
  nodes?: object[];
  colour?: object;
  sway?: string[];
  lod?: { ratio: number; mapSize?: number };
  densityClass?: string;
  views: { az: number; el: number; name: string }[];
  closes: { name: string; box: [V3, V3]; az: number; el: number }[];
  before: string;
  budget: string;
  fault?: string;
}) {
  const r = L.craft(which, o.bodies);
  const mesh = o.regroup ? L.regroup(r.mesh, o.regroup) : r.mesh;
  const frames = Object.values(r.craft.frames ?? {}).flat();
  const sets: L.Set[] = o.sets.map((s, i) => {
    const part = L.pick(mesh, s.keep);
    const bodies = [...new Set(part.regions.map((g: any) => g.op))];
    const sr = L.surface(`${which}_${s.material}`, {
      mesh: part,
      materials: { [s.material]: s.def },
      assign: [{ id: "m", material: s.material, body: bodies }],
      layers: s.layers(names(part), frames),
      size: s.size,
    });
    return { s: sr, material: s.material, set: `s${i + 1}` };
  });
  const e = L.exportKit(which, sets, {
    ...(o.nodes ? { nodes: o.nodes } : {}),
    ...(o.colour ? { colour: o.colour, sway: o.sway } : {}),
    densityClass: o.densityClass ?? "prop",
    ...(o.lod ? { lod: o.lod } : {}),
  });
  const b = L.box(mesh);
  L.say(`box ${b.size.join(" x ")} m`);
  await L.sheet(which, round, e.file, o.views, o.closes, {
    lodFile: e.lodFile,
    before: o.before,
  });
  L.deliver(which, {
    state: "done",
    files: `kit/${which}.glb${e.lodFile ? `, kit/${which}_lod1.glb` : ""}`,
    mb: e.lod
      ? `${e.full.mb.toFixed(2)} (lod1 ${e.lod.mb.toFixed(2)})`
      : e.full.mb.toFixed(2),
    tris: e.lod ? `${e.full.tris} (${e.lod.tris})` : `${e.full.tris}`,
    budget: o.budget,
    size: b.size.join(" x "),
    secs: secs(),
    ...(o.fault ? { fault: o.fault } : {}),
  });
  return { r, mesh, e };
}
const BARK_DEF = { colour: "#6b5544", roughness: 0.9, metallic: 0 };
const GBARK_DEF = { colour: "#6e3f2a", roughness: 0.88, metallic: 0 };
const notEnd = (n: string) => !/\.(end|start|plate)~/.test(n);

// ---------------------------------------------------------------- fallen_giant
if (which === "fallen_giant") {
  // lies along x with its root end at -x (the export turns it: root end at +x in the file, as the
  // game wants); the trunk rests on the ground, the torn-out root plate stands on end
  const rnd = L.rng(31);
  const roots = Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2 + (rnd() - 0.5) * 0.35;
    const c = Math.cos(a),
      s = Math.sin(a);
    const R = 2.7 + rnd() * 1.3;
    const y = (v: number) => Math.max(0.15, 1.75 + v);
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [0.3, y(c * 1.0), s * 1.0],
        [-0.15, y(c * (R * 0.55)), s * (R * 0.55)],
        [-0.5 - rnd() * 0.3, y(c * R), s * R],
        [-0.9 - rnd() * 0.5, y(c * (R + 0.6)) - 0.15, s * (R + 0.6)],
      ] as V3[],
      radius: [0.62, 0.46, 0.33, 0.22],
      blend: 0.6,
      end: "torn",
      wander: { amplitude: 0.22, wavelength: 1.6, seed: 40 + i },
    };
  });
  await prop({
    bodies: [
      {
        name: "fallen",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "trunk",
              path: [
                [-0.3, 1.75, 0],
                [1, 1.68, 0],
                [4, 1.58, 0],
                [10, 1.45, 0],
                [20, 1.25, 0],
                [28.5, 1.05, 0],
              ],
              radius: [2.35, 1.9, 1.62, 1.45, 1.2, 0.95],
              flutes: { count: 13, depth: 0.04 },
              end: "torn",
              plate: { depth: 1.1, material: "trail_dirt" },
            },
            ...roots,
            // two broken limb stubs near the far end
            {
              name: "stub1",
              from: "trunk",
              path: [
                [20, 1.9, 0.6],
                [21, 3, 1.4],
              ],
              radius: [0.35, 0.24],
              blend: 0.3,
              end: "torn",
            },
            {
              name: "stub2",
              from: "trunk",
              path: [
                [24, 1.6, -0.6],
                [25, 2.2, -1.8],
              ],
              radius: [0.3, 0.2],
              blend: 0.3,
              end: "torn",
            },
          ],
          ground: { y: 0, depth: 0.25 },
          displace: {
            kind: "furrows",
            depth: 0.06,
            wavelength: 0.55,
            stretch: 7,
          },
          facets: { size: 0.38 },
          seed: 4,
          material: "giant_bark",
        },
      },
    ],
    regroup: (n) => (/:(root\d+)|\.plate/.test(n) ? "root_plate" : "trunk"),
    nodes: [
      { name: "trunk", bodies: ["trunk"] },
      { name: "root_plate", bodies: ["root_plate"] },
    ],
    sets: [
      {
        material: "giant_bark",
        def: GBARK_DEF,
        keep: (n) => !n.includes(".plate"),
        size: 2048,
        layers: (regs, frames) => [
          ...barkLayers(frames, regs, { mossTop: 4.5, scale: 220, depth: 20 }),
          ...ringLayers(regs, [28.5, 1.05, 0], [1, 0, 0], "#a8744a"),
        ],
      },
      {
        material: "trail_dirt",
        def: { colour: "#3b2b1d", roughness: 0.95, metallic: 0 },
        keep: (n) => n.includes(".plate"),
        size: 512,
        layers: () => [
          {
            id: "soil_var",
            kind: "fill",
            colour: "#54392a",
            opacity: 0.7,
            mask: { noise: { scale_mm: 900, from: 0, to: 0.4, seed: 8 } },
          },
          {
            id: "stones",
            kind: "fill",
            colour: "#7a756b",
            opacity: 1,
            mask: { noise: { scale_mm: 380, from: 0.42, to: 0.5, seed: 5 } },
          },
          {
            id: "clods",
            kind: "fill",
            colour: "#2a1d14",
            opacity: 0.8,
            mask: { noise: { scale_mm: 250, from: 0.1, to: 0.3, seed: 3 } },
          },
        ],
      },
    ],
    densityClass: "large_nature",
    views: [
      EYE(120, "root plate, eye height"),
      EYE(20, "side az20"),
      EYE(200, "side az200"),
      { az: 120, el: 45, name: "from above" },
    ],
    closes: [
      {
        name: "root plate face",
        box: [
          [-3, 0, -4.5],
          [1, 6, 4.5],
        ],
        az: 90,
        el: 4,
      },
      {
        name: "root ends",
        box: [
          [-3, 0, 0.5],
          [0.5, 5.5, 4.8],
        ],
        az: 120,
        el: 8,
      },
      {
        name: "torn crown end",
        box: [
          [26, 0, -2],
          [29, 2.5, 2],
        ],
        az: 80,
        el: 8,
      },
      {
        name: "stubs and moss, eye height",
        box: [
          [18, 0, -2.5],
          [26, 3.2, 2.5],
        ],
        az: 20,
        el: 4,
      },
    ],
    before: "fallen_giant-r7-own.png",
    budget: "7000",
  });
}

// ---------------------------------------------------------------- stump
if (which === "stump") {
  const roots = [20, 105, 190, 280].map((d, i) => {
    const a = (d * Math.PI) / 180;
    const c = Math.cos(a),
      s = Math.sin(a);
    return {
      name: `root${i + 1}`,
      from: "trunk",
      path: [
        [c * 0.35, 0.28, s * 0.35],
        [c * 0.62, 0.1, s * 0.62],
        [c * 0.75, -0.15, s * 0.75],
      ] as V3[],
      radius: [0.17, 0.12, 0.07],
      blend: 0.12,
      end: "taper",
      flange: { top: 0.5, thickness: 0.12, edge: 0.05, reach: 0.4 },
    };
  });
  await prop({
    bodies: [
      {
        name: "stump",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "trunk",
              path: [
                [0, -0.15, 0],
                [0, 0.4, 0],
                [0, 0.72, 0],
              ],
              radius: [0.5, 0.45, 0.42],
              flutes: { count: 9, depth: 0.05 },
              hollows: { depth: 0.18, to: 0.6, wall: 0.5 },
              end: "torn",
            },
            ...roots,
          ],
          ground: { y: 0, depth: 0.04 },
          displace: {
            kind: "furrows",
            depth: 0.025,
            wavelength: 0.18,
            stretch: 6,
          },
          facets: { triangles: 780 },
          seed: 6,
          material: "bark",
        },
      },
    ],
    sets: [
      {
        material: "bark",
        def: BARK_DEF,
        keep: () => true,
        size: 1024,
        layers: (regs, frames) => [
          ...barkLayers(frames, regs, {
            colour: "#6b5544",
            colour2: "#2c2219",
            scale: 90,
            depth: 8,
            mossTop: 0.9,
          }),
          // the rotten top: soft dark wood with rings, moss creeping on
          ...ringLayers(regs, [0, 0.72, 0], [0, 1, 0], "#7a5a3c"),
          {
            id: "rot",
            kind: "fill",
            on: { region: regs.filter((n) => !notEnd(n)) },
            colour: "#4a3424",
            opacity: 0.7,
            mask: { noise: { scale_mm: 140, from: -0.1, to: 0.3, seed: 2 } },
          },
          {
            id: "top_moss",
            kind: "fill",
            on: { region: regs.filter((n) => !notEnd(n)) },
            colour: "#567a2c",
            opacity: 0.9,
            mask: { noise: { scale_mm: 220, from: 0.25, to: 0.45, seed: 9 } },
          },
        ],
      },
    ],
    views: [
      EYE(30, "eye height az30"),
      EYE(160, "az160"),
      { az: 30, el: 60, name: "rotten top" },
    ],
    closes: [
      {
        name: "roots into the soil",
        box: [
          [-0.8, -0.1, -0.8],
          [0.8, 0.5, 0.8],
        ],
        az: 60,
        el: 15,
      },
    ],
    before: "stump-r7-own.png",
    budget: "800",
  });
}

// ---------------------------------------------------------------- fallen_log
if (which === "fallen_log") {
  await prop({
    bodies: [
      {
        name: "log",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "trunk",
              path: [
                [-4, 0.36, 0],
                [-1, 0.37, 0],
                [2, 0.36, 0],
                [4, 0.34, 0],
              ],
              radius: [0.45, 0.42, 0.39, 0.36],
              flutes: { count: 9, depth: 0.03 },
              start: "torn",
              end: "torn",
              wander: { amplitude: 0.08, wavelength: 4, seed: 2 },
            },
            {
              name: "stub1",
              from: "trunk",
              path: [
                [-1.5, 0.6, 0.15],
                [-1.1, 0.95, 0.45],
              ],
              radius: [0.12, 0.08],
              blend: 0.08,
              end: "torn",
            },
            {
              name: "stub2",
              from: "trunk",
              path: [
                [1.6, 0.55, -0.2],
                [2.1, 0.75, -0.6],
              ],
              radius: [0.1, 0.07],
              blend: 0.08,
              end: "torn",
            },
          ],
          ground: { y: 0, depth: 0.08 },
          displace: {
            kind: "furrows",
            depth: 0.02,
            wavelength: 0.16,
            stretch: 7,
          },
          facets: { triangles: 950 },
          seed: 5,
          material: "bark",
        },
      },
    ],
    sets: [
      {
        material: "bark",
        def: BARK_DEF,
        keep: () => true,
        size: 1024,
        layers: (regs, frames) => [
          ...barkLayers(frames, regs, {
            colour: "#6b5544",
            colour2: "#2c2219",
            scale: 100,
            depth: 8,
            mossTop: 1,
          }),
          ...ringLayers(regs, [4, 0.34, 0], [1, 0, 0], "#9a7650"),
        ],
      },
    ],
    views: [
      EYE(20, "eye height az20"),
      EYE(200, "az200"),
      { az: 60, el: 50, name: "walking top" },
    ],
    closes: [
      {
        name: "torn end and stub",
        box: [
          [2, 0, -1],
          [4.3, 1, 1],
        ],
        az: 70,
        el: 10,
      },
      {
        name: "moss on top",
        box: [
          [-3, 0, -0.6],
          [0, 0.9, 0.6],
        ],
        az: 0,
        el: 30,
      },
    ],
    before: "fallen_log-r6-own.png",
    budget: "1000",
  });
}

// ---------------------------------------------------------------- rock (four shapes as nodes)
if (which === "rock") {
  const rock = (i: number) => ({
    name: `rock_${i + 1}`,
    kind: "branches",
    spec: {
      branches: [
        {
          name: "body",
          path: [
            [-0.45 + 0.05 * i, 0.15 + 0.05 * (i % 2), -0.1],
            [0.4 - 0.05 * i, 0.25, 0.12 * (i - 1.5)],
          ],
          radius: [0.48 - 0.04 * i, 0.38 + 0.03 * i],
        },
      ],
      ground: { y: 0, depth: 0.12 },
      displace: {
        kind: i % 2 ? "strata" : "noise",
        depth: 0.12,
        wavelength: 0.5,
        seed: 3 + i,
      },
      facets: { size: 0.24 },
      material: "stone",
    },
  });
  const layers = () => [
    {
      id: "tone",
      kind: "fill",
      colour: "#6f7068",
      opacity: 0.6,
      mask: { noise: { scale_mm: 400, from: -0.2, to: 0.4, seed: 2 } },
    },
    {
      id: "cracks",
      kind: "fill",
      colour: "#4c4d48",
      opacity: 0.7,
      mask: { occlusion: [0, 0.6] },
    },
    {
      id: "moss_cap",
      kind: "fill",
      colour: "#4f6f28",
      opacity: 0.95,
      roughness: 0.95,
      mask: {
        facing: {
          direction: [0, 1, 0],
          from_deg: 0,
          to_deg: 40,
          noise: { degrees: 10, scale_mm: 300, seed: 7 },
        },
        breakup: { scale_mm: 150, amount: 0.3, seed: 9, sharp: false },
      },
    },
  ];
  // each shape built and surfaced on its own (no shadow of one on another), written as four nodes
  const sets: L.Set[] = [];
  let tris = 0;
  for (let i = 0; i < 4; i++) {
    const r = L.craft(`rock_${i + 1}`, [rock(i)]);
    tris = Math.max(tris, L.tris(r.mesh));
    const s = L.surface(`rock_${i + 1}`, {
      mesh: r.mesh,
      materials: { stone: { colour: "#8a8a80", roughness: 0.85, metallic: 0 } },
      assign: [{ id: "m", material: "stone", body: [`rock_${i + 1}`] }],
      layers: layers(),
      size: 512,
    });
    sets.push({ s, material: "stone", set: `r${i + 1}` });
  }
  const e = L.exportKit("rock", sets, {
    nodes: [0, 1, 2, 3].map((i) => ({
      name: `rock_${i + 1}`,
      bodies: [`rock_${i + 1}`],
    })),
    densityClass: "prop",
  });
  const pv = L.previewApart("rock-apart.glb", sets, 2);
  await L.sheet(
    "rock",
    round,
    pv,
    [
      EYE(20, "rock_1 to rock_4, eye height"),
      EYE(200, "az200"),
      { az: 20, el: 60, name: "from above (moss caps)" },
    ],
    [
      {
        name: "rock_1 at arm's length",
        box: [
          [-4, 0, -1],
          [-2, 1, 1],
        ],
        az: 20,
        el: 15,
      },
    ],
    { before: "rock-r7-own.png", cols: 2 },
  );
  L.deliver("rock", {
    state: "done",
    files: "kit/rock.glb",
    mb: e.full.mb.toFixed(2),
    tris: `${e.full.tris} (four nodes, largest ${tris})`,
    budget: "800 a shape",
    secs: secs(),
  });
}

const LEAF_DEF = { colour: "#5b8f3a", roughness: 0.55, metallic: 0 };
const leafLayers = () => [
  {
    id: "lit",
    kind: "fill",
    colour: "#86b85a",
    opacity: 0.7,
    mask: {
      facing: {
        direction: [0, 1, 0],
        from_deg: 15,
        to_deg: 60,
        noise: { degrees: 12, scale_mm: 400 },
      },
    },
  },
  {
    id: "under",
    kind: "fill",
    colour: "#2d4f24",
    opacity: 0.7,
    mask: { facing: { direction: [0, -1, 0], from_deg: 10, to_deg: 60 } },
  },
  {
    id: "clusters",
    kind: "fill",
    colour: "#3f6f2c",
    opacity: 0.6,
    mask: { noise: { scale_mm: 180, from: 0.05, to: 0.35, seed: 5 } },
  },
];

// ---------------------------------------------------------------- understory_tree
if (which === "understory_tree") {
  const rnd = L.rng(55);
  const limbs = Array.from({ length: 8 }, (_, i) => {
    const y0 = 4.2 + i * 0.95;
    const a = i * 2.39996;
    const c = Math.cos(a),
      s = Math.sin(a);
    const R = (2.6 - i * 0.2) * (0.8 + 0.4 * rnd());
    return {
      name: `limb${i + 1}`,
      from: "trunk",
      path: [
        [c * 0.05, y0, s * 0.05],
        [c * R * 0.5, y0 + 0.5, s * R * 0.5],
        [c * R, y0 + 0.75, s * R],
      ] as V3[],
      radius: [0.09, 0.07, 0.055],
      blend: 0.08,
      end: "taper",
      wander: { amplitude: 0.15, wavelength: 1.4, seed: 60 + i },
    };
  });
  await prop({
    bodies: [
      {
        name: "tree",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "trunk",
              path: [
                [0, -0.1, 0],
                [0.1, 4, 0.05],
                [-0.05, 9, 0.1],
                [0.05, 12.6, 0],
              ],
              radius: [0.24, 0.17, 0.11, 0.06],
              end: "taper",
              wander: { amplitude: 0.12, wavelength: 4, seed: 3 },
            },
            ...limbs,
          ],
          ground: { y: 0, depth: 0.08 },
          resolution: 0.04,
          facets: { size: 0.16 },
          material: "bark",
        },
      },
      {
        name: "foliage",
        kind: "foliage",
        spec: {
          on: "tree",
          clump: {
            shape: "pad",
            size: 0.85,
            thickness: 0.38,
            overlap: 0.15,
            from: 0.35,
            taper: 0.6,
            raggedness: 0.1,
          },
          seed: 4,
          material: "understory_leaves",
        },
      },
    ],
    regroup: (n) => (n.startsWith("foliage:") ? "foliage" : "trunk"),
    nodes: [
      { name: "trunk", bodies: ["trunk"] },
      { name: "foliage", bodies: ["foliage"] },
    ],
    sets: [
      {
        material: "bark",
        def: BARK_DEF,
        keep: (n) => n.startsWith("trunk:"),
        size: 512,
        layers: (regs, frames) =>
          barkLayers(frames, regs, {
            colour: "#7a6a58",
            colour2: "#3a3026",
            scale: 60,
            depth: 4,
            mossTop: 1.5,
          }),
      },
      {
        material: "understory_leaves",
        def: LEAF_DEF,
        keep: (n) => n.startsWith("foliage:"),
        size: 512,
        layers: leafLayers,
      },
    ],
    colour: { from: [0, 4, 0], radius: [0.3, 3] },
    sway: ["understory_leaves"],
    lod: { ratio: 0.3, mapSize: 256 },
    views: [
      EYE(30, "eye height az30"),
      EYE(150, "az150"),
      { az: 30, el: -40, name: "from below" },
    ],
    closes: [
      {
        name: "pads on a limb",
        box: [
          [-3, 4, -3],
          [3, 8, 3],
        ],
        az: 30,
        el: 5,
      },
      {
        name: "trunk at eye height",
        box: [
          [-0.6, 0, -0.6],
          [0.6, 2, 0.6],
        ],
        az: 30,
        el: 4,
      },
    ],
    before: "understory_tree-r6-own.png",
    budget: "2500 + lod1",
  });
}

// ---------------------------------------------------------------- shrub
if (which === "shrub") {
  const stems = Array.from({ length: 5 }, (_, i) => {
    const a = i * 1.26 + 0.3;
    return {
      name: `stem${i + 1}`,
      from: "base",
      path: [
        [0, 0.05, 0],
        [Math.cos(a) * 0.25, 0.4, Math.sin(a) * 0.25],
        [Math.cos(a) * 0.5, 0.8, Math.sin(a) * 0.5],
      ] as V3[],
      radius: [0.045, 0.035, 0.028],
      blend: 0.04,
      end: "taper",
    };
  });
  await prop({
    bodies: [
      {
        name: "bush",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "base",
              path: [
                [0, -0.08, 0],
                [0, 0.12, 0],
              ],
              radius: [0.07, 0.06],
            },
            ...stems,
          ],
          ground: { y: 0, depth: 0.06 },
          resolution: 0.02,
          facets: { triangles: 220 },
          material: "bark",
        },
      },
      {
        name: "leaves",
        kind: "foliage",
        spec: {
          on: "bush",
          branches: stems.map((s) => s.name),
          clump: {
            size: 0.26,
            raggedness: 0.35,
            gaps: 0.25,
            from: 0.1,
            spread: 0.14,
            lift: 0.04,
          },
          seed: 6,
          resolution: 0.07,
          facets: { size: 0.17 },
          material: "understory_leaves",
        },
      },
    ],
    sets: [
      {
        material: "bark",
        def: BARK_DEF,
        keep: (n) => !n.startsWith("leaves:"),
        size: 256,
        layers: (regs, frames) =>
          barkLayers(frames, regs, {
            colour: "#5e4c3c",
            colour2: "#2c2219",
            scale: 30,
            depth: 2,
            moss: false,
          }),
      },
      {
        material: "understory_leaves",
        def: { colour: "#3f7a34", roughness: 0.35, metallic: 0 },
        keep: (n) => n.startsWith("leaves:"),
        size: 512,
        layers: leafLayers,
      },
    ],
    colour: { from: [0, 0, 0], radius: [0.25, 1] },
    sway: ["understory_leaves"],
    views: [
      EYE(30, "eye height az30"),
      EYE(160, "az160"),
      { az: 30, el: 60, name: "from above" },
    ],
    closes: [
      {
        name: "stems under the leaves",
        box: [
          [-0.6, 0, -0.6],
          [0.6, 0.7, 0.6],
        ],
        az: 60,
        el: 4,
      },
    ],
    before: "shrub-r8-own.png",
    budget: "800",
  });
}

// ---------------------------------------------------------------- moss_mound
if (which === "moss_mound") {
  await prop({
    bodies: [
      {
        name: "mound",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "hump",
              path: [
                [-0.2, -0.86, 0.02],
                [0.22, -0.88, -0.03],
              ],
              radius: [1.2, 1.12],
            },
          ],
          ground: { y: 0, depth: 0.04 },
          displace: { kind: "lumps", depth: 0.04, wavelength: 0.3, seed: 4 },
          facets: { size: 0.2 },
          material: "moss",
        },
      },
    ],
    sets: [
      {
        material: "moss",
        def: { colour: "#3f6a24", roughness: 0.95, metallic: 0 },
        keep: () => true,
        size: 512,
        layers: () => [
          {
            id: "tips",
            kind: "fill",
            colour: "#7a9a36",
            opacity: 0.7,
            mask: {
              all: [
                { facing: { direction: [0, 1, 0], from_deg: 0, to_deg: 40 } },
                { noise: { scale_mm: 120, from: 0, to: 0.4, seed: 3 } },
              ],
            },
          },
          {
            id: "deep",
            kind: "fill",
            colour: "#2a4a1a",
            opacity: 0.7,
            mask: { occlusion: [0, 0.6] },
          },
          {
            id: "cushion",
            kind: "fill",
            colour: "#4d7a2c",
            opacity: 0.6,
            mask: { noise: { scale_mm: 90, from: 0, to: 0.3, seed: 5 } },
          },
        ],
      },
    ],
    views: [EYE(30, "eye height az30"), { az: 30, el: 50, name: "from above" }],
    closes: [
      {
        name: "edge into the ground",
        box: [
          [0.2, 0, -0.6],
          [0.9, 0.4, 0.6],
        ],
        az: 80,
        el: 10,
      },
    ],
    before: "moss_mound-r8-own.png",
    budget: "300",
  });
}

// ---------------------------------------------------------------- stepping_stone
if (which === "stepping_stone") {
  await prop({
    bodies: [
      {
        name: "stone",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "body",
              path: [
                [-0.1, -0.5, 0],
                [0.1, -0.51, 0.02],
              ],
              radius: [0.75, 0.72],
            },
          ],
          ground: { y: -0.1, depth: 0.05 },
          displace: { kind: "noise", depth: 0.02, wavelength: 0.35, seed: 2 },
          facets: { size: 0.17 },
          material: "stone",
        },
      },
    ],
    sets: [
      {
        material: "stone",
        def: { colour: "#86857c", roughness: 0.75, metallic: 0 },
        keep: () => true,
        size: 512,
        layers: () => [
          // wet dark sides, dry top
          {
            id: "wet",
            kind: "fill",
            colour: "#3f3e3a",
            opacity: 0.85,
            roughness: 0.25,
            mask: { height: { axis: "y", from: -1, to: 0.14 } },
          },
          {
            id: "tone",
            kind: "fill",
            colour: "#9a998e",
            opacity: 0.5,
            mask: { noise: { scale_mm: 250, from: 0, to: 0.5, seed: 4 } },
          },
        ],
      },
    ],
    views: [EYE(30, "eye height az30"), { az: 30, el: 60, name: "from above" }],
    closes: [],
    before: "stepping_stone-r8-own.png",
    budget: "200",
  });
}

// ---------------------------------------------------------------- backdrop_trunk
if (which === "backdrop_trunk") {
  await prop({
    bodies: [
      {
        name: "far",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "column",
              path: [
                [0, -0.5, 0],
                [0, 2, 0],
                [0, 30, 0],
                [0, 80, 0],
              ],
              radius: [3, 2.4, 1.8, 0.8],
              flutes: { count: 7, depth: 0.08 },
              end: "cut",
            },
          ],
          ground: { y: 0, depth: 0.3 },
          facets: { triangles: 190 },
          material: "giant_bark",
        },
      },
    ],
    sets: [
      {
        material: "giant_bark",
        def: GBARK_DEF,
        keep: () => true,
        size: 256,
        layers: (regs, frames) =>
          barkLayers(frames, regs.filter(notEnd), {
            moss: false,
            scale: 400,
            depth: 6,
          }),
      },
    ],
    densityClass: "large_nature",
    views: [EYE(30, "whole az30")],
    closes: [
      {
        name: "foot",
        box: [
          [-3.5, 0, -3.5],
          [3.5, 8, 3.5],
        ],
        az: 30,
        el: 4,
      },
    ],
    before: "backdrop_trunk-r6-own.png",
    budget: "200",
  });
}

// ---------------------------------------------------------------- scene sheet (look only, not in the kit)
if (which === "scene") {
  // a flat ground disc and a 1.8 m marker post (look-only pieces for the sheet), then the kit files
  // placed as the game places them: the crown's origin where its limbs' top meets the trunk's top
  const r = L.craft("scene", [
    {
      name: "ground",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "disc",
            path: [
              [0, -0.6, 0],
              [0, -0.3, 0],
            ],
            radius: [24, 24],
            end: "cut",
            start: "cut",
          },
        ],
        ground: { y: 0, depth: 0.6 },
        facets: { size: 3 },
        material: "forest_floor",
      },
    },
    {
      name: "marker",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "post",
            path: [
              [0, -0.05, 0],
              [0, 1.8, 0],
            ],
            radius: [0.05, 0.05],
            end: "cut",
          },
        ],
        facets: { size: 0.03 },
        material: "marker",
      },
    },
  ]);
  const g = L.surface("scene_ground", {
    mesh: L.pick(r.mesh, (n) => n.startsWith("ground:")),
    materials: {
      forest_floor: { colour: "#4a3a2a", roughness: 0.95, metallic: 0 },
    },
    assign: [{ id: "g", material: "forest_floor", body: ["ground"] }],
    layers: [],
    size: 256,
    rays: 0,
  });
  const mk = L.surface("scene_marker", {
    mesh: L.pick(r.mesh, (n) => n.startsWith("marker:")),
    materials: { marker: { colour: "#e8e2d0", roughness: 0.6, metallic: 0 } },
    assign: [{ id: "m", material: "marker", body: ["marker"] }],
    layers: [
      {
        id: "bands",
        kind: "fill",
        colour: "#c0392b",
        mask: {
          any: [0.3, 0.9, 1.5].map((y) => ({
            height: { axis: "y", from: y, to: y + 0.3 },
          })),
        },
      },
    ],
    size: 128,
    rays: 0,
  });
  const gf = L.previewApart(
    "scene-ground.glb",
    [{ s: g, material: "forest_floor", set: "g" }],
    0,
  );
  const mf = L.previewApart(
    "scene-marker.glb",
    [{ s: mk, material: "marker", set: "m" }],
    0,
  );
  const K = (n: string) => `${L.KIT}\\${n}.glb`;
  const out = L.mergeGlb(
    [
      { file: gf, at: [0, 0, 0] },
      { file: K("giant_trunk"), at: [0, 0, 0] },
      { file: K("giant_crown"), at: [0, 72 - 37.3, 0] },
      { file: K("giant_fern"), at: [6.5, 0, 3] },
      { file: K("giant_fern"), at: [-5, 0, 5.5], turn: 1.3 },
      { file: K("fallen_log"), at: [2.5, 0, 9.5], turn: 0.4 },
      { file: `${L.WORK}\\rock-apart.glb`, at: [-6, 0, 11], turn: -0.3 },
      { file: K("stump"), at: [8.5, 0, -2] },
      { file: mf, at: [2, 0, 5.5] },
    ],
    `${L.WORK}\\scene.glb`,
  );
  await L.sheet(
    "scene",
    round,
    out,
    [{ az: 20, el: 6, name: "the whole giant, its crown high above" }],
    [
      {
        name: "eye height from the south (1.8 m marker)",
        box: [
          [-11, 0, -13],
          [9, 4, 4],
        ],
        az: 0,
        el: 3,
      },
      {
        name: "eye height from the north-east",
        box: [
          [-11, 0, -13],
          [9, 4, 4],
        ],
        az: 140,
        el: 3,
      },
      {
        name: "crown from below",
        box: [
          [-14, 30, -14],
          [14, 75, 14],
        ],
        az: 30,
        el: -30,
      },
    ],
    { cols: 2 },
  );
}

await L.closeStudio();
L.saveLog(`${which}-${round}`);
console.log(`done ${which} ${round} in ${secs()} s`);
