// art_surface: the document's surface statements (unwrap, materials, assignments, layers, bake,
// detail), evaluated on the built mesh; the flattened maps are written as PNG.
import fs from "node:fs";
import path from "node:path";
import { encodePNG } from "../base/png.js";
import type { EditResult, Json } from "../core3d/doc/index.ts";
import type { Tool3D } from "./index.ts";
import { commit, fwd, openAsset, surfaced, undoAsset } from "./asset.ts";
import type { Asset } from "./asset.ts";

type Obj = Record<string, unknown>;

async function applyStatements(a: Asset, args: Obj): Promise<void> {
  const S = await import("../core3d/surface/statements.ts");
  let doc = a.doc;
  const texts: string[] = [];
  const step = (r: EditResult) => ((doc = r.doc), texts.push(r.change.text));
  if (Array.isArray(args.remove) && args.remove.length) {
    const s = S.surfaceOf(doc);
    const ids = args.remove as string[];
    const layers = ids.filter((id) => s.layers.some((l) => l.id === id));
    const assigns = ids.filter((id) =>
      (s.assign ?? []).some((x) => x.id === id),
    );
    const unknown = ids.filter(
      (id) => !layers.includes(id) && !assigns.includes(id),
    );
    if (unknown.length)
      throw new Error(
        `remove: no layer or assignment ${unknown.join(", ")}; layers: ${s.layers.map((l) => l.id).join(", ") || "none"}, assignments: ${(s.assign ?? []).map((x) => x.id).join(", ") || "none"}`,
      );
    if (layers.length) step(S.removeLayers(doc, layers));
    if (assigns.length) step(S.unassign(doc, assigns));
  }
  if (args.unwrap || args.bake || args.defaults)
    step(
      S.setUnwrap(
        doc,
        args.unwrap as never,
        args.bake as never,
        args.defaults as never,
      ),
    );
  if (args.assign || args.materials)
    step(S.assign(doc, (args.assign ?? []) as never, args.materials as never));
  if (Array.isArray(args.layers) && args.layers.length) {
    const have = new Set(S.surfaceOf(doc).layers.map((l) => l.id));
    const given = args.layers as Obj[];
    const patches = given.filter((l) => have.has(l.id as string));
    const added = given.filter((l) => !have.has(l.id as string));
    if (patches.length)
      step(
        S.patchLayers(
          doc,
          patches.map(({ id, ...set }) => ({
            id: id as string,
            set: set as { [k: string]: Json },
          })),
        ),
      );
    if (added.length) step(S.addLayers(doc, added as never));
  }
  if (args.detail) step(S.setDetail(doc, args.detail as never));
  if (!texts.length && !doc.surface)
    throw new Error(
      'set: give materials/assign, layers, unwrap, bake or detail (art_help {topic:"surface"})',
    );
  if (texts.length)
    commit(a, {
      doc,
      change: { edit: "surface", ids: [], text: texts.join("; ") },
    });
}

function writeMaps(
  a: Asset,
  s: Awaited<ReturnType<typeof surfaced>>["surface"],
) {
  const m = s.maps,
    S = m.size;
  const files: Record<string, string> = {};
  const put = (k: string, px: Uint8ClampedArray | null) => {
    if (!px) return;
    const f = path.join(a.out, `${a.doc.name}_${k}.png`);
    fs.writeFileSync(f, encodePNG(S, S, px));
    files[k] = fwd(f);
  };
  put("base", m.baseColor);
  put("orm", m.metallicRoughness);
  put("normal", m.normal);
  if (m.emissive.some((v, i) => i % 4 !== 3 && v > 0))
    put("emissive", m.emissive);
  return files;
}

async function evaluate(a: Asset) {
  const r = await surfaced(a);
  const s = r.surface,
    m = s.maps;
  return {
    asset: a.doc.name,
    charts: s.layout.stats.charts,
    size: m.size,
    materials: m.materials.map((x) => x.name),
    layers: m.applied,
    ...(m.lost.length ? { skipped: m.lost } : {}),
    ...(m.bare.length ? { bare: m.bare.slice(0, 20) } : {}),
    maps: writeMaps(a, s),
    text: s.reply,
  };
}

export const SURFACE_TOOL: Tool3D = {
  name: "art_surface",
  profile: "3d",
  description:
    'Textures an art_solid asset: the document\'s surface statements, evaluated on the built mesh and written as PNG maps (base, ORM, normal, emissive). set {asset, unwrap?:{density|size, margin?}, bake?:{occlusion?, curvature?}, defaults?, materials?:{name:{from?, colour, roughness, metallic, emissive?, glass?}}, assign?:[{id?, material, body?|region?|face?|kind?}], layers?:[{id, kind:"fill"|"paint"|"stamp"|"mask"|"decal"|"edges"|"wear"|"pattern"|"baked", ...}] (same id: patched), remove?:[ids], detail?:{features:[op ids]} (baked onto the plain body)}; info (evaluate, no change); undo {steps?}. Selectors and layer kinds: art_help {topic:"surface"}. Then art_look sheet {mode:"textured"} / export.',
  inputSchema: {
    type: "object",
    properties: {
      action: { enum: ["set", "info", "undo"] },
      asset: { type: "string" },
      unwrap: { type: "object" },
      bake: { type: "object" },
      defaults: { type: "object" },
      materials: { type: "object" },
      assign: { type: "array", items: { type: "object" } },
      layers: { type: "array", items: { type: "object" } },
      remove: { type: "array", items: { type: "string" } },
      detail: { type: "object" },
      steps: { type: "integer", minimum: 1 },
    },
    required: ["action", "asset"],
  },
  async run(_call, args, backend) {
    const a = openAsset(backend as never, args.asset);
    const action = args.action as string;
    if (action === "set") await applyStatements(a, args);
    else if (action === "undo") undoAsset(a, (args.steps as number) ?? 1);
    else if (action !== "info")
      throw new Error(
        `art_surface: unknown action "${action}" (set, info, undo)`,
      );
    if (!a.doc.surface)
      return {
        asset: a.doc.name,
        text: "no surface statements yet; art_surface set {materials, assign, layers}",
      };
    return evaluate(a);
  },
};
