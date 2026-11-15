// P6.2 generated proof (not product code): two generated assets, each judged by `closeups` against
// a "picture" that is a render of a deliberately different truth with three planted differences
// (a part missing, an edge rounded in the truth, a part shifted). Prints, per difference, the
// sheets whose box holds it, so each can be opened.
//   node docs/plans/3d-replan/handover/P6.2/gen.ts <out>
// Asset 1, hard-surface with a texture: the surface tests' block (pocket, boss on its floor).
//   Truth: outer edges filleted 4 mm, the pocket 25 mm toward +z, the boss on its floor.
//   Model: outer edges chamfered 1.5 mm, the pocket centred, no boss; textured (top red, end blue).
// Asset 2, soft craft: a field body (hull, nose) and a mirrored pair of side pods.
//   Truth: hull and nose blended over 20 mm, a tail fin, the pods at z 0.
//   Model: hull and nose blended over 1 mm (a hard fold), no tail fin, the pods 30 mm back.
// Metres; Y up, nose +Z, the model's left +X.
import fs from "node:fs";
import path from "node:path";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { fieldSolid } from "../../../../../src/core3d/kernel/mesh/field.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../../../src/core3d/kernel/mesh/types.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import {
  renderModel,
  type SheetCamera,
} from "../../../../../src/core3d/compare/picture-sheet.ts";
import {
  closeups,
  type CloseupPicture,
  type CloseupsResult,
} from "../../../../../src/core3d/compare/closeups.ts";
import { orthoProjector, viewAngles } from "../../../../../src/core3d/compare/project.ts";
import type { Basis } from "../../../../../src/core3d/ref/campairs.ts";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../../../src/core3d/surface/unwrap.ts";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator, type HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { BLOCK_STEPS, hardDoc } from "../../../../../test/3d/surface/solids.ts";

type V3 = [number, number, number];
type Box = [number, number, number, number];
const out = process.argv[2] ?? "evidence/P6.2/gen";
fs.mkdirSync(out, { recursive: true });
const studio = new Studio();
const report: string[] = [];

/** Colours per triangle by region name: the first rule whose word is in the name. */
function colours(m: RegionMesh, rules: [RegExp, V3][], base: V3): Float32Array {
  const c = new Float32Array((m.triangles.length / 3) * 3);
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const n = m.regions[m.region[t]!]!.name;
    c.set(rules.find(([re]) => re.test(n))?.[1] ?? base, 3 * t);
  }
  return c;
}

async function picture(
  name: string,
  truth: RegionMesh,
  camera: SheetCamera,
  W: number,
  H: number,
  faceColors: Float32Array,
): Promise<string> {
  const r = renderModel(truth, { camera, width: W, height: H, colours: { faceColors } });
  const f = path.join(out, `${name}.png`);
  await encodePng(r.raster, f);
  return f;
}

/** The sheets whose picture box holds a picture px. */
function sheetsAt(r: CloseupsResult, view: string, p: [number, number]): string[] {
  return r.sheets
    .filter(
      (s) =>
        s.view === view &&
        p[0] >= s.box_px[0] &&
        p[0] <= s.box_px[0] + s.box_px[2] &&
        p[1] >= s.box_px[1] &&
        p[1] <= s.box_px[1] + s.box_px[3],
    )
    .map((s) => s.id);
}

function flatPx(c: { view: string; mpp: number; origin: [number, number] }, p: V3): [number, number] {
  const a = viewAngles(c.view)!;
  const q = orthoProjector(a[0], a[1], c.mpp, c.origin, false).px(p);
  return [Math.round(q[0]), Math.round(q[1])];
}

function basisPx(B: Basis, p: V3): [number, number] {
  const v = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
  const d = v[0]! * B.f[0] + v[1]! * B.f[1] + v[2]! * B.f[2];
  return [
    Math.round(B.cx + (B.F * (v[0]! * B.r[0] + v[1]! * B.r[1] + v[2]! * B.r[2])) / d),
    Math.round(B.cy - (B.F * (v[0]! * B.u[0] + v[1]! * B.u[1] + v[2]! * B.u[2])) / d),
  ];
}

function lookAt(P: V3, T: V3, W: number, H: number, fov: number): Basis {
  const nn = (v: V3): V3 => {
    const l = Math.hypot(...v);
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  const f = nn([T[0] - P[0], T[1] - P[1], T[2] - P[2]]);
  const r = nn([-f[2], 0, f[0]]);
  const u: V3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return { P, r, u, f, F: H / 2 / Math.tan((fov * Math.PI) / 360), cx: W / 2, cy: H / 2 };
}

// ---------------------------------------------------------------- asset 1: the textured block

async function block(o: { fillet: boolean; shift: number; boss: boolean }): Promise<RegionMesh> {
  const cad = await loadCad();
  const steps = structuredClone(BLOCK_STEPS) as typeof BLOCK_STEPS;
  const pk = steps.find((s) => s[0] === "pk")!;
  if (o.shift)
    (pk[3] as { at: unknown[] }).at = [
      { rel: "offset_from", point: [0, 0.05, o.shift], by: [0, 0] },
    ];
  let s2 = steps;
  if (!o.boss) {
    s2 = steps.filter((s) => s[0] !== "bs");
    s2.find((s) => s[0] === "fin")![4] = ["pk2"];
  }
  const fin = s2.find((s) => s[0] === "fin")!;
  (fin[3] as { rules: unknown[] }).rules = [
    o.fillet ? { fillet: 0.004, edges: "outer" } : { chamfer: 0.0015, edges: "outer" },
  ];
  const doc = hardDoc("block", s2);
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(`block: ${r.error?.message}`);
  const mesh = partMesh(cad, r.results.get("fin") as Part, 0.0002);
  rb.dispose();
  return mesh;
}

{
  const t0 = Date.now();
  const truth = await block({ fillet: true, shift: 0.025, boss: true });
  const model = await block({ fillet: false, shift: 0, boss: false });
  const P = model.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) ((lo[a] = Math.min(lo[a]!, P[i + a]!)), (hi[a] = Math.max(hi[a]!, P[i + a]!)));
  report.push(`block box ${lo.map((v) => v.toFixed(3))} to ${hi.map((v) => v.toFixed(3))} m`);
  const red: V3 = [0.75, 0.12, 0.1];
  const blue: V3 = [0.15, 0.3, 0.7];
  const grey: V3 = [0.62, 0.64, 0.66];
  const tc = colours(truth, [[/base\.top|^fin:.*top/, red], [/base\.end/, blue]], grey);
  // the model's texture: top red, end blue, the rest grey metal
  const l = unwrap(model, { size: 1024 });
  const b = bake(model, l, { occlusion: false });
  const f = compose(model, l, b, [
    { id: "body", kind: "fill", on: { all: true }, colour: "#9ea3a8", roughness: 0.5, metallic: 0.6 },
    { id: "top", kind: "fill", on: { face: "blk:base.top" }, colour: "#bf1f1a", roughness: 0.6 },
    { id: "end", kind: "fill", on: { face: "blk:base.end" }, colour: "#264db3", roughness: 0.6 },
  ] as never);
  const tm = texturedMesh(model, l, f);
  const clay = fromRegionMesh(model, "clay");
  const W = 640;
  const H = 400;
  const cx = (lo[0]! + hi[0]!) / 2;
  const top = { view: "top", mpp: 0.0003, origin: [320 - cx / 0.0003, 200] as [number, number] };
  const front = { view: "front", mpp: 0.00025, origin: [320 - cx / 0.00025, 330] as [number, number] };
  const pics: CloseupPicture[] = [
    { name: "top", file: await picture("block-top", truth, top, W, H, tc), camera: top },
    { name: "front", file: await picture("block-front", truth, front, W, H, tc), camera: front },
  ];
  const r = await closeups(
    { clay, colour: tm },
    { asset: "the generated block", pictures: pics, out: path.join(out, "block"), studio },
  );
  report.push(...r.lines);
  // where each planted difference is
  const zc = (lo[2]! + hi[2]!) / 2;
  const plant: [string, string, V3][] = [
    ["boss missing (on the shifted pocket's floor)", "top", [cx, 0.05, zc + 0.025]],
    ["pocket shifted 25 mm (model's pocket centre)", "top", [cx, 0.05, zc]],
    ["edge rounded in the truth (top front corner)", "front", [hi[0]!, hi[1]!, 0]],
  ];
  for (const [what, v, p] of plant) {
    const c = v === "top" ? top : front;
    const px = flatPx(c, p);
    report.push(`planted, block: ${what}: picture ${v} (${px.join(", ")}) px: sheets ${sheetsAt(r, v, px).join(", ")}`);
  }
  report.push(`block: ${((Date.now() - t0) / 1000).toFixed(1)} s with building`);
}

// ---------------------------------------------------------------- asset 2: the soft craft

function joinMeshes(parts: RegionMesh[]): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  for (const m of parts) {
    const v0 = pos.length / 3;
    for (let i = 0; i < m.positions.length; i++) pos.push(m.positions[i]!);
    for (let i = 0; i < m.triangles.length; i++) tri.push(m.triangles[i]! + v0);
    for (let t = 0; t < m.region.length; t++) {
      const n = m.regions[m.region[t]!]!.name;
      let k = names.indexOf(n);
      if (k < 0) ((k = names.length), names.push(n));
      reg.push(k);
    }
  }
  return makeMesh({ positions: pos, triangles: tri, region: reg, regionNames: names });
}

async function softCraft(o: { blend: number; fin: boolean; podZ: number }): Promise<RegionMesh> {
  const lib = await loadMesh();
  const hullPrims = [
    { kind: "ellipsoid", name: "body", center: [0, 0, 0], radii: [0.05, 0.035, 0.12] },
    { kind: "ellipsoid", name: "nose", center: [0, -0.005, 0.12], radii: [0.028, 0.022, 0.07] },
  ];
  const hull = fieldSolid(lib, {
    op: "hull",
    primitives: hullPrims as never,
    smoothness: o.blend,
    resolution: 0.003,
  });
  const parts = [hull];
  if (o.fin)
    parts.push(
      fieldSolid(lib, {
        op: "fin",
        primitives: [{ kind: "ellipsoid", name: "fin", center: [0, 0.045, -0.09], radii: [0.006, 0.03, 0.03] }] as never,
        smoothness: 0.002,
        resolution: 0.002,
      }),
    );
  for (const x of [0.085, -0.085])
    parts.push(
      fieldSolid(lib, {
        op: "pod",
        primitives: [{ kind: "ellipsoid", name: "pod", center: [x, -0.01, o.podZ], radii: [0.018, 0.016, 0.06] }] as never,
        smoothness: 0.002,
        resolution: 0.003,
      }),
    );
  return joinMeshes(parts);
}

{
  const t0 = Date.now();
  const truth = await softCraft({ blend: 0.02, fin: true, podZ: 0 });
  const model = await softCraft({ blend: 0.001, fin: false, podZ: -0.03 });
  const rules: [RegExp, V3][] = [[/^pod/, [0.7, 0.15, 0.12]], [/^fin/, [0.7, 0.15, 0.12]]];
  const white: V3 = [0.82, 0.84, 0.86];
  const W = 720;
  const H = 440;
  const top = { view: "top", mpp: 0.0006, origin: [360, 220] as [number, number] };
  const B = lookAt([0.32, 0.2, 0.3], [0, 0, 0.02], W, H, 40);
  const pics: CloseupPicture[] = [
    { name: "top", file: await picture("craft-top", truth, top, W, H, colours(truth, rules, white)), camera: top },
    { name: "persp", file: await picture("craft-persp", truth, { basis: B }, W, H, colours(truth, rules, white)), camera: { basis: B } },
  ];
  const colour = fromRegionMesh(model, "clay");
  colour.faceColors = colours(model, rules, white);
  const r = await closeups(
    { clay: fromRegionMesh(model, "clay"), colour },
    { asset: "the generated soft craft", pictures: pics, out: path.join(out, "craft"), studio },
  );
  report.push(...r.lines);
  const plant: [string, V3][] = [
    ["tail fin missing", [0, 0.06, -0.09]],
    ["hull to nose blend rounded in the truth (the model folds)", [0.03, 0, 0.09]],
    ["pod shifted 30 mm back (truth pod front)", [0.085, -0.01, 0.06]],
  ];
  for (const [what, p] of plant) {
    const a = flatPx(top, p);
    const b = basisPx(B, p);
    report.push(
      `planted, craft: ${what}: top (${a.join(", ")}) px: ${sheetsAt(r, "top", a).join(", ")}; persp (${b.join(", ")}) px: ${sheetsAt(r, "persp", b).join(", ")}`,
    );
  }
  report.push(`craft: ${((Date.now() - t0) / 1000).toFixed(1)} s with building`);
}

await studio.close();
fs.writeFileSync(path.join(out, "report.txt"), report.join("\n") + "\n");
console.log(report.join("\n"));
process.exit(0);
