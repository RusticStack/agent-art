// P2.40 proof (not product code): three generated shapes drawn with one `src` (the base's or the
// branch's), one PNG each, then `stack.ts` puts before over after.
//   node docs/plans/3d-replan/handover/P2.40/proof.ts <src dir> <out dir>
// 1. a shell with an opening through its side and a rod inside (colours, from the open side);
// 2. a plate whose top folds in the middle: a word over the seam, and a ring given both faces
//    and a point (textured, from above);
// 3. a 1.5 mm wall tube with 24 round holes, textured with a 2 mm checker laid on its charts.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const src = pathToFileURL(path.resolve(process.argv[2]!)).href;
const out = path.resolve(process.argv[3]!);
fs.mkdirSync(out, { recursive: true });
const im = (p: string) => import(`${src}/${p}`);
const { loadCad } = await im("core3d/backends/cad.ts");
const { HardBuilder } = await im("core3d/hard/build.ts");
const { partMesh } = await im("core3d/place/index.ts");
const { Studio } = await im("core3d/look/sheet.ts");
const { fromRegionMesh } = await im("core3d/look/mesh.ts");
const { bake } = await im("core3d/surface/bake.ts");
const { compose } = await im("core3d/surface/layers.ts");
const { texturedMesh } = await im("core3d/surface/look.ts");
const { unwrap, unwrapLine } = await im("core3d/surface/unwrap.ts");
const { decalLines } = await im("core3d/surface/decal.ts");

const cad = await loadCad();
const studio = new Studio();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const docOf = (steps: { id: string; kind: string; inputs: string[]; params: unknown }[]) => ({
  name: "p",
  solids: [{ name: "w", kind: "exact" }],
  ops: steps.map((s) => ({ ...s, solid: "w", stage: "form", names: [] })),
});
const build = async (steps: Parameters<typeof docOf>[0], id: string) => {
  const { createDoc, addOps } = await im("core3d/doc/index.ts");
  const d = addOps(createDoc({ name: "p", solids: [{ name: "w", kind: "exact" }] }).doc, docOf(steps).ops).doc;
  const r = await new HardBuilder(cad, {}).build(d);
  const p = r.results?.get(id);
  if (!p) throw new Error(`${id} not built: ${r.error?.message ?? ""}`);
  return partMesh(cad, p, 0.0003, 0.5);
};
const lines: string[] = [];

// 1. shell, opening, rod
{
  const m = await build(
    [
      { id: "shell", kind: "profile", inputs: [], params: { outline: rect(0, -0.02, 0.12, 0.02), plane: "left", width: 0.036, border: { width: 0.004, drop: 0.002, profile: "chamfer" } } },
      { id: "win", kind: "opening", inputs: ["shell"], params: { face: "shell:side_left", outline: { loop: rect(-0.03, -0.008, 0.03, 0.008) }, at: [{ rel: "offset_from", point: [0.018, 0, -0.06], by: [0, 0] }], depth: "through" } },
      { id: "rod", kind: "turned", inputs: [], params: { axis: [[0, 0, 0], [0, 0, -0.12]], stations: [{ at: 0, r: 0.006 }, { at: 0.12, r: 0.006 }] } },
      { id: "all", kind: "union", inputs: ["win", "rod"], params: { union: "all" } },
    ],
    "all",
  );
  const rod = m.region.filter((r: number) => m.regions[r].name.startsWith("rod:")).length;
  lines.push(`shell: ${m.region.length} triangles, ${rod} of the rod`);
  const s = await studio.sheet(fromRegionMesh(m, "region"), { mode: "colors", views: ["right", "front"], tile: 700 });
  fs.writeFileSync(path.join(out, "shell-opening.png"), s.png);
}

// 2. decals over a seam
{
  const m = await build(
    [
      { id: "b", kind: "profile", inputs: [], params: { outline: { start: [0, 0], segments: [{ to: [0.12, 0] }, { to: [0.12, 0.03] }, { to: [0.06, 0.0363], name: "top_b" }, { to: [0, 0.03], name: "top_a" }], close: true }, plane: "left", width: 0.02 } },
    ],
    "b",
  );
  const l = unwrap(m, { density: 4000 });
  const maps = bake(m, l, { occlusion: false });
  const f = compose(
    m,
    l,
    maps,
    [
      { id: "word", kind: "decal", colour: "#e6281e", decal: { face: "b:top_a", text: "SE", height_mm: 6, at: { point: [0, 0.0363, -0.06] } } },
      { id: "ring", kind: "decal", colour: "#1e50e6", decal: { faces: ["b:top_a", "b:top_b"], symbol: "ring", size_mm: [8, 8], at: { point: [0.01, 0.034, -0.09] } } },
    ],
    {},
    { colour: "#9a9a9a" },
  );
  lines.push(`decals: ${f.decals.length} placed, ${f.lost.length} lost`, ...decalLines(f.decals));
  const s = await studio.sheet(texturedMesh(m, l, f), { mode: "textured", views: ["top"], tile: 700 });
  fs.writeFileSync(path.join(out, "decal-seam.png"), s.png);
}

// 3. perforated tube, a 2 mm checker on its charts
{
  const steps: Parameters<typeof docOf>[0] = [
    { id: "tube", kind: "turned", inputs: [], params: { axis: [[0, 0, 0], [0, 0, 0.066]], stations: [{ at: 0, d: 0.024 }, { at: 0.066, d: 0.024 }], segments: [{ bore: { d: 0.021 } }] } },
  ];
  let prev = "tube";
  for (let k = 0; k < 4; k++) {
    steps.push({ id: `h${k}`, kind: "windows", inputs: [prev], params: { on: "tube:seg0.round", count: 6, width: 0.005, length: 0.005, ends: "round", station: 0.012 + k * 0.014, angle: k % 2 ? 30 : 0 } });
    prev = `h${k}`;
  }
  steps.push({ id: "fin", kind: "finish", inputs: [prev], params: { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer" }] } });
  const { createDoc, addOps } = await im("core3d/doc/index.ts");
  const ops = docOf(steps).ops.map((o) => (o.kind === "windows" ? { ...o, stage: "features" } : o.kind === "finish" ? { ...o, stage: "finish" } : o));
  const d = addOps(createDoc({ name: "p", solids: [{ name: "w", kind: "exact" }] }).doc, ops).doc;
  const r = await new HardBuilder(cad, {}).build(d);
  const m = partMesh(cad, r.results.get("fin"), 0.0003, 0.5);
  const l = unwrap(m, { size: 1024 });
  lines.push(`tube: ${unwrapLine(l)}`);
  const maps = bake(m, l, { occlusion: false });
  const f = compose(m, l, maps, [], {}, { colour: "#b0b0b0" });
  const S = f.size;
  const cell = (2 / 1000) * l.density;
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      const on = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      f.baseColor[i] = on ? 230 : 40;
      f.baseColor[i + 1] = on ? 200 : 60;
      f.baseColor[i + 2] = on ? 60 : 160;
    }
  const s = await studio.sheet(texturedMesh(m, l, f), { mode: "textured", views: ["front", "right", "back"], tile: 700 });
  fs.writeFileSync(path.join(out, "perforated-tube.png"), s.png);
}
fs.writeFileSync(path.join(out, "lines.txt"), lines.join("\n") + "\n");
console.log(lines.join("\n"));
await studio.close();
