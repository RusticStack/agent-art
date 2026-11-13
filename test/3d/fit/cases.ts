// Generated fit cases: a block-out of six parts (a form body and five placed parts) built through
// the document, and reference outlines made from the projection of the true model.
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type {
  Evaluator,
  RebuildReport,
} from "../../../src/core3d/doc/rebuild.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/types.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { formKinds } from "../../../src/core3d/hard/forms.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import {
  isPlaced,
  partMesh,
  placeKind,
  type PlacedValue,
} from "../../../src/core3d/place/index.ts";
import type { PartBox } from "../compare/cases.ts";

/** The numbers of the generated weapon, metres. */
export interface Gun {
  body: { len: number; w: number; h: number; z: number };
  barrel: [number, number, number];
  grip: [number, number, number];
  gripInset: number;
  mag: [number, number, number];
  magGap: number;
  stock: [number, number, number];
  sight: [number, number, number];
  sightInset: number;
}

export const TRUE: Gun = {
  body: { len: 0.3, w: 0.04, h: 0.06, z: 0 },
  barrel: [0.016, 0.016, 0.15],
  grip: [0.03, 0.04, 0.09],
  gripInset: 0.09,
  mag: [0.024, 0.04, 0.07],
  magGap: 0.04,
  stock: [0.03, 0.05, 0.15],
  sight: [0.012, 0.05, 0.02],
  sightInset: 0.1,
};

const BOTTOM = "body:rear-front.bottom";
const TOP = "body:rear-front.top";
const SIDES = ["body:rear-front.left", "body:rear-front.right"];
const REAR_BOTTOM = "body:rear-front.bottom|body:start";
const REAR_TOP = "body:rear-front.top|body:start";

const op = (
  id: string,
  kind: string,
  params: JsonObject,
  inputs: string[],
): JsonObject => ({
  id,
  kind,
  solid: "gun",
  stage: "form",
  params,
  inputs,
  names: [],
});

/** The recipe: body (form body along z) and five place steps; the magazine is placed from the grip. */
export function gunDoc(g: Gun): AssetDoc {
  const sec = { rect: [g.body.w, g.body.h] };
  const doc = createDoc({
    name: "fitgun",
    solids: [{ name: "gun", kind: "exact" }],
  }).doc;
  const ops = [
    op(
      "body",
      "body",
      {
        along: "z",
        stations: [
          { at: g.body.z - g.body.len / 2, name: "rear", section: sec },
          { at: g.body.z + g.body.len / 2, name: "front", section: sec },
        ],
      },
      [],
    ),
    op(
      "barrel",
      "place",
      {
        name: "barrel",
        size: g.barrel,
        relations: [
          { rel: "proud_of", face: "body:end" },
          { rel: "centred_on", face: "body:end" },
        ],
      },
      ["body"],
    ),
    op(
      "grip",
      "place",
      {
        name: "grip",
        size: g.grip,
        relations: [
          { rel: "proud_of", face: BOTTOM },
          { rel: "centred_on", between: SIDES },
          { rel: "inset_from", edge: REAR_BOTTOM, by: g.gripInset },
        ],
      },
      ["body"],
    ),
    op(
      "mag",
      "place",
      {
        name: "mag",
        size: g.mag,
        relations: [
          { rel: "proud_of", face: BOTTOM },
          { rel: "centred_on", between: SIDES },
          { rel: "gap_to", neighbour: "grip", side: "front", by: g.magGap },
        ],
      },
      ["body", "grip"],
    ),
    op(
      "stock",
      "place",
      {
        name: "stock",
        size: g.stock,
        relations: [
          { rel: "proud_of", face: "body:start" },
          { rel: "centred_on", face: "body:start" },
        ],
      },
      ["body"],
    ),
    op(
      "sight",
      "place",
      {
        name: "sight",
        size: g.sight,
        relations: [
          { rel: "proud_of", face: TOP },
          { rel: "centred_on", between: SIDES },
          { rel: "inset_from", edge: REAR_TOP, by: g.sightInset },
        ],
      },
      ["body"],
    ),
  ];
  return addOps(doc, ops as never).doc;
}

/** Form kinds plus `place`, as the brief asks for tests. */
export function gunEvaluator(cad: Cad): Evaluator<Part | PlacedValue> {
  const ex = exactEvaluator(cad);
  return {
    kinds: {
      ...(ex.kinds as Evaluator<Part | PlacedValue>["kinds"]),
      ...(formKinds(cad) as unknown as Evaluator<Part | PlacedValue>["kinds"]),
      place: placeKind<Part>((p) => partMesh(cad, p, 0.0005)),
    },
    release: (v) => {
      if (v instanceof Part) v.dispose();
    },
  };
}

/** One region mesh: every exact part meshed with its faces, every placed part as a box. */
export function gunMeshOf(cad: Cad) {
  const meshes = new WeakMap<object, RegionMesh>();
  return (report: RebuildReport<Part | PlacedValue>): RegionMesh => {
    const pos: number[] = [];
    const tri: number[] = [];
    const reg: number[] = [];
    const names: string[] = [];
    const add = (m: RegionMesh) => {
      const base = pos.length / 3;
      const r0 = names.length;
      pos.push(...m.positions);
      for (const t of m.triangles) tri.push(t + base);
      for (const r of m.region) reg.push(r + r0);
      names.push(...m.regions.map((r) => r.name));
    };
    for (const [id, v] of report.results) {
      if (isPlaced(v)) {
        for (const p of v.result.parts) add(boxMesh(`${id}:${p.name}`, p));
      } else if (v instanceof Part) {
        let m = meshes.get(v);
        if (!m) {
          m = partMesh(cad, v, 0.0005);
          meshes.set(v, m);
        }
        add(m);
      }
    }
    return makeMesh({
      positions: pos,
      triangles: tri,
      region: reg,
      regionNames: names,
    });
  };
}

type V3 = [number, number, number];
function boxMesh(
  name: string,
  p: { centre: V3; size: V3; axes: [V3, V3, V3] },
): RegionMesh {
  const pos: number[] = [];
  for (let i = 0; i < 8; i++) {
    const s = [i & 1 ? 0.5 : -0.5, i & 2 ? 0.5 : -0.5, i & 4 ? 0.5 : -0.5];
    for (let a = 0; a < 3; a++)
      pos.push(
        p.centre[a] +
          s[0] * p.size[0] * p.axes[0][a] +
          s[1] * p.size[1] * p.axes[1][a] +
          s[2] * p.size[2] * p.axes[2][a],
      );
  }
  const quads = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
  ];
  const tri = quads.flatMap((q) => [q[0], q[1], q[2], q[0], q[2], q[3]]);
  return makeMesh({ positions: pos, triangles: tri, regionNames: [name] });
}

/** Axis-aligned bounds of each ledger part (operation id) in a mesh. */
export function partBoxes(mesh: RegionMesh, parts: string[]): PartBox[] {
  return parts.map((name) => {
    const want = new Set<number>();
    mesh.regions.forEach((r, i) => {
      if (r.op === name) want.add(i);
    });
    const min: V3 = [Infinity, Infinity, Infinity];
    const max: V3 = [-Infinity, -Infinity, -Infinity];
    for (let t = 0; t < mesh.region.length; t++) {
      if (!want.has(mesh.region[t])) continue;
      for (let k = 0; k < 3; k++) {
        const v = mesh.triangles[t * 3 + k];
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a], mesh.positions[v * 3 + a]);
          max[a] = Math.max(max[a], mesh.positions[v * 3 + a]);
        }
      }
    }
    return { name, min, max };
  });
}

export const PART_NAMES = ["body", "barrel", "grip", "mag", "stock", "sight"];
