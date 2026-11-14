// P4.5 proof 6, generated: the P4.4 proof solid with edge lines, one outlined and one raised
// lettering, scuffs at strength 0.3, a camouflage on one body and a ribbed rubber on one, in the
// flat studio on every tile (8 views, close-ups).
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/P4.5/generated-proof.ts <out dir> <cold|warm>
//
// What follows is the P4.4 proof's text, still true:
//
// Run it twice in a fresh home: the first process unwraps and bakes and stores both on disk
// (cold), the second reads them back (warm). Each run prints the surface's times and appends them
// to <out dir>/times.txt; then a colour edit is evaluated in the same process. Also printed: one
// listing of the bodies (with the finish strips given to a neighbour body) and the decal reply.
// Lettering: our letter forms in three weights, two widths, lower case, slanted and rounded, a text
// fitted to a box, each weight at its least readable height and one under it (the reply warns), a
// stamp drawn as a decal. Sheets: the textured 8 views in the flat studio look and without it, the
// UV sheet, and close-ups of the lettering in the flat studio look.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { decalClose } from "../../../../../src/core3d/surface/decal.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import {
  bodyOf,
  bodyOwners,
} from "../../../../../src/core3d/surface/select.ts";
import { uvSheet } from "../../../../../src/core3d/surface/sheet.ts";
import {
  addLayers,
  assignPalette,
  evaluateSurface,
  patchLayers,
  setUnwrap,
  surfaceList,
  SurfaceCache,
} from "../../../../../src/core3d/surface/statements.ts";
import { hardDoc } from "../../../../../test/3d/surface/solids.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.4";
const mode = process.argv[3] ?? "run";
mkdirSync(out, { recursive: true });
const t0 = performance.now();

// ---------------------------------------------------------------- the twelve bodies (P4.2)
const box = (
  id: string,
  w: number,
  d: number,
  x: number,
  z: number,
  y0: number,
  h: number,
) =>
  [
    id,
    "stack",
    "form",
    {
      blocks: [
        {
          name: "b",
          outline: { rect: [w, d], centre: [x, -z] },
          plane: "top",
          at: y0 + h / 2,
          depth: h,
        },
      ],
    },
    [],
  ] as [string, string, string, unknown, string[]];
const rod = (
  id: string,
  r: number,
  x: number,
  y: number,
  z0: number,
  z1: number,
) =>
  [
    id,
    "body",
    "form",
    {
      along: "z",
      stations: [
        {
          at: z0,
          name: "a",
          section: { circle: { center: [x, y], radius: r } },
        },
        {
          at: z1,
          name: "b",
          section: { circle: { center: [x, y], radius: r } },
        },
      ],
    },
    [],
  ] as [string, string, string, unknown, string[]];
const steps = [
  box("deck", 0.16, 0.09, 0, 0, 0, 0.01),
  // the opening for the hazard stripes: a hatch in the deck's top, front left
  [
    "hatch",
    "pocket",
    "features",
    {
      face: "deck:b.end",
      outline: { rect: [0.018, 0.012] },
      depth: 0.004,
      symmetry: "none",
      at: [{ rel: "offset_from", point: [-0.056, 0.01, 0.03], by: [0, 0] }],
    },
    ["deck"],
  ],
  // twelve small holes along the deck's back side, to be numbered
  [
    "holes",
    "pattern",
    "features",
    {
      on: "deck:b.top",
      feature: { kind: "pocket", outline: { circle: 0.0013 }, depth: 0.0015 },
      layout: {
        type: "row",
        from: [-0.066, -0.0015],
        to: [0.066, -0.0015],
        count: 12,
      },
    },
    ["hatch"],
  ],
  box("tower", 0.03, 0.03, -0.05, -0.02, 0.01, 0.04),
  box("crate", 0.035, 0.025, 0.045, 0.025, 0.01, 0.018),
  box("lid", 0.035, 0.025, 0.045, 0.025, 0.028, 0.004),
  box("step", 0.03, 0.02, 0.005, 0.03, 0.01, 0.008),
  box("fin", 0.004, 0.04, 0.07, -0.02, 0.01, 0.025),
  box("cap", 0.03, 0.03, -0.05, -0.02, 0.05, 0.005),
  box("foot", 0.02, 0.02, -0.06, 0.055, -0.012, 0.012),
  rod("pipe", 0.006, 0.0, 0.017, -0.04, 0.04),
  rod("axle", 0.004, 0.03, 0.0145, -0.042, -0.01),
  rod("post", 0.008, -0.025, 0.018, 0.01, 0.04),
  rod("knob", 0.005, 0.045, 0.037, 0.02, 0.03),
  [
    "chf",
    "finish",
    "finish",
    { clamp: true, rules: [{ chamfer: 0.0015, edges: "outer" }] },
    ["tower"],
  ],
] as [string, string, string, unknown, string[]][];
const COLOURS: Record<string, string> = {
  deck: "#5c6268",
  hatch: "#5c6268",
  holes: "#5c6268",
  tower: "#b04030",
  crate: "#346e46",
  lid: "#d2b43c",
  step: "#3c488c",
  fin: "#1e2024",
  cap: "#dcdcd6",
  foot: "#785032",
  pipe: "#b4b6ba",
  axle: "#be783c",
  post: "#468ca0",
  knob: "#8c3c8c",
};

const cad = await loadCad();
let doc: AssetDoc = hardDoc("twelve-letters", steps as never);
const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
const r = await rb.rebuild(doc);
if (!r.ok) throw new Error(r.error?.message);
const parts: RegionMesh[] = [
  "holes",
  "chf",
  "crate",
  "lid",
  "step",
  "fin",
  "cap",
  "foot",
  "pipe",
  "axle",
  "post",
  "knob",
].map((id) => partMesh(cad, r.results.get(id) as Part, 0.0002));
rb.dispose();
const mesh = merge(parts);
const tSolid = performance.now() - t0;
const owners = bodyOwners(doc.ops);
const bodies = [
  ...new Set(mesh.regions.map((g) => bodyOf(g.name, owners))),
].sort();
console.log(
  `solid: ${bodies.length} bodies, ${mesh.triangles.length / 3} triangles (${(tSolid / 1000).toFixed(1)} s)`,
);

// ---------------------------------------------------------------- the statements
let statements = 0;
doc = setUnwrap(doc, { density: 3000 }, { occlusion: { rays: 16 } }).doc;
statements++;
doc = assignPalette(
  doc,
  bodies.map((b) => ({
    name: b,
    colour: COLOURS[b] ?? "#808080",
    roughness: b === "pipe" || b === "axle" ? 0.35 : 0.7,
    metallic: b === "pipe" || b === "axle" ? 1 : 0,
  })),
).doc;
statements++;
const WHITE = "#f2f2ec";
// the tower's front (+z) is "tower:b.bottom": 30 mm wide, x -0.065 to -0.035, y 0.01 to 0.05, z -0.005
const T = (y: number): V3 => [-0.05, y, -0.005];
const DECALS = [
  // a heavy wide mark fitted to a box 24 x 8 mm, mixed case
  {
    id: "mark",
    kind: "decal",
    colour: WHITE,
    decal: {
      face: "tower:b.bottom",
      text: "Mk 4",
      letters: { weight: "heavy", width: "wide" },
      fit: { size_mm: [24, 8] },
      at: { point: T(0.04) },
      // outlined and raised, as a display face
      outline: { width_mm: 0.6 },
      effect: "raised",
      depth_mm: 0.3,
    },
  },
  // lower case, slanted and rounded: the nearest to a script hand
  {
    id: "script",
    kind: "decal",
    colour: "#f0c020",
    decal: {
      face: "tower:b.bottom",
      text: "coolant",
      letters: { weight: "regular", style: "slanted_rounded" },
      height_mm: 4,
      at: { point: T(0.0285) },
    },
  },
  // condensed, two lines
  {
    id: "serial",
    kind: "decal",
    colour: WHITE,
    decal: {
      face: "tower:b.bottom",
      text: ["Type 4b", "SER 0042"],
      letters: { weight: "regular", width: "condensed" },
      height_mm: 3,
      at: { point: T(0.017) },
      effect: "raised",
    },
  },
  // each weight at its least readable height (13, 9, 8 texels at 3000 texels/m), on the crate's front
  ...(
    [
      ["light", 4.4, 0.0245],
      ["regular", 3.0, 0.019],
      ["heavy", 2.7, 0.0135],
    ] as [string, number, number][]
  ).map(([w, h, y]) => ({
    id: `w-${w}`,
    kind: "decal",
    colour: WHITE,
    decal: {
      face: "crate:b.bottom",
      text: `${w} ${h} mm`,
      letters: { weight: w },
      height_mm: h,
      at: { point: [0.045, y, 0.0375] },
    },
  })),
  // light under its least height: the reply warns with the size that reads
  {
    id: "under",
    kind: "decal",
    colour: WHITE,
    decal: {
      face: "step:b.bottom",
      text: "light 3 mm",
      letters: { weight: "light" },
      height_mm: 3,
      at: { point: [0.005, 0.014, 0.04] },
    },
  },
  // P4.3's numbers on the holes' copies and stripes round the hatch, in heavy condensed digits
  {
    id: "num",
    kind: "decal",
    colour: "#f0d040",
    decal: {
      face: "deck:b.top",
      each: "holes",
      text: "{n:02}",
      letters: { weight: "heavy", width: "condensed" },
      height_mm: 2.8,
      at: { offset_mm: [0, 4] },
    },
  },
  {
    id: "haz",
    kind: "decal",
    colour: "#f0c020",
    decal: {
      face: "deck:b.end",
      stripes: {
        around: { name: "hatch:*" },
        width_mm: 4,
        stripe_mm: 2.5,
        angle: 45,
        colour2: "#151515",
      },
    },
  },
  // a label over the deck's front edge and a label round the post, in our letters
  {
    id: "wrap",
    kind: "decal",
    colour: "#101010",
    decal: {
      face: "deck:b.end",
      text: "Lift here",
      letters: { weight: "heavy" },
      height_mm: 4,
      box: { colour: "#e8e0c8", padding_mm: 1.2 },
      at: { edge: "deck:b.bottom", along_mm: 132, from_mm: -4 },
    },
  },
  {
    id: "round",
    kind: "decal",
    colour: "#f8f8f8",
    decal: {
      face: "post:round",
      text: "COOLANT",
      letters: { weight: "heavy", width: "condensed" },
      height_mm: 4,
      at: { point: [-0.025, 0.026, 0.025] },
    },
  },
  // a stamp of a shape that paints a colour: drawn as a decal on its face
  {
    id: "stamp",
    kind: "stamp",
    face: "cap:b.end",
    shape: "triangle",
    size: 0.014,
    colour: "#f0c020",
  },
];
// P4.5: patterns under the lettering, then wear and the edge lines over everything
const EFFECTS = [
  {
    id: "camo",
    kind: "pattern",
    on: { body: "crate" },
    colour: "#4a5a34",
    pattern: {
      type: "camo",
      scale_mm: 14,
      colours: ["#2c3022", "#8a7c52"],
      seed: 3,
    },
  },
  {
    id: "rubber",
    kind: "pattern",
    on: { body: "post" },
    colour: "#2e3032",
    roughness: 0.9,
    pattern: {
      type: "ribs",
      scale_mm: 1.6,
      depth_mm: 0.3,
      along: { direction: [0, 0, 1] },
    },
  },
  { id: "scuffs", kind: "wear", wear: { strength: 0.3, scuffs: true } },
  { id: "lines", kind: "edges" },
];
doc = addLayers(doc, [
  ...EFFECTS.slice(0, 2),
  ...DECALS,
  ...EFFECTS.slice(2),
] as never).doc;
statements += DECALS.length + EFFECTS.length;

// ---------------------------------------------------------------- the surface, cold or warm
const cache = new SurfaceCache({ disk: true });
const t1 = performance.now();
const res = evaluateSurface(doc, mesh, {}, cache);
const tFirst = performance.now() - t1;
console.log(res.reply);
// a colour edit in the same process: nothing unwrapped or baked again
doc = patchLayers(doc, [{ id: "script", set: { colour: "#40c0f0" } }]).doc;
const t2 = performance.now();
const res2 = evaluateSurface(doc, mesh, {}, cache);
const tEdit = performance.now() - t2;
const disk = res.reply
  .split("\n")
  .filter((l) => /stored|from disk|read from|cache/i.test(l))
  .join(" | ");
const times = `${mode}: solid ${(tSolid / 1000).toFixed(1)} s; surface ${(tFirst / 1000).toFixed(1)} s (${disk || "no disk line"}); a colour edit after it ${(tEdit / 1000).toFixed(2)} s; ${statements} statements`;
console.log(times);
// the cold run starts the file, the warm run adds to it
(mode === "cold" ? writeFileSync : appendFileSync)(
  join(out, "times.txt"),
  times + "\n",
);
const list = surfaceList(doc, mesh, { by: "body" }, cache);
console.log(list.text);
writeFileSync(join(out, `listing-${mode}.txt`), list.text);
writeFileSync(join(out, `reply-${mode}.txt`), res.reply);
if (mode === "warm") {
  // the sheets once (the second run), from the edited surface
  const studio = new Studio();
  const tm = texturedMesh(mesh, res2.layout, res2.maps, { occlusion: 0.6 });
  const written: string[] = [];
  const save = (f: string, png: Uint8Array) => {
    writeFileSync(join(out, f), png);
    written.push(f);
  };
  const LOOK = {
    preset: "flat_studio" as const,
    check: ["#5c6268", "#b04030", "#2e3032"],
  };
  const eight = await studio.sheet(tm, {
    mode: "textured",
    tile: 700,
    edges: false,
    look: LOOK,
  });
  save("fx-flat-8.png", eight.png);
  writeFileSync(join(out, "values.txt"), `${eight.light}\n${eight.values}\n`);
  console.log(eight.values);
  save(
    "fx-uv.png",
    uvSheet(res2.layout, {
      image: res2.maps.baseColor,
      bodyOf: (n) => bodyOf(n, owners),
    }),
  );
  const ds = res2.maps.decals;
  const union = (id: string, g: typeof ds) => ({
    ...g[0],
    id,
    box: [
      [0, 1, 2].map((k) => Math.min(...g.map((d) => d.box[0][k]))),
      [0, 1, 2].map((k) => Math.max(...g.map((d) => d.box[1][k]))),
    ] as [V3, V3],
  });
  const pick = (f: (id: string) => boolean) => ds.filter((d) => f(d.id));
  const shots: [string, (typeof ds)[number]][] = [
    [
      "tower",
      union(
        "tower",
        pick((i) => ["mark", "script", "serial"].includes(i)),
      ),
    ],
    [
      "weights",
      union(
        "weights",
        pick((i) => i.startsWith("w-")),
      ),
    ],
    ["under", pick((i) => i === "under")[0]],
    ["num", union("num", pick((i) => i === "num").slice(0, 4))],
    ["wrap", pick((i) => i === "wrap")[0]],
    ["round", pick((i) => i === "round")[0]],
  ];
  for (const [name, d] of shots) {
    if (!d) continue;
    const c = decalClose(d, 0.003);
    save(
      `fx-close-${name}.png`,
      (
        await studio.sheet(tm, {
          mode: "textured",
          tile: 700,
          edges: false,
          look: LOOK,
          close: c.close,
          views: c.views,
        } as never)
      ).png,
    );
  }
  // the camouflage and the ribbed rubber, close
  for (const [name, region] of [
    ["camo", "crate"],
    ["rubber", "post"],
  ]) {
    save(
      `fx-close-${name}.png`,
      (
        await studio.sheet(tm, {
          mode: "textured",
          tile: 700,
          edges: false,
          look: LOOK,
          close: { region, pad: 0.004 },
          views: ["front_left", "top"],
        } as never)
      ).png,
    );
  }
  await studio.close();
  console.log(`wrote ${written.join(", ")}`);
}
console.log(`done in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exit(0);

function merge(ms: RegionMesh[]): RegionMesh {
  const names: { name: string; op: string }[] = [];
  const idx = new Map<string, number>();
  let nv = 0;
  const P: number[] = [],
    T: number[] = [],
    R: number[] = [],
    E: number[] = [];
  for (const m of ms) {
    const map = m.regions.map((g) => {
      if (!idx.has(g.name)) {
        idx.set(g.name, names.length);
        names.push(g as { name: string; op: string });
      }
      return idx.get(g.name)!;
    });
    P.push(...m.positions);
    for (const v of m.triangles) T.push(v + nv);
    for (const g of m.region) R.push(map[g]);
    for (const v of m.hardEdges) E.push(v + nv);
    nv += m.positions.length / 3;
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
    regions: names as RegionMesh["regions"],
    hardEdges: Uint32Array.from(E),
  };
}
