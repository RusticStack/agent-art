// P2.28 generated proof: one assembly carrying every hardware kit item (fasteners of four heads
// on three seats, a bracket with a border, lobe fasteners, a knuckle and its pin, a pin with
// clips, a clip over a bar, a ribbed button, a toothed ring), rendered as the truth picture; the
// model differs in three planted ways (one bolt of the row missing, a smaller washer, a ring with
// half the teeth). `closeups` writes picture | clay | colour sheets and findings.json.
//   node docs/plans/3d-replan/handover/P2.28/proof.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { closeups } from "../../../../../src/core3d/compare/closeups.ts";
import { renderModel } from "../../../../../src/core3d/compare/picture-sheet.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { kitMaterials } from "../../../../../src/core3d/hard/kit.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { makeMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";

const out = process.argv[2] ?? "proof-out";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

type Step = { id: string; kind: string; inputs?: string[]; params: object };
const L = 0.005; // the plate's left face, x
function steps(o: { washer: number; row: number[][]; teeth: number }): Step[] {
  return [
    {
      id: "plate",
      kind: "profile",
      params: {
        plane: "left",
        outline: {
          start: [-0.07, 0],
          segments: [
            { to: [0.07, 0] },
            { to: [0.07, 0.06] },
            { to: [-0.07, 0.06] },
          ],
          close: true,
        },
        width: 0.01,
      },
    },
    {
      id: "bolts",
      kind: "fastener",
      inputs: ["plate"],
      params: {
        face: "plate:side_left",
        kind: "socket",
        d: 0.005,
        head_h: 0.003,
        washer: { d: o.washer, h: 0.0007 },
        seat: "counterbore",
        at: o.row,
      },
    },
    {
      id: "hexes",
      kind: "fastener",
      inputs: ["bolts"],
      params: {
        face: "plate:side_left",
        kind: "hex",
        d: 0.005,
        head_h: 0.0025,
        seat: "boss",
        at: [
          [L, 0.012, 0.05],
          [L, 0.012, 0.035],
        ],
      },
    },
    {
      id: "slot",
      kind: "fastener",
      inputs: ["hexes"],
      params: {
        face: "plate:side_left",
        kind: "slot",
        d: 0.006,
        head_h: 0.002,
        seat: "flush",
        at: [L, 0.012, 0.015],
      },
    },
    {
      id: "plug",
      kind: "fastener",
      inputs: ["slot"],
      params: {
        face: "plate:side_left",
        kind: "plug",
        d: 0.006,
        head_h: 0.002,
        seat: { window: [0.01, 0.01], depth: 0.002 },
        at: [L, 0.012, -0.005],
      },
    },
    {
      id: "br",
      kind: "bracket",
      inputs: ["plug"],
      params: {
        face: "plate:side_left",
        lobes: [
          {
            at: [L, 0.022, -0.05],
            r: 0.006,
            fastener: { kind: "hex", d: 0.004, head_h: 0.002 },
          },
          {
            at: [L, 0.04, -0.03],
            r: 0.005,
            fastener: { d: 0.004, head_h: 0.002 },
          },
          { at: [L, 0.022, -0.025], r: 0.0045 },
        ],
        thickness: 0.003,
        border: { width: 0.001, drop: 0.001 },
        knuckles: [
          {
            at: [L + 0.003, 0.046, -0.03],
            axis: [0, 0, 1],
            d: 0.006,
            length: 0.008,
            pin: { d: 0.003 },
          },
        ],
      },
    },
    {
      id: "pin",
      kind: "pin",
      inputs: ["br"],
      params: {
        faces: ["plate:side_left", "plate:side_right"],
        at: [L, 0.012, -0.03],
        d: 0.003,
        ends: "clips",
      },
    },
    {
      id: "bar",
      kind: "pin",
      inputs: ["pin"],
      params: {
        from: [L + 0.002, 0.004, -0.065],
        to: [L + 0.002, 0.004, 0.065],
        d: 0.004,
        ends: "plain",
        sides: 12,
      },
    },
    {
      id: "clip",
      kind: "clip",
      inputs: ["bar"],
      params: {
        face: "plate:side_left",
        at: [
          [L, 0.004, -0.012],
          [L, 0.004, 0.025],
        ],
        along: [0, 0, 1],
        r: 0.002,
        gap: 0.0001,
        width: 0.004,
        thickness: 0.0008,
      },
    },
    {
      id: "btn",
      kind: "button",
      inputs: ["clip"],
      params: {
        face: "plate:side_left",
        at: [L, 0.05, 0.05],
        size: [0.012, 0.007],
        depth: 0.0015,
        height: 0.001,
        ribs: 4,
      },
    },
    {
      id: "ring",
      kind: "toothed_ring",
      params: {
        d: 0.03,
        width: 0.008,
        teeth: o.teeth,
        tooth_h: 0.002,
        slant: 25,
        axis: [
          [0, 0.085, -0.04],
          [0, 0.085, 0.04],
        ],
      },
    },
  ];
}
const docOf = (s: Step[]) =>
  addOps(
    createDoc({ name: "kit", solids: [{ name: "w", kind: "exact" }] }).doc,
    s.map((x) => ({
      id: x.id,
      kind: x.kind,
      solid: "w",
      stage: (x.kind === "profile" ? "form" : "features") as never,
      params: x.params as JsonObject,
      inputs: x.inputs ?? [],
      names: [],
    })),
  ).doc;

const MATERIALS = {
  paint: { colour: "#56606a", roughness: 0.6, metallic: 0.2 },
  steel: { colour: "#b9c0c6", roughness: 0.3, metallic: 0.9 },
  rubber: { colour: "#1c1d1f", roughness: 0.9, metallic: 0 },
};
/** The assembly's mesh, each region `<face>~<material>`: kit bodies by their kind, the plate painted. */
async function meshOf(s: Step[], label: string): Promise<RegionMesh> {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(s));
  if (!r.ok || r.refusals.some((q) => q.class !== "caution"))
    throw new Error(buildReply(r).join("\n"));
  const lines = [
    ...refLines(r.results.get("btn") as Part),
    ...refLines(r.results.get("ring") as Part),
  ];
  fs.writeFileSync(
    path.join(out, `${label}-reply.txt`),
    lines.join("\n") + "\n",
  );
  const parts = [r.results.get("btn") as Part, r.results.get("ring") as Part];
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  for (const p of parts) {
    const m = partMesh(cad, p, 0.0001);
    const mats = kitMaterials(
      s.map((x) => ({ id: x.id, kind: x.kind, params: x.params })),
      m.regions.map((q) => q.name),
    );
    const base = pos.length / 3;
    pos.push(...m.positions);
    for (const t of m.triangles) tri.push(t + base);
    const map = m.regions.map((q) => {
      const n = `${q.name}~${mats[q.name] ?? (q.name.startsWith("btn") ? "rubber" : "paint")}`;
      let i = names.indexOf(n);
      if (i < 0) ((i = names.length), names.push(n));
      return i;
    });
    for (const g of m.region) reg.push(map[g]!);
  }
  b.dispose();
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

const ROW = [
  [L, 0.03, -0.0],
  [L, 0.03, 0.02],
  [L, 0.03, 0.04],
];
const truth = await meshOf(
  steps({ washer: 0.0085, row: ROW, teeth: 24 }),
  "truth",
);
const model = await meshOf(
  steps({ washer: 0.0068, row: ROW.slice(0, 2), teeth: 12 }),
  "model",
);
// the truth picture: the left view, 0.2 mm per px, the world origin at px (400, 520)
const camera = {
  view: "left" as const,
  mpp: 0.0002,
  origin: [400, 520] as [number, number],
};
const pic = renderModel(truth, {
  camera,
  width: 800,
  height: 560,
  materials: MATERIALS,
});
const file = path.join(out, "truth-left.png");
await encodePng(pic.raster, file);
const studio = new Studio();
const r = await closeups(model, {
  asset: "hardware kit proof",
  pictures: [{ name: "left", file, camera }],
  out,
  grid: [3, 2],
  materials: MATERIALS,
  studio,
});
await studio.close();
console.log(r.lines?.join("\n") ?? JSON.stringify(r).slice(0, 2000));
process.exit(0);
