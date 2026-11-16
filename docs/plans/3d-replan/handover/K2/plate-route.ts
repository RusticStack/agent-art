// K2 route trial (not product code): the 3D toolset's surface layers stated on a flat plate, the
// plate's top face cut out of the atlas as a tile, then laid 3 x 3 to see whether it tiles.
// Every texel comes from `compose`; this script only builds the plate, crops and assembles.
//
//   AGENT_ART_HOME=<home> node docs/plans/3d-replan/handover/K2/plate-route.ts <out dir> [planks|giant_bark]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodePNG, encodePNG } from "../../../../../src/base/png.js";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/geometry.ts";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../../../src/core3d/surface/unwrap.ts";
import { hardDoc } from "../../../../../test/3d/surface/solids.ts";

const out = process.argv[2] ?? "evidence/K2";
const only = process.argv.slice(3);
mkdirSync(out, { recursive: true });

/** The stated stacks, one per material (as an agent would write them). */
const TRIALS: Record<string, { tile: number; layers: object[] }> = {
  planks: {
    tile: 2,
    layers: [
      {
        id: "wood",
        kind: "wood",
        wood: {
          species: "weathered_grey",
          grain: { direction: [1, 0, 0], ring_mm: 6, warp: 0.8 },
          knots: { count: 4, size_mm: 30 },
          pores: { depth_mm: 0.4, size_mm: 2 },
          chips: { amount: 0.3, size_mm: 20 },
          dents: { amount: 0.3 },
          seed: 4,
        },
      },
      {
        id: "dirt",
        kind: "deposit",
        deposit: { dust: { amount: 0.3, colour: "#5a5040" } },
      },
    ],
  },
  giant_bark: {
    tile: 3,
    layers: [
      {
        id: "wood",
        kind: "wood",
        wood: {
          species: "oiled_dark",
          early: "#7a3f28",
          late: "#3e1d12",
          grain: { direction: [0, 0, 1], ring_mm: 20, warp: 1 },
          pores: { depth_mm: 1, size_mm: 5 },
          roughness: 0.85,
          seed: 7,
        },
      },
    ],
  },
};

const cad = await loadCad();
for (const [name, t] of Object.entries(TRIALS)) {
  if (only.length && !only.includes(name)) continue;
  const t0 = performance.now();
  const doc = hardDoc(name, [
    [
      "plate",
      "stack",
      "form",
      {
        blocks: [
          {
            name: "p",
            outline: { rect: [t.tile, t.tile], centre: [0, 0] },
            plane: "top",
            at: 0,
            depth: 0.02,
          },
        ],
      },
      [],
    ],
  ] as never);
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  if (!r.ok) throw new Error(`${name}: ${r.error?.message}`);
  const mesh = partMesh(cad, r.results.get("plate") as Part, 0.001, 0.3);
  rb.dispose();
  const layout = unwrap(mesh, { size: 2048 });
  const b = bake(mesh, layout, { occlusion: { rays: 8 } });
  const f = compose(mesh, layout, b, t.layers as LayerSpec[], {}, {}, {});
  console.log(
    `${name}: ${((performance.now() - t0) / 1000).toFixed(1)} s; ${f.effects?.join(" | ")}; lost ${JSON.stringify(f.lost)}`,
  );
  // the face looking +y (the widest one): its texel box in the atlas
  const P = mesh.positions,
    T = mesh.triangles;
  let best = -1,
    bestA = 0;
  const S = layout.size;
  const faces = new Map<number, number[]>();
  for (let i = 0; i < T.length / 3; i++) {
    const a = T[i * 3],
      bb = T[i * 3 + 1],
      c = T[i * 3 + 2];
    const ux = P[bb * 3] - P[a * 3],
      uy = P[bb * 3 + 1] - P[a * 3 + 1],
      uz = P[bb * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3],
      vy = P[c * 3 + 1] - P[a * 3 + 1],
      vz = P[c * 3 + 2] - P[a * 3 + 2];
    const ny = uz * vx - ux * vz;
    const len = Math.hypot(uy * vz - uz * vy, ny, ux * vy - uy * vx);
    if (ny / len < 0.99) continue;
    const reg = mesh.region[i];
    (faces.get(reg) ?? faces.set(reg, []).get(reg)!).push(i);
    if (len > bestA) {
      bestA = len;
      best = reg;
    }
  }
  let x0 = S,
    y0 = S,
    x1 = 0,
    y1 = 0;
  for (const i of faces.get(best) ?? [])
    for (let k = 0; k < 3; k++) {
      const u = layout.uv[i * 6 + k * 2] * S,
        v = layout.uv[i * 6 + k * 2 + 1] * S;
      x0 = Math.min(x0, u);
      y0 = Math.min(y0, v);
      x1 = Math.max(x1, u);
      y1 = Math.max(y1, v);
    }
  const X0 = Math.ceil(x0),
    Y0 = Math.ceil(y0),
    W = Math.floor(x1) - X0,
    H = Math.floor(y1) - Y0;
  const crop = (src: Uint8ClampedArray) => {
    const o = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++)
      o.set(
        src.subarray(((Y0 + y) * S + X0) * 4, ((Y0 + y) * S + X0 + W) * 4),
        y * W * 4,
      );
    return o;
  };
  const tile3 = (src: Uint8ClampedArray) => {
    const o = new Uint8ClampedArray(W * 3 * H * 3 * 4);
    for (let j = 0; j < 3; j++)
      for (let y = 0; y < H; y++)
        for (let i = 0; i < 3; i++)
          o.set(
            src.subarray(y * W * 4, (y + 1) * W * 4),
            ((j * H + y) * W * 3 + i * W) * 4,
          );
    return encodePNG(W * 3, H * 3, o);
  };
  const c = crop(f.baseColor);
  writeFileSync(join(out, `${name}-plate_c.png`), encodePNG(W, H, c));
  writeFileSync(join(out, `${name}-plate-3x3_c.png`), tile3(c));
  if (f.normal) {
    const n = crop(f.normal);
    writeFileSync(join(out, `${name}-plate_n.png`), encodePNG(W, H, n));
    writeFileSync(join(out, `${name}-plate-3x3_n.png`), tile3(n));
  }
  console.log(
    `${name}: top face ${W} x ${H} texels of ${S} (${(((W * H) / (S * S)) * 100).toFixed(0)} % of the atlas)`,
  );
  void decodePNG;
}
process.exit(0);
