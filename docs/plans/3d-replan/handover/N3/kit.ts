// N3 kit run (not product code): the forest kit's nature props, each from statements through the
// nature tools (branches, foliage, sheet, displace, bark along frame lines, facing masks), exported
// to the game's slot contract. Orchestration only; every shape and texel comes from a tool call.
// Run: node docs/plans/3d-replan/handover/N3/kit.ts <slot> <round>
// with AGENT_ART_HOME set to a temp folder. Output: C:\dev-overflow\claude-tmp\N3\final\.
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
                  facing: {
                    direction: [0, 1, 0],
                    from_deg: 15,
                    to_deg: 45,
                    noise: { degrees: 14, scale_mm: 700, seed: 4 },
                  },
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
            droop: 85,
            twist: 8,
            stations: 5,
            leaflets: {
              count: 11,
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
              count: 8,
              seed: 7,
              tilt: [10, 38],
              length: [0.8, 1.08],
              droop: [-12, 12],
            },
            crown: {
              height: 0.12,
              radius: 0.1,
              sides: 7,
              fiddleheads: 2,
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
      {
        id: "veins",
        kind: "pattern",
        colour: "#5d9a34",
        pattern: {
          type: "ribs",
          frame: "face",
          scale_mm: big ? 18 : 9,
          depth_mm: 0.4,
        },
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
    { k3: big ? "giant_fern-r4.png" : "small_fern-r1.png" },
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

await L.closeStudio();
L.saveLog(`${which}-${round}`);
console.log(`done ${which} ${round} in ${secs()} s`);
