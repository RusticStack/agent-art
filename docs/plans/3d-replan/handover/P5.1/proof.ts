// P5.1 generated proof: a small asset built from hard statements and textured by the surface pass,
// exported with writeGlb, read back with readGlb, and drawn from the exported file beside the
// toolset's own textured model, same views and the same fixed scale.
//
// The asset: a plate (a pocket in its top is detail: the plain build drops it and the bake puts it
// in the normal map), a turned barrel with three V rings and a knurl pattern, a glass pane standing
// on the plate, an emissive dot (a short turned lamp). Two named nodes: "barrel" and "lamp"; the
// rest stays in "kit".
//
//   node docs/plans/3d-replan/handover/P5.1/proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  compareGlbFacts,
  readGlb,
  writeGlb,
} from "../../../../../src/core3d/backends/gltf.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
} from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { decodePNG } from "../../../../../src/base/png.js";
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import { bodyOf } from "../../../../../src/core3d/surface/select.ts";
import * as St from "../../../../../src/core3d/surface/statements.ts";

const sharp = createRequire(import.meta.url)("sharp");
const out = path.resolve(process.argv[2] ?? "proof-out");
fs.mkdirSync(out, { recursive: true });
const log: string[] = [];
const say = (s: string) => {
  console.log(s);
  log.push(s);
};
const T0 = performance.now();
const secs = (t: number) => ((performance.now() - t) / 1000).toFixed(1);
const cad = await loadCad();

type Step = {
  id: string;
  kind: string;
  stage: string;
  inputs?: string[];
  params: object;
};
const steps: Step[] = [
  {
    id: "plate",
    kind: "stack",
    stage: "form",
    params: {
      blocks: [
        {
          name: "base",
          outline: { rect: [0.12, 0.008], centre: [0, 0.004] },
          plane: "left",
          depth: 0.08,
        },
      ],
    },
  },
  {
    id: "pk",
    kind: "pocket",
    stage: "features",
    inputs: ["plate"],
    params: {
      face: "plate:base.top",
      outline: { rect: [0.03, 0.016] },
      depth: 0.0015,
      symmetry: "none",
      at: [{ rel: "centred_on", face: "plate:base.top" }],
    },
  },
  {
    id: "barrel",
    kind: "body",
    stage: "form",
    params: {
      along: "z",
      stations: [
        {
          at: -0.05,
          name: "a",
          section: { circle: { center: [-0.02, 0.018], radius: 0.01 } },
        },
        {
          at: 0.03,
          name: "b",
          section: { circle: { center: [-0.02, 0.018], radius: 0.01 } },
        },
      ],
    },
  },
  {
    id: "rings",
    kind: "groove_rings",
    stage: "features",
    inputs: ["barrel"],
    params: { on: "barrel:round", count: 3, depth: 0.0015, profile: "v" },
  },
  {
    id: "pane",
    kind: "stack",
    stage: "form",
    params: {
      blocks: [
        {
          name: "glass",
          outline: { rect: [0.03, 0.026], centre: [0.02, 0.021] },
          plane: "front",
          at: -0.035,
          depth: 0.002,
        },
      ],
    },
  },
  {
    id: "lamp",
    kind: "body",
    stage: "form",
    params: {
      along: "y",
      stations: [
        {
          at: 0.008,
          name: "a",
          section: { circle: { center: [0.022, 0.03], radius: 0.005 } },
        },
        {
          at: 0.012,
          name: "b",
          section: { circle: { center: [0.022, 0.03], radius: 0.005 } },
        },
      ],
    },
  },
];
const LASTS = {
  high: ["pk", "rings", "pane", "lamp"],
  plain: ["plate", "rings", "pane", "lamp"],
};
const docOf = (s: Step[]): AssetDoc =>
  addOps(
    createDoc({ name: "kit", solids: [{ name: "w", kind: "exact" }] }).doc,
    s.map((x) => ({
      id: x.id,
      kind: x.kind,
      solid: "w",
      stage: x.stage as never,
      params: x.params as JsonObject,
      inputs: x.inputs ?? [],
      names: [],
    })),
  ).doc;

/** Region meshes joined into one (region names stay unique: each carries its statement id). */
function join(list: RegionMesh[]): RegionMesh {
  const pos: number[] = [],
    tri: number[] = [],
    reg: number[] = [],
    names: string[] = [],
    hard: number[] = [];
  for (const m of list) {
    const v0 = pos.length / 3,
      r0 = names.length;
    for (const p of m.positions) pos.push(p);
    for (const t of m.triangles) tri.push(t + v0);
    for (const r of m.region) reg.push(r + r0);
    for (const r of m.regions) names.push(r.name);
    for (const h of m.hardEdges) hard.push(h + v0);
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
    hardEdges: hard,
  });
}

async function build(doc: AssetDoc, lasts: string[], label: string) {
  const t = performance.now();
  const b = new HardBuilder(cad);
  const r = await b.build(doc);
  if (!r.ok || r.refusals.some((q) => q.class !== "caution"))
    throw new Error(buildReply(r).join("\n"));
  const m = join(
    lasts.map((id) => partMesh(cad, r.results.get(id) as Part, 0.0001)),
  );
  b.dispose();
  say(
    `${label}: ${m.triangles.length / 3} triangles, ${m.regions.length} regions, built in ${secs(t)} s`,
  );
  return m;
}

const detailed = docOf(steps);
const plain = plainDoc(detailed, ["pk"]);
say(plain.text);
const high = await build(detailed, LASTS.high, "detailed build");
const low = await build(plain.doc, LASTS.plain, "plain build");

// ---- the surface pass, as a document
let doc = detailed;
doc = St.setUnwrap(
  doc,
  { size: 1024, maxSize: 1024 },
  { occlusion: { rays: 12 } },
).doc;
doc = St.setDetail(doc, {
  features: ["pk"],
  cage_mm: 4,
  occlusion: { rays: 12 },
}).doc;
doc = St.assign(
  doc,
  [
    { id: "paint", material: "painted" },
    { id: "barrel", material: "steel", body: ["barrel"] },
    { id: "pane", material: "pane", body: ["pane"] },
    { id: "lamp", material: "lamp", body: ["lamp"] },
  ] as never,
  {
    painted: { colour: "#5d6b4a", roughness: 0.55, metallic: 0.1 },
    steel: { colour: "#9aa0a6", roughness: 0.32, metallic: 1 },
    pane: {
      from: "glass",
      glass: { transmission: 0.9, ior: 1.5, thickness: 0.002, tint: "#9fd8ff" },
    },
    lamp: { from: "emissive_screen", emissive: "#ff8a1e", emissiveStrength: 3 },
  } as never,
).doc;
doc = St.addLayers(doc, [
  { id: "detail", kind: "baked" },
  {
    id: "pocket_floor",
    kind: "fill",
    mask: { baked: { region: "pk" } },
    colour: "#c8a040",
    roughness: 0.4,
    metallic: 1,
  },
  {
    id: "knurl",
    kind: "pattern",
    on: { body: ["barrel"] },
    colour: "#7f858c",
    pattern: {
      type: "knurl",
      scale_mm: 1.5,
      depth_mm: 0.2,
      colour2: "#5b6066",
      along: { direction: [0, 0, 1] },
    },
  },
  {
    id: "lines",
    kind: "edges",
    edges: {
      convex: { width_mm: 0.5, strength: 0.3 },
      concave: { width_mm: 0.6, strength: 0.5 },
    },
  },
] as never).doc;
const tS = performance.now();
const r = St.evaluateSurface(doc, low, { high } as never);
say(
  `surface ${secs(tS)} s: map ${r.maps.size} px at ${(r.layout.density / 1000).toFixed(2)} texels per mm`,
);
say(
  r.reply
    .split("\n")
    .slice(0, 14)
    .map((l: string) => `  ${l.slice(0, 400)}`)
    .join("\n"),
);

const bodies = [...new Set(low.regions.map((g) => bodyOf(g.name, r.owners)))];
say(`bodies: ${bodies.join(", ")}`);
const barrelBodies = bodies.filter((b) => b === "barrel" || b === "rings");

// ---- export, read back
const file = path.join(out, "kit.glb");
const w = writeGlb(
  { mesh: low, layout: r.layout, maps: r.maps, owners: r.owners },
  {
    name: "kit",
    nodes: [
      { name: "barrel", bodies: barrelBodies },
      { name: "lamp", bodies: ["lamp"] },
    ],
    file,
  },
);
say(`\n${w.reply}`);
const back = readGlb(fs.readFileSync(file));
say(`\n${back.reply}`);
const diff = compareGlbFacts(w.facts, back.facts);
say(
  `round trip: ${diff.length ? diff.join("; ") : "the reader's numbers equal the writer's"}`,
);

// ---- the exported file beside the toolset's own textured model, same views and scale
const studio = new Studio();
const fromFile = await studio.readMesh(file);
// occlusion at full strength: a glTF viewer applies the occlusion texture fully
const own = texturedMesh(low, r.layout, r.maps, { occlusion: 1 });
const VIEWS = ["front_left", "back_right", "left", "top"];
const SCALE = 0.00012; // metres per pixel, both models
const TILE = 900;
const shots = async (m: Parameters<Studio["sheet"]>[0]) => {
  const res: { png: Buffer; w: number; h: number }[] = [];
  for (const v of VIEWS) {
    const s = await studio.sheet(m, {
      mode: "textured",
      views: [v],
      tile: TILE,
      edges: false,
      scale: SCALE,
    } as never);
    const t = s.tiles[0];
    const png = await sharp(Buffer.from(s.png))
      .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
      .png()
      .toBuffer();
    res.push({ png, w: t.w, h: t.h });
  }
  return res;
};
const A = await shots(own);
const B = await shots(fromFile);
// difference per view: mean absolute level over the pixels where either differs from the backdrop
const diffs: Buffer[] = [];
for (let i = 0; i < VIEWS.length; i++) {
  const a = decodePNG(A[i].png),
    b = decodePNG(B[i].png);
  const W = Math.min(a.width, b.width),
    H = Math.min(a.height, b.height);
  const d = Buffer.alloc(W * H * 3);
  let sum = 0,
    n = 0,
    big = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const ia = (y * a.width + x) * 4,
        ib = (y * b.width + x) * 4;
      let m = 0;
      for (let k = 0; k < 3; k++)
        m = Math.max(m, Math.abs(a.data[ia + k] - b.data[ib + k]));
      sum += m;
      n++;
      if (m > 24) big++;
      const g = Math.min(255, m * 4);
      d.set([g, g, g], (y * W + x) * 3);
    }
  say(
    `view ${VIEWS[i]}: mean difference ${(sum / n).toFixed(2)} levels, ${big} of ${n} px differ by more than 24 levels`,
  );
  diffs.push(
    await sharp(d, { raw: { width: W, height: H, channels: 3 } })
      .png()
      .toBuffer(),
  );
}
await studio.close();

const label = (s: string, width: number) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="44"><rect width="${width}" height="44" fill="#101010"/><text x="12" y="30" font-family="Arial" font-size="24" fill="#e8e8e8">${s}</text></svg>`,
  );
const cell = 560;
const rows = [
  ["toolset textured model", A],
  ["exported kit.glb, read back", B],
  ["difference x4", diffs.map((png) => ({ png }))],
] as const;
const comp: object[] = [];
let y = 0;
for (const [name, list] of rows) {
  comp.push({
    input: label(name, cell * VIEWS.length + 6 * 3),
    left: 0,
    top: y,
  });
  y += 44;
  for (let i = 0; i < VIEWS.length; i++) {
    const img = await sharp((list as readonly { png: Buffer }[])[i].png)
      .resize(cell, cell, { fit: "contain", background: "#000000" })
      .png()
      .toBuffer();
    comp.push({ input: img, left: i * (cell + 6), top: y });
  }
  y += cell + 6;
}
const sheet = path.join(out, "glb-vs-toolset.png");
await sharp({
  create: {
    width: cell * VIEWS.length + 6 * 3,
    height: y,
    channels: 3,
    background: "#101010",
  },
})
  .composite(comp)
  .png()
  .toFile(sheet);
say(
  `\n${sheet}: rows toolset | exported | difference; columns ${VIEWS.join(", ")}; ${SCALE * 1000} mm per px`,
);
say(`total ${secs(T0)} s`);
fs.writeFileSync(path.join(out, "proof.txt"), log.join("\n"));
process.exit(0);
