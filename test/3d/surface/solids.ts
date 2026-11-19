// The generated test solids of the surface tests: a chamfered block with pockets and a boss, a
// round body with rings (both exact, meshed with one region per named face), and a faceted soft
// body with creases (mesh kernel). Built once per process and cached.
import { cadBuilt, loadCad } from "../../../src/core3d/backends/cad.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { fieldSolid } from "../../../src/core3d/kernel/mesh/field.ts";
import { seededFacet } from "../../../src/core3d/kernel/mesh/seeded.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../src/core3d/place/geometry.ts";

type Step = [string, string, string, unknown, string[]];

export function hardDoc(name: string, steps: Step[]): AssetDoc {
  const d = createDoc({ name, solids: [{ name: "w", kind: "exact" }] }).doc;
  return addOps(
    d,
    steps.map(([id, kind, stage, params, inputs]) => ({
      id,
      kind,
      solid: "w",
      stage: stage as "form",
      params: params as JsonObject,
      inputs,
      names: [],
    })),
  ).doc;
}

export const BLOCK_STEPS: Step[] = [
  [
    "blk",
    "stack",
    "form",
    {
      blocks: [
        {
          name: "base",
          outline: { rect: [0.12, 0.05], centre: [0, 0.025] },
          plane: "left",
          depth: 0.06,
        },
      ],
    },
    [],
  ],
  [
    "pk",
    "pocket",
    "features",
    {
      face: "blk:base.top",
      outline: { rect: [0.03, 0.02] },
      depth: 0.008,
      symmetry: "none",
      at: [{ rel: "centred_on", face: "blk:base.top" }],
    },
    ["blk"],
  ],
  [
    "pk2",
    "pocket",
    "features",
    {
      face: "blk:base.end",
      outline: { rect: [0.02, 0.016] },
      depth: 0.005,
      symmetry: "none",
      at: [{ rel: "centred_on", face: "blk:base.end" }],
    },
    ["pk"],
  ],
  [
    "bs",
    "boss",
    "features",
    { face: "pk:floor", outline: { circle: 0.006 }, height: 0.004 },
    ["pk2"],
  ],
  [
    "fin",
    "finish",
    "finish",
    { clamp: true, rules: [{ chamfer: 0.0015, edges: "outer" }] },
    ["bs"],
  ],
];

export const ROUND_STEPS: Step[] = [
  [
    "rod",
    "body",
    "form",
    {
      along: "z",
      stations: [
        {
          at: 0,
          name: "a",
          section: { circle: { center: [0, 0], radius: 0.015 } },
        },
        {
          at: 0.08,
          name: "b",
          section: { circle: { center: [0, 0], radius: 0.015 } },
        },
      ],
    },
    [],
  ],
  [
    "rings",
    "groove_rings",
    "features",
    { on: "rod:round", count: 3, depth: 0.0015, profile: "v" },
    ["rod"],
  ],
];

const cache = new Map<string, Promise<{ mesh: RegionMesh; doc?: AssetDoc }>>();

async function buildHard(name: string, steps: Step[], last: string) {
  const cad = await loadCad();
  const doc = hardDoc(name, steps);
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  const mesh = partMesh(cad, r.results.get(last) as Part, 0.0002);
  rb.dispose();
  // the mesh is plain arrays: the library's memory is given back before the surface work
  await cadBuilt(cad, 0);
  return { mesh, doc };
}

export function block() {
  if (!cache.has("block"))
    cache.set("block", buildHard("block", BLOCK_STEPS, "fin"));
  return cache.get("block")!;
}

export function round() {
  if (!cache.has("round"))
    cache.set("round", buildHard("round", ROUND_STEPS, "rings"));
  return cache.get("round")!;
}

/** Two blended ellipsoids, faceted from seeds with a crease line along the top. */
export function soft() {
  if (!cache.has("soft"))
    cache.set(
      "soft",
      (async () => {
        const lib = await loadMesh();
        const dense = fieldSolid(lib, {
          op: "pod",
          primitives: [
            {
              kind: "ellipsoid",
              name: "body",
              center: [0, 0, 0],
              radii: [0.05, 0.035, 0.1],
            },
            {
              kind: "ellipsoid",
              name: "nose",
              center: [0, 0.01, 0.09],
              radii: [0.03, 0.025, 0.05],
            },
            {
              kind: "ellipsoid",
              name: "tail",
              center: [0, 0.03, -0.09],
              radii: [0.012, 0.04, 0.03],
            },
          ],
          smoothness: 0.02,
          resolution: 0.004,
        });
        const line = [];
        for (let i = 0; i <= 8; i++) {
          const z = -0.08 + (0.16 * i) / 8;
          const y = 0.035 * Math.sqrt(Math.max(0, 1 - (z / 0.1) ** 2));
          line.push([0, y, z] as [number, number, number]);
        }
        const { mesh } = seededFacet(dense, {
          size: 0.018,
          uneven: 0.4,
          seed: 3,
          lines: [{ name: "spine", points: line }],
          findTubes: false,
        });
        return { mesh };
      })(),
    );
  return cache.get("soft")!;
}
