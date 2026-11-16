// An opening through a shell shows the body inside it: the inner body is not reported buried and
// stays in the mesh, the unwrap and the texels a bake fills. A pocket stated on a face that a
// zone and a window split lands on its piece at the stated place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { cover } from "../../../src/core3d/surface/raster.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { docOf } from "./through-helpers.ts";
import type { S } from "./through-helpers.ts";

const cad = await loadCad();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});

test("a rod inside a shell shows through its opening: not buried, in the mesh, the unwrap and the bake", async () => {
  const steps: S[] = [
    {
      id: "shell",
      kind: "profile",
      inputs: [],
      params: {
        outline: rect(0, -0.02, 0.12, 0.02),
        plane: "left",
        width: 0.036,
        border: { width: 0.004, drop: 0.002, profile: "chamfer" },
        panel: [
          {
            region: {
              below: [
                [-0.03, -0.011],
                [0.13, -0.011],
              ],
            },
            raise: 0.0016,
            edge: { chamfer: [0.0016, 0.0012] },
          },
        ],
      },
    },
    {
      id: "win",
      kind: "opening",
      inputs: ["shell"],
      params: {
        face: "shell:side_left",
        outline: { loop: rect(-0.03, -0.008, 0.03, 0.008) },
        at: [{ rel: "offset_from", point: [0.018, 0, -0.06], by: [0, 0] }],
        depth: "through",
      },
    },
    {
      id: "rod",
      kind: "turned",
      inputs: [],
      params: {
        axis: [
          [0, 0, 0],
          [0, 0, -0.12],
        ],
        stations: [
          { at: 0, r: 0.006 },
          { at: 0.12, r: 0.006 },
        ],
      },
    },
    {
      id: "all",
      kind: "union",
      inputs: ["win", "rod"],
      params: { union: "all" },
    },
  ];
  const r = await new HardBuilder(cad, {}).build(docOf(steps));
  const reply = buildReply(r).join("\n");
  const p = r.results?.get("all");
  assert.ok(p instanceof Part, reply);
  assert.doesNotMatch(reply, /rod[^\n]*buried|buried[^\n]*rod/i, reply);
  const m = partMesh(cad, p);
  const rodTris: number[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (m.regions[m.region[t]!]!.name.startsWith("rod:")) rodTris.push(t);
  assert.ok(rodTris.length > 50, `${rodTris.length} rod triangles`);
  const l = unwrap(m, { density: 3000 });
  assert.ok(
    l.charts.some((c) => m.regions[c.region]!.name.startsWith("rod:")),
    "a chart of the rod",
  );
  const cov = cover(l);
  const rod = new Set(rodTris);
  let texels = 0;
  for (let i = 0; i < cov.tri.length; i++) if (rod.has(cov.tri[i]!)) texels++;
  assert.ok(texels > 1000, `${texels} rod texels`);
});

test("a pocket on a face split by a zone and a window lands on its piece at the stated place", async () => {
  const steps: S[] = [
    {
      id: "plate",
      kind: "profile",
      inputs: [],
      params: {
        outline: rect(0, -0.011, 0.126, 0.017),
        plane: "left",
        width: 0.034,
        panel: [
          {
            region: rect(0.027, -0.008, 0.109, 0.015),
            raise: 0.0012,
            edge: { chamfer: [0.001, 0.0009] },
          },
        ],
      },
    },
    {
      id: "w_p",
      kind: "profile",
      inputs: [],
      params: {
        outline: rect(0.032, -0.02, 0.104, 0.012),
        plane: "left",
        width: 0.1,
        across: "flat",
      },
    },
    { id: "win", kind: "cut", inputs: ["plate", "w_p"], params: {} },
    {
      id: "eject",
      kind: "pocket",
      inputs: ["win"],
      params: {
        face: "plate:side_right",
        outline: { rounded: [0.012, 0.008, 0.002] },
        at: [
          { rel: "offset_from", point: [-0.017, 0.004, -0.014], by: [0, 0] },
        ],
        depth: 0.0025,
        symmetry: "none",
      },
    },
  ];
  const r = await new HardBuilder(cad, {}).build(docOf(steps));
  const reply = buildReply(r).join("\n");
  const p = r.results?.get("eject");
  assert.ok(p instanceof Part, reply);
  const m = partMesh(cad, p);
  const lo = [9, 9, 9],
    hi = [-9, -9, -9];
  for (let t = 0; t < m.region.length; t++) {
    if (!m.regions[m.region[t]!]!.name.startsWith("eject:")) continue;
    for (let j = 0; j < 3; j++) {
      const v = m.triangles[t * 3 + j]!;
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k]!, m.positions[v * 3 + k]!);
        hi[k] = Math.max(hi[k]!, m.positions[v * 3 + k]!);
      }
    }
  }
  assert.ok(hi[0]! > lo[0]!, `no pocket faces; ${reply}`);
  // centred on the stated point within half a millimetre, along and up the face
  assert.ok(Math.abs((lo[1]! + hi[1]!) / 2 - 0.004) < 0.0005, `${lo} ${hi}`);
  assert.ok(Math.abs((lo[2]! + hi[2]!) / 2 + 0.014) < 0.0005, `${lo} ${hi}`);
});
