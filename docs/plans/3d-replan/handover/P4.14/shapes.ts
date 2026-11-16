// P4.14 proof shapes (generated, not product code): a painted steel box with bolts, a tube with a
// bore, a polymer block, and a wooden grip-like soft body. Each comes back as a region mesh with
// its document (hard shapes) so the layers can name faces.
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { AssetDoc } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { fieldSolid } from "../../../../../src/core3d/kernel/mesh/field.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { hardDoc } from "../../../../../test/3d/surface/solids.ts";

type Step = [string, string, string, unknown, string[]];

async function hard(
  name: string,
  steps: Step[],
  last: string,
  chord = 0.0002,
  angle = 0.3,
) {
  const cad = await loadCad();
  const doc: AssetDoc = hardDoc(name, steps as never);
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  const mesh = partMesh(cad, r.results.get(last) as Part, chord, angle);
  rb.dispose();
  return { mesh, doc };
}

/** A steel box 80 x 60 x 50 mm (x, y, z), chamfered, with bolt heads on its top and its front. */
export function box() {
  return hard(
    "box",
    [
      [
        "box",
        "stack",
        "form",
        {
          blocks: [
            {
              name: "b",
              outline: { rect: [0.08, 0.05], centre: [0, 0] },
              plane: "top",
              at: 0.03,
              depth: 0.06,
            },
          ],
        },
        [],
      ],
      [
        "bolts",
        "pattern",
        "features",
        {
          on: "box:b.bottom",
          feature: { kind: "boss", outline: { circle: 0.008 }, height: 0.003 },
          layout: {
            type: "row",
            from: [-0.026, 0.019],
            to: [0.026, 0.019],
            count: 3,
          },
        },
        ["box"],
      ],
      [
        "lid",
        "pattern",
        "features",
        {
          on: "box:b.end",
          feature: { kind: "boss", outline: { circle: 0.008 }, height: 0.003 },
          layout: { type: "row", from: [-0.03, 0], to: [0.03, 0], count: 2 },
        },
        ["bolts"],
      ],
      [
        "chf",
        "finish",
        "finish",
        { clamp: true, rules: [{ chamfer: 0.0012, edges: "outer" }] },
        ["lid"],
      ],
    ],
    "chf",
  );
}

/** A tube 24 mm across and 160 mm long along +z with a 12 mm bore at the front end. */
export function tube() {
  return hard(
    "tube",
    [
      [
        "tube",
        "body",
        "form",
        {
          along: "z",
          stations: [
            {
              at: 0,
              name: "a",
              section: { circle: { center: [0, 0], radius: 0.012 } },
            },
            {
              at: 0.16,
              name: "b",
              section: { circle: { center: [0, 0], radius: 0.012 } },
            },
          ],
        },
        [],
      ],
      [
        "bore",
        "pocket",
        "features",
        {
          face: "tube:end_b",
          outline: { circle: 0.012 },
          depth: 0.03,
          symmetry: "none",
          at: [{ rel: "centred_on", face: "tube:end_b" }],
        },
        ["tube"],
      ],
    ],
    "bore",
    0.0001,
    0.06,
  );
}

/** A polymer block 90 x 32 x 40 mm with rounded-off edges (chamfers). */
export function block() {
  return hard(
    "poly",
    [
      [
        "pb",
        "stack",
        "form",
        {
          blocks: [
            {
              name: "b",
              outline: { rect: [0.09, 0.04], centre: [0, 0] },
              plane: "top",
              at: 0.016,
              depth: 0.032,
            },
          ],
        },
        [],
      ],
      [
        "fin",
        "finish",
        "finish",
        { clamp: true, rules: [{ chamfer: 0.002, edges: "outer" }] },
        ["pb"],
      ],
    ],
    "fin",
  );
}

/** A grip-like soft body: a long rounded handle with a palm swell and a flared butt, along y. */
export async function grip(): Promise<{ mesh: RegionMesh }> {
  const lib = await loadMesh();
  const mesh = fieldSolid(lib, {
    op: "grip",
    primitives: [
      {
        kind: "ellipsoid",
        name: "handle",
        center: [0, 0.05, 0],
        radii: [0.015, 0.06, 0.021],
      },
      {
        kind: "ellipsoid",
        name: "swell",
        center: [0, 0.045, -0.006],
        radii: [0.016, 0.03, 0.018],
      },
      {
        kind: "ellipsoid",
        name: "butt",
        center: [0, 0.0, 0.002],
        radii: [0.017, 0.012, 0.024],
      },
    ],
    smoothness: 0.012,
    resolution: 0.0012,
  });
  return { mesh };
}
