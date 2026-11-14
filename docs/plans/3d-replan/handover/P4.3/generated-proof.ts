// P4.3 proof 7, generated: the twelve-body solid of P4.2 carries decals made the way an agent
// makes them, one statement each: a line of text on a flat face, small text at three sizes (two
// of them under the legible size, so the reply warns), numbers 01 to 12 on a pattern's copies,
// hazard stripes round an opening, a label wrapped over an edge and a label round a cylinder.
//
//   node docs/plans/3d-replan/handover/P4.3/generated-proof.ts <out dir>
//
// Writes the textured 8-view sheet, the UV sheet and one close-up per decal (square on and from
// the side); prints the reply and the numbers.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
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
  setUnwrap,
  SurfaceCache,
} from "../../../../../src/core3d/surface/statements.ts";
import { hardDoc } from "../../../../../test/3d/surface/solids.ts";

type V3 = [number, number, number];
const out = process.argv[2] ?? "evidence/P4.3";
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
let doc: AssetDoc = hardDoc("twelve-decals", steps as never);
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
if (process.env.NAMES) {
  for (const g of mesh.regions)
    if (/^(deck|hatch|holes|post|crate|tower|chf)/.test(g.name))
      console.log(g.name);
  process.exit(0);
}
const owners = bodyOwners(doc.ops);
const bodies = [
  ...new Set(mesh.regions.map((g) => bodyOf(g.name, owners))),
].sort();
console.log(
  `solid: ${bodies.length} bodies (${bodies.join(", ")}), ${mesh.triangles.length / 3} triangles`,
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
const DECALS = [
  // 1. a line of text on a flat face: the deck's top, in front of the hatch
  {
    id: "line",
    kind: "decal",
    colour: "#f0f0e8",
    decal: {
      face: "deck:b.end",
      text: "MAIN DECK 7",
      height_mm: 4,
      at: { point: [-0.056, 0.01, 0.012] },
    },
  },
  // 2. small text at three sizes on the crate's front: 3.2, 1.6 and 0.8 mm
  ...[3.2, 1.6, 0.8].map((h, k) => ({
    id: `small${k + 1}`,
    kind: "decal",
    colour: "#f4f4f0",
    decal: {
      face: "crate:b.bottom",
      text: "LEVEL 3",
      height_mm: h,
      at: { point: [0.045, 0.024 - k * 0.0055, 0.0375] },
    },
  })),
  // 3. numbers 01 to 12 on the holes' copies, above each hole
  {
    id: "num",
    kind: "decal",
    colour: "#f0d040",
    decal: {
      face: "deck:b.top",
      each: "holes",
      text: "{n:02}",
      height_mm: 2.8,
      at: { offset_mm: [0, 4] },
    },
  },
  // 4. hazard stripes round the hatch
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
  // 5. a label on the deck's top hanging over its front edge onto the front side
  {
    id: "wrap",
    kind: "decal",
    colour: "#101010",
    decal: {
      face: "deck:b.end",
      text: "LIFT HERE",
      height_mm: 4,
      box: { colour: "#e8e0c8", padding_mm: 1.2 },
      at: { edge: "deck:b.bottom", along_mm: 132, from_mm: -4 },
    },
  },
  // 6. a label round the post (a cylinder), seen from above it runs round the curve
  {
    id: "round",
    kind: "decal",
    colour: "#f8f8f8",
    decal: {
      face: "post:round",
      text: "COOLANT",
      height_mm: 4,
      at: { point: [-0.025, 0.026, 0.025] },
    },
  },
];
doc = addLayers(doc, DECALS as never).doc;
statements += DECALS.length;
const cache = new SurfaceCache();
const t1 = performance.now();
const res = evaluateSurface(doc, mesh, {}, cache);
console.log(res.reply);
console.log(
  `statements: ${statements}; surface evaluated in ${((performance.now() - t1) / 1000).toFixed(1)} s`,
);

// ---------------------------------------------------------------- sheets
const studio = new Studio();
const tm = texturedMesh(mesh, res.layout, res.maps, { occlusion: 0.6 });
const s8 = await studio.sheet(tm, {
  mode: "textured",
  tile: 700,
  edges: false,
});
writeFileSync(join(out, "dec-textured-8.png"), s8.png);
writeFileSync(
  join(out, "dec-uv.png"),
  uvSheet(res.layout, {
    image: res.maps.baseColor,
    bodyOf: (n) => bodyOf(n, owners),
  }),
);
const written = ["dec-textured-8.png", "dec-uv.png"];
// one close-up per statement: the three small sizes together, the numbers 01, 06 and 12
const ds = res.maps.decals;
const nums = ds.filter((d) => d.id === "num");
const small = ds.filter((d) => d.id.startsWith("small"));
const union = (g: typeof ds) => ({
  ...g[0],
  id: "small",
  box: [
    [0, 1, 2].map((k) => Math.min(...g.map((d) => d.box[0][k]))),
    [0, 1, 2].map((k) => Math.max(...g.map((d) => d.box[1][k]))),
  ] as [V3, V3],
});
const shots: [string, (typeof ds)[number]][] = [
  ...ds
    .filter((d) => d.id !== "num" && !d.id.startsWith("small"))
    .map((d) => [d.id, d] as [string, (typeof ds)[number]]),
  ["small", union(small)],
  ["num-01", nums[0]],
  ["num-06", nums[5]],
  ["num-12", nums[11]],
];
for (const [name, d] of shots) {
  const c = decalClose(d, 0.004);
  const s = await studio.sheet(tm, {
    mode: "textured",
    tile: 700,
    edges: false,
    close: c.close,
    views: c.views,
  } as never);
  const f = `dec-close-${name}.png`;
  writeFileSync(join(out, f), s.png);
  written.push(f);
}
await studio.close();
const shared = "C:/dev-overflow/claude-tmp/P4.3/evidence";
mkdirSync(shared, { recursive: true });
for (const f of written) copyFileSync(join(out, f), join(shared, f));
console.log(`wrote ${written.join(", ")}`);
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
