// art_look: studio sheets and turntables of an asset, a check list, and the .glb export with its
// round trip (written, read back, facts compared).
import fs from "node:fs";
import path from "node:path";
import type {
  GlbInput,
  GlbOptions,
  GlbPoint,
} from "../core3d/backends/gltf.ts";
import type { SheetOptions, ViewInput } from "../core3d/look/sheet.ts";
import type { Tool3D } from "./index.ts";
import {
  bounds,
  build,
  fwd,
  hasSurface,
  importer,
  openAsset,
  refusalsOf,
  surfaced,
} from "./asset.ts";
import type { Asset } from "./asset.ts";

type Obj = Record<string, unknown>;
const TURNTABLE: ViewInput[] = [0, 45, 90, 135, 180, 225, 270, 315].map(
  (az) => `${az}:20`,
);

async function sheet(a: Asset, args: Obj, turntable: boolean) {
  const { fromRegionMesh } = await import("../core3d/look/mesh.ts");
  const { lookSheet } = await import("../core3d/look/sheet.ts");
  const mode =
    (args.mode as string) ?? (hasSurface(a.doc) ? "textured" : "clay");
  if (!["clay", "colors", "textured"].includes(mode))
    throw new Error(`sheet: mode "${mode}" is clay, colors or textured`);
  let mesh;
  if (mode === "textured") {
    const { texturedMesh } = await import("../core3d/surface/look.ts");
    const r = await surfaced(a);
    const s = r.surface;
    mesh = texturedMesh(r.mesh, s.layout, s.maps, {
      baseColor: s.sheetColor,
      ...(s.shading ? { shading: s.shading } : {}),
    });
  } else {
    const b = await build(a);
    if (!b.mesh)
      throw new Error(
        `sheet: not built; ${refusalsOf(b.report)
          .map((x) => `${x.id}: ${x.cause}; fix: ${x.fix}`)
          .join(" | ")}`,
      );
    mesh = fromRegionMesh(b.mesh, mode === "colors" ? "region" : "clay");
  }
  const opts: SheetOptions = { tile: 700 };
  if (mode !== "clay") opts.mode = mode === "colors" ? "colors" : "textured";
  if (turntable) opts.views = TURNTABLE;
  else if (Array.isArray(args.views)) opts.views = args.views as ViewInput[];
  if (args.close) opts.close = args.close as SheetOptions["close"];
  if (args.marks) opts.marks = { regions: true };
  const s = await lookSheet(mesh, opts);
  const file = path.join(
    a.out,
    `${a.doc.name}_${turntable ? "turntable" : mode}${args.close ? "_close" : ""}.png`,
  );
  fs.writeFileSync(file, s.png);
  return {
    asset: a.doc.name,
    file: fwd(file),
    width: s.width,
    height: s.height,
    tiles: s.tiles.length,
    views: s.views.map((v) => v.name),
    facts: s.facts,
    ...(s.skipped.length ? { skipped: s.skipped } : {}),
    ...(s.marks.length
      ? { marks: s.marks.slice(0, 40).map((m) => `${m.n} ${m.name}`) }
      : {}),
  };
}

function origin(
  o: unknown,
  box: { min: number[]; max: number[] },
): GlbPoint | undefined {
  const c = (k: number) => (box.min[k]! + box.max[k]!) / 2;
  if (o === undefined || o === "base") return [c(0), box.min[1]!, c(2)];
  if (o === "centre" || o === "center") return [c(0), c(1), c(2)];
  if (o === "origin") return undefined;
  if (Array.isArray(o) && o.length === 3) return o as [number, number, number];
  if (typeof o === "string") return o;
  throw new Error(
    'export: origin is "base" (centre bottom, default), "centre", "origin", [x,y,z] or an empty\'s name',
  );
}

async function glb(a: Asset, args: Obj) {
  const G = await import("../core3d/backends/gltf.ts");
  const r = await surfaced(a);
  const s = r.surface;
  const input: GlbInput = {
    mesh: r.mesh,
    layout: s.layout,
    maps: s.maps,
    owners: s.owners,
    bake: s.bake as never,
    ...(s.shading ? { shading: s.shading } : {}),
  };
  const opts: GlbOptions = {
    name: a.doc.name,
    nodes: (args.nodes as GlbOptions["nodes"]) ?? "merged",
    densityClass: (args.class as GlbOptions["densityClass"]) ?? "prop",
  };
  const o = origin(args.origin, bounds(r.mesh));
  if (o !== undefined) opts.origin = o;
  if (args.axes) opts.axes = args.axes as GlbOptions["axes"];
  if (Array.isArray(args.empties))
    opts.empties = args.empties as GlbOptions["empties"];
  if (args.jpeg) opts.maps = { base: "jpeg", orm: "jpeg" };
  return { G, r, input, opts };
}

async function exportGlb(a: Asset, args: Obj) {
  const { G, input, opts } = await glb(a, args);
  const file =
    typeof args.out === "string"
      ? path.resolve(args.out)
      : path.join(a.out, `${a.doc.name}.glb`);
  if (!file.endsWith(".glb")) throw new Error("export: out must end in .glb");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const w = G.writeGlb(input, { ...opts, file });
  const back = G.readGlb(new Uint8Array(fs.readFileSync(file)));
  const diff = G.compareGlbFacts(w.facts, back.facts);
  const f = w.facts;
  const out: Obj = {
    file: fwd(file),
    bytes: f.bytes,
    triangles: f.triangles,
    materials: f.materials.map((m) => `${m.name} (${m.kind})`),
    textures: f.textures.map((t) => `${t.name} ${t.width}x${t.height}`),
    nodes: f.nodes.map((n) => n.name),
    box_mm: f.box_mm,
    open_edges: f.openEdges,
    axes: f.axes,
    roundtrip: diff.length ? diff : "same",
    problems: back.problems,
    warnings: w.warnings,
  };
  if (Array.isArray(args.lod) && args.lod.length) {
    const { lodCopy } = await import("../core3d/backends/lod.ts");
    const { loadMesh } = await import("../core3d/backends/mesh.ts");
    const lib = await loadMesh(importer());
    out.lods = [];
    (args.lod as number[]).forEach((ratio, i) => {
      const c = lodCopy(lib, input, { ratio });
      const lf = file.replace(/\.glb$/, `_LOD${i + 1}.glb`);
      const lw = G.writeGlb(c.input, {
        ...opts,
        name: `${a.doc.name}_LOD${i + 1}`,
        file: lf,
      });
      const lb = G.readGlb(new Uint8Array(fs.readFileSync(lf)));
      (out.lods as Obj[]).push({
        file: fwd(lf),
        triangles: lw.facts.triangles,
        problems: lb.problems,
        words: c.words,
      });
    });
  }
  return out;
}

async function check(a: Asset, args: Obj) {
  // the full build (cached), not check mode: check mode cannot see faces made by a union
  // (a pattern on a unioned body's face was refused here though the build makes it)
  const c = await build(a);
  const out: Obj = { asset: a.doc.name, refusals: refusalsOf(c.report) };
  if (c.report.refusals.some((x) => x.class === "refused"))
    return { ...out, text: "fix the refusals first (art_solid edit)" };
  const { G, input, opts } = await glb(a, args);
  const w = G.writeGlb(input, opts);
  const back = G.readGlb(w.glb);
  const st = input.layout.stats;
  return {
    ...out,
    tris: w.facts.triangles,
    open_edges: w.facts.openEdges,
    texels_per_m: st.densityRange,
    worst_stretch: st.worstStretch,
    glb_problems: back.problems,
    warnings: w.warnings,
    notes: w.notes.slice(0, 8),
  };
}

export const LOOK_TOOL: Tool3D = {
  name: "art_look",
  profile: "3d",
  description:
    'Look at, check and export an art_solid asset. sheet {asset, mode?:"clay"|"colors"|"textured" (default textured once art_surface ran), views?:["front","30:15",...], close?:{region:[names]|box:[[x,y,z],[x,y,z]]}, marks?:true (number the regions)} -> PNG path; turntable {asset, mode?} (8 azimuths); check {asset} (refusals, open edges, texel density, glb warnings: a list); export {asset, out?:"x.glb", origin?:"base"(default, centre bottom)|"centre"|"origin"|[x,y,z], axes?, nodes?:"merged"|"bodies", empties?:[{name, at}], lod?:[0.5,0.25] (extra _LOD1.. files), jpeg?, class?:"prop"|"weapon"|"large_nature"} -> .glb written and read back (roundtrip "same" or the differences). Unity glTFast: keep the default axes (+Z front); add a MeshCollider and a LODGroup in Unity.',
  inputSchema: {
    type: "object",
    properties: {
      action: { enum: ["sheet", "turntable", "check", "export"] },
      asset: { type: "string" },
      mode: { enum: ["clay", "colors", "textured"] },
      views: { type: "array", items: { type: "string" } },
      close: { type: "object" },
      marks: { type: "boolean" },
      out: { type: "string" },
      origin: {},
      axes: { type: "object" },
      nodes: { enum: ["merged", "bodies"] },
      empties: { type: "array", items: { type: "object" } },
      lod: { type: "array", items: { type: "number" } },
      jpeg: { type: "boolean" },
      class: { enum: ["prop", "weapon", "large_nature"] },
    },
    required: ["action", "asset"],
  },
  async run(_call, args, backend) {
    const a = openAsset(backend as never, args.asset);
    const action = args.action as string;
    if (action === "sheet" || action === "turntable")
      return sheet(a, args, action === "turntable");
    if (action === "export") return exportGlb(a, args);
    if (action === "check") return check(a, args);
    throw new Error(
      `art_look: unknown action "${action}" (sheet, turntable, check, export)`,
    );
  },
};
