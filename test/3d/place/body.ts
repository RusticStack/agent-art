// The test body for placement: a block along Z (faces +Z), symmetric about X = 0, with a pocket
// in its top, a long top edge to use as a rail, and a slanted face at the front.
//   side.0 bottom, side.1 front end, side.2 slant (faces up and front), side.3 top, side.4 back end
//   cap.start / cap.end: the two long sides at X = -width/2 and +width/2
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { Evaluator } from "../../../src/core3d/doc/rebuild.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import {
  Geometry,
  partMesh,
  placeKind,
} from "../../../src/core3d/place/index.ts";
import type { Placed, PlacedValue } from "../../../src/core3d/place/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/types.ts";

export interface BodySize {
  length: number; // along Z
  width: number; // along X
  height: number; // along Y
  /** Height of the slant's lower end at the front, and how far back it reaches. */
  slantLow: number;
  slantBack: number;
  pocket: { z: number; width: number; length: number; depth: number };
}

export const BASE: BodySize = {
  length: 0.3,
  width: 0.06,
  height: 0.05,
  slantLow: 0.03,
  slantBack: 0.07,
  pocket: { z: -0.03, width: 0.03, length: 0.06, depth: 0.01 },
};

/** Profile in the `left` plane: local x = -Z, local y = Y. */
export function profile(s: BodySize): JsonObject {
  const L = s.length / 2;
  const pts: [number, number][] = [
    [-L, 0],
    [L, 0],
    [L, s.slantLow],
    [L - s.slantBack, s.height],
    [-L, s.height],
    [-L, 0],
  ];
  const p = pts.map(([z, y]) => [-z, y]);
  return {
    plane: "left",
    start: p[0]!,
    segments: p.slice(1).map((to) => ({ to })),
  } as unknown as JsonObject;
}

export function pocketTool(s: BodySize): JsonObject {
  const { z, width, length } = s.pocket;
  return {
    start: [-width / 2, z - length / 2],
    segments: [
      { to: [width / 2, z - length / 2] },
      { to: [width / 2, z + length / 2] },
      { to: [-width / 2, z + length / 2] },
      { to: [-width / 2, z - length / 2] },
    ],
    frame: {
      origin: [0, s.height + 0.001, 0],
      xDir: [1, 0, 0],
      normal: [0, -1, 0],
    },
  } as unknown as JsonObject;
}

/** The recipe: body, pocket tool, cut; then the given place steps. */
export function bodyDoc(s: BodySize, places: JsonObject[] = []): AssetDoc {
  const doc = createDoc({
    name: "testbody",
    solids: [{ name: "b", kind: "exact" }],
  }).doc;
  return addOps(doc, [
    {
      id: "body",
      kind: "extrude",
      solid: "b",
      stage: "form",
      params: {
        section: profile(s),
        distance: [s.width / 2, s.width / 2],
      },
      inputs: [],
      names: [],
    },
    {
      id: "pocket",
      kind: "extrude",
      solid: "b",
      stage: "features",
      params: { section: pocketTool(s), distance: s.pocket.depth + 0.001 },
      inputs: [],
      names: [],
    },
    {
      id: "main",
      kind: "cut",
      solid: "b",
      stage: "features",
      params: {},
      inputs: ["body", "pocket"],
      names: [],
    },
    ...places.map((p, i) => ({
      id: `p${i}`,
      kind: "place",
      solid: "b",
      stage: "features" as const,
      params: p,
      inputs: ["main", ...places.slice(0, i).map((_, k) => `p${k}`)],
      names: [],
    })),
  ]).doc;
}

/** The exact kernel's kinds plus `place`. */
export function evaluator(cad: Cad): Evaluator<Part | PlacedValue> {
  const ex = exactEvaluator(cad);
  return {
    kinds: {
      ...(ex.kinds as Evaluator<Part | PlacedValue>["kinds"]),
      place: placeKind<Part>((p) => partMesh(cad, p)),
    },
    release: (v) => {
      if (v instanceof Part) v.dispose();
    },
  };
}

/** Rebuilds the body with place steps; gives the parent geometry and every placed part by name. */
export async function build(
  cad: Cad,
  s: BodySize,
  places: JsonObject[] = [],
  rb = new Rebuilder(evaluator(cad), { keep: 1 }),
) {
  const report = await rb.rebuild(bodyDoc(s, places));
  if (!report.ok) throw new Error(report.error?.message ?? "rebuild failed");
  const main = report.results.get("main") as Part;
  const geo = new Geometry(partMesh(cad, main));
  const parts = new Map<string, Placed>();
  const texts: string[] = [];
  for (let i = 0; i < places.length; i++) {
    const v = report.results.get(`p${i}`) as PlacedValue;
    texts.push(v.result.text);
    for (const p of v.result.parts) parts.set(p.name, p);
  }
  return { report, geo, parts, texts, rb };
}

const TOP = "body:side.3";
const SLANT = "body:side.2";
const RAIL = "body:cap.end|body:side.3";

/** One placement per relation kind, used by the patch, property and proof cases. */
export const PLACES: JsonObject[] = [
  {
    name: "pad",
    size: [0.02, 0.04, 0.008],
    relations: [{ rel: "seated_in", pocket: "pocket" }],
  },
  {
    name: "lug",
    size: [0.01, 0.02, 0.005],
    relations: [
      { rel: "proud_of", face: TOP },
      { rel: "centred_on", edge: RAIL },
      { rel: "inset_from", edge: RAIL, by: 0.002 },
    ],
  },
  {
    name: "tooth",
    size: [0.004, 0.006, 0.003],
    relations: [
      { rel: "proud_of", face: TOP, by: 0.001 },
      { rel: "inset_from", edge: RAIL, by: 0 },
      { rel: "along", edge: RAIL, count: 5 },
    ],
  },
  {
    name: "plate",
    size: [0.03, 0.015, 0.002],
    relations: [
      { rel: "proud_of", face: SLANT, by: 0.001 },
      { rel: "centred_on", face: SLANT },
      { rel: "aligned_to", axis: "up" },
    ],
  },
  {
    name: "bar",
    size: [0.02, 0.01, 0.006],
    relations: [
      { rel: "proud_of", face: TOP, by: 0.004 },
      { rel: "centred_on", between: ["body:cap.start", "body:cap.end"] },
      { rel: "along", edge: RAIL, distance: 0.05 },
    ],
  },
  {
    name: "stud",
    size: [null, 0.01, 0.004],
    relations: [
      { rel: "proud_of", face: TOP },
      { rel: "same_size_as", dim: "width", of: "pocket:floor" },
      { rel: "centred_on", between: ["body:cap.start", "body:cap.end"] },
      { rel: "gap_to", neighbour: "pocket", side: "front", by: 0.01 },
    ],
  },
];

export type { Cad };
