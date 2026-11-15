// P4.10 generated proof (not product code): a small craft of our own wearing all six look presets
// (gloss paint hull, glass canopy over a red seat, bare metal engine, rubber wheel, emissive lamp,
// satin fin). The truth differs in three places: engine and wheel materials swapped, and the
// hull's chine rail sharp where the model's is soft. Its renders are the pictures; `closeups`
// cuts model and truth into the same tiles twice: the old flat look and the new material look.
//   node docs/plans/3d-replan/handover/P4.10/generated-proof.ts <out dir>
// Metres; Y up, nose +Z, the craft's left +X.
import fs from "node:fs";
import path from "node:path";
import { buildRails } from "../../../../../src/core3d/soft/rails.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import {
  Studio,
  originToAt,
  type SheetOptions,
} from "../../../../../src/core3d/look/sheet.ts";
import {
  fromRegionMesh,
  meshFacts,
} from "../../../../../src/core3d/look/mesh.ts";
import {
  ball,
  bevelBox,
  type Part,
} from "../../../../../src/core3d/look/swatch.ts";
import {
  closeups,
  closeupModelOf,
} from "../../../../../src/core3d/compare/closeups.ts";
import {
  hullSpec,
  SECTION,
  hullRail,
} from "../../../../../test/3d/soft/railshull.ts";

const out = process.argv[2];
if (!out) throw new Error("usage: generated-proof.ts <out dir>");
fs.mkdirSync(out, { recursive: true });

const materials = {
  paint: { from: "gloss_paint", colour: "#c9ced6" },
  glass: { from: "glass", glass: { transmission: 0.9, tint: "#d6ecf6" } },
  metal: { from: "bare_metal" },
  tyre: { from: "rubber" },
  lamp: { from: "emissive" },
  fin: { from: "satin", colour: "#9a2a26" },
  seat: { colour: "#b8432c", roughness: 0.7, metallic: 0 },
};

function craft(truth: boolean): { mesh: RegionMesh; soft: Uint32Array } {
  const b = buildRails(
    "hull",
    hullSpec({
      rails: SECTION.map(([n, x, y]) => ({
        ...hullRail(n, x, y),
        fold:
          n === "edge" || (truth && n === "chine")
            ? ("sharp" as const)
            : ("soft" as const),
      })),
    }),
  );
  const h = b.mesh;
  const parts: Part[] = [
    bevelBox(
      `engine:block~${truth ? "tyre" : "metal"}`,
      [0, 0.62, -2.6],
      [0.8, 0.5, 1.4],
      0.08,
    ),
    ball(
      `wheel:ball~${truth ? "metal" : "tyre"}`,
      [0.75, -0.55, 1.6],
      0.28,
      40,
    ),
    bevelBox("canopy:pane~glass", [0, 0.72, 1.0], [0.7, 0.36, 1.3], 0.12),
    bevelBox("seat:block~seat", [0, 0.62, 0.9], [0.34, 0.26, 0.4], 0.03),
    ball("lamp:ball~lamp", [0, 0.05, 3.95], 0.16, 32),
    bevelBox("fin:blade~fin", [0, 1.0, -3.3], [0.08, 0.9, 0.8], 0.02),
  ];
  const pos = Array.from(h.positions);
  const tri = Array.from(h.triangles);
  const reg = Array.from(h.region);
  const names = h.regions.map((r) => `${r.name}~paint`);
  for (const p of parts) {
    const base = pos.length / 3;
    pos.push(...p.positions);
    for (const i of p.indices) tri.push(i + base);
    for (let t = 0; t < p.indices.length / 3; t++) reg.push(names.length);
    names.push(p.name);
  }
  const mesh = makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
    hardEdges: h.hardEdges,
  });
  return { mesh, soft: b.rails.soft };
}

const model = craft(false);
const truth = craft(true);
const studio = new Studio();
const look: SheetOptions["look"] = "flat_studio";
const light: SheetOptions["light"] = { key: "upper_front_left", ratio: 4 };
const MPP = 0.006;
const views = [
  { name: "left", az: 90, el: 0 },
  // level views: a view from above frames the mat's shadow too, so its centre is not the box's
  { name: "front", az: 0, el: 0 },
  // from below on the left: the chine's fold faces the camera (views from below show no mat)
  { name: "60:-25", az: 60, el: -25 },
];
const pictures = [];
for (const v of views) {
  const tm = { ...fromRegionMesh(truth.mesh, "clay"), softEdges: truth.soft };
  const s = await studio.sheet(tm, {
    views: [v.name],
    tile: 1400,
    scale: MPP,
    edges: false,
    light,
    look,
    materials,
  });
  const t = s.tiles[0]!;
  const img = await studio.decode(s.png);
  const crop = new Uint8Array(t.w * t.h * 4);
  for (let y = 0; y < t.h; y++)
    crop.set(
      img.rgba.subarray(
        ((t.y + y) * img.width + t.x) * 4,
        ((t.y + y) * img.width + t.x + t.w) * 4,
      ),
      y * t.w * 4,
    );
  const file = path.join(out, `truth-${v.name.replace(":", "_")}.png`);
  fs.writeFileSync(file, await studio.encode(t.w, t.h, crop));
  // the world origin in the picture: the box centre sits at the tile centre
  const f = meshFacts(tm);
  const c = f.min.map((x, a) => x + f.size[a]! / 2) as [number, number, number];
  const off = originToAt([0, 0], c, v.az, v.el, MPP, false);
  pictures.push({
    name: v.name.includes(":") ? "below_left" : v.name,
    file,
    camera: {
      view: v.name,
      mpp: MPP,
      origin: [t.w / 2 - off[0], t.h / 2 - off[1]] as [number, number],
    },
    grid: [2, 1] as [number, number],
  });
}
// the close-ups' own model: clay, and colour from the materials' base colours (the old look)
const base = closeupModelOf(model.mesh, materials);
for (const [kind, colourOptions] of [
  ["old", { look }],
  ["new", { look, materials }],
] as const) {
  const colour =
    kind === "old" ? base.colour! : { ...base.colour!, softEdges: model.soft };
  const r = await closeups(
    { clay: base.clay, colour },
    {
      asset: `the generated proof craft (${kind} look)`,
      out: path.join(out, kind),
      pictures,
      parts: ["engine", "wheel", "canopy", "hull"],
      light,
      colourOptions,
      panelHeight: 420,
      studio,
    },
  );
  console.log(r.lines.slice(0, 2).join("\n"));
}
await studio.close();
process.exit(0);
