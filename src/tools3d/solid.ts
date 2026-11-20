// art_solid: a hard-surface asset from a recipe of the hard builder's ops, built as one mesh.
import { addOps, patchOps, removeOps } from "../core3d/doc/index.ts";
import type { EditResult, JsonObject, OpPatch } from "../core3d/doc/index.ts";
import type { Tool3D } from "./index.ts";
import {
  bounds,
  build,
  commit,
  createAsset,
  newAsset,
  ONE_MESH,
  opSpecs,
  openAsset,
  refusalsOf,
  topLevel,
  undoAsset,
} from "./asset.ts";
import type { Asset } from "./asset.ts";

/** The hard builder's kinds offered here (`place` and picture outlines are not). */
export const SOLID_KINDS =
  "extrude revolve loft sweep shell cut join intersect chamfer fillet rename transform mirror body bar stack union profile turned flutes windows pocket step slot opening boss panel plate framed pattern band wrapped_plate groove_rings teeth knurl texture_cut padded_rim panel_line cable glass fastener pin clip button bracket toothed_ring finish".split(
    " ",
  );

const OP = {
  type: "object",
  properties: {
    id: { type: "string" },
    kind: { enum: SOLID_KINDS },
    params: { type: "object" },
    inputs: { type: "array", items: { type: "string" } },
    stage: { enum: ["form", "features", "finish"] },
  },
  required: ["id", "kind"],
};

function patchEdit(a: Asset, patch: unknown): EditResult {
  if (!Array.isArray(patch) || !patch.length)
    throw new Error(
      'edit: give patch:[{id, params}|{add:{id,kind,...}}|{remove:"id"}]',
    );
  let doc = a.doc;
  const texts: string[] = [];
  for (const p of patch as Record<string, unknown>[]) {
    let r: EditResult;
    if (p.add)
      r = addOps(
        doc,
        opSpecs([{ ...(p.add as object), after: p.after, before: p.before }]),
      );
    else if (typeof p.remove === "string") r = removeOps(doc, [p.remove]);
    else if (typeof p.id === "string")
      r = patchOps(doc, [p as unknown as OpPatch]);
    else
      throw new Error(
        'edit: each patch is {id, params?, inputs?, kind?}, {add:{...}} or {remove:"id"}',
      );
    doc = r.doc;
    texts.push(r.change.text);
  }
  return { doc, change: { edit: "edit", ids: [], text: texts.join("; ") } };
}

async function reply(a: Asset, check: boolean) {
  const b = await build(a, { check });
  const r = b.report;
  const out: JsonObject = {
    ok: r.ok,
    asset: a.doc.name,
    statements: a.doc.ops.length,
    bodies: topLevel(a.doc).length,
    one_mesh: a.meta.one_mesh,
    ran: r.ran.length,
    reused: r.reused.length,
  };
  if (b.mesh) {
    out.tris = b.mesh.triangles.length / 3;
    out.bounds_m = bounds(b.mesh);
    const all = [...new Set(b.mesh.regions.map((x) => x.name))];
    const names = all.filter((n) => !n.includes("|") && !n.includes("#")); // finish strips left out
    out.faces = names.slice(0, 40);
    if (names.length > 40) out.faces_more = names.length - 40;
  }
  out.refusals = refusalsOf(r);
  if (r.notes.length) out.notes = r.notes.slice(0, 8);
  if (!r.ok && !b.mesh && !check)
    out.text = `not built; ${r.refusals.length} refusal(s): fix by patching the op ids named`;
  return out;
}

export const SOLID_TOOL: Tool3D = {
  name: "art_solid",
  profile: "3d",
  description:
    'Hard-surface 3D asset from a recipe, built as one mesh (metres, Y up, front +Z). create {asset, recipe:[{id, kind, params, inputs?, stage?}]} (stage default: form, features when it has inputs, finish for kind finish); edit {asset, patch:[{id, params?|inputs?|kind?} | {add:op, after?|before?} | {remove:id}]}; check {asset} (refusals only, no mesh); info; undo {steps?}. one_mesh (default true) unions every top-level body into one mesh ("one_mesh" op). chord_mm: mesh tolerance (default 0.2; 20-50 for building-size low-poly). Reply: ok, bodies, tris, bounds_m, faces (region names to select in art_surface), refusals [{id, code, cause, place, fix}]. Per-kind params: art_help {topic:"solid"}. Then art_surface (textures) and art_look (sheets, check, .glb export).',
  inputSchema: {
    type: "object",
    properties: {
      action: { enum: ["create", "edit", "info", "undo", "check"] },
      asset: { type: "string" },
      recipe: { type: "array", items: OP },
      patch: { type: "array", items: { type: "object" } },
      one_mesh: { type: "boolean" },
      chord_mm: { type: "number", minimum: 0.05, maximum: 100 },
      steps: { type: "integer", minimum: 1 },
    },
    required: ["action", "asset"],
  },
  async run(_call, args, backend) {
    const action = args.action as string;
    const name = args.asset as string;
    const be = backend as { home?: string; project?: unknown };
    if (action === "create") {
      const a = newAsset(
        be,
        createAsset(name, args.recipe),
        args.one_mesh !== false,
      );
      if (typeof args.chord_mm === "number") {
        a.meta.chord = args.chord_mm / 1000;
        commit(a, {
          doc: a.doc,
          change: { edit: "chord", ids: [], text: `chord ${args.chord_mm} mm` },
        });
      }
      return reply(a, false);
    }
    const a = openAsset(be, name);
    if (
      typeof args.chord_mm === "number" &&
      args.chord_mm / 1000 !== a.meta.chord
    ) {
      a.meta.chord = args.chord_mm / 1000;
      commit(a, {
        doc: a.doc,
        change: { edit: "chord", ids: [], text: `chord ${args.chord_mm} mm` },
      });
    }
    if (
      typeof args.one_mesh === "boolean" &&
      args.one_mesh !== a.meta.one_mesh
    ) {
      a.meta.one_mesh = args.one_mesh;
      commit(a, {
        doc: a.doc,
        change: {
          edit: "one_mesh",
          ids: [ONE_MESH],
          text: `one_mesh ${args.one_mesh}`,
        },
      });
    }
    if (action === "edit") {
      commit(a, patchEdit(a, args.patch));
      return reply(a, false);
    }
    if (action === "check") return reply(a, true);
    if (action === "undo") {
      const text = undoAsset(a, (args.steps as number) ?? 1);
      return { ...(await reply(a, false)), undone_to: text };
    }
    if (action === "info")
      return {
        asset: a.doc.name,
        one_mesh: a.meta.one_mesh,
        ops: a.doc.ops.map(
          (o) =>
            `${o.id}:${o.kind}${o.inputs.length ? `(${o.inputs.join(",")})` : ""}`,
        ),
        top_level: topLevel(a.doc),
        surface: a.doc.surface ? Object.keys(a.doc.surface) : [],
        history: a.meta.history.entries.slice(-5).map((e) => e.change.text),
      };
    throw new Error(
      `art_solid: unknown action "${action}" (create, edit, check, info, undo)`,
    );
  },
};
