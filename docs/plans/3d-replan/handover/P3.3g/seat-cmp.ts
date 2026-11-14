// The seated foot before (P3.3f's seat, kept here as seat-old.ts) and after (T10): the depth of the
// sole's corners inside 0.5 m panels, least and most. Run: node .../P3.3g/seat-cmp.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RayGrid } from "../../../../../src/core3d/kernel/mesh/raygrid.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { seatInto } from "../../../../../src/core3d/soft/seat.ts";
import {
  planformReferences,
  planformSpec,
} from "../../../../../test/3d/soft/planformcraft.ts";
import { seatInto as seatOld } from "./seat-old.ts";

const set = planformReferences(fs.mkdtempSync(path.join(os.tmpdir(), "sc-")));
const host = buildPlanform("body", planformSpec({ size: 0.5 }) as never, {
  refs: set.refs,
});
const smooth = (x: number, z: number) => host.planform.heights(x, z).top;
const grid = new RayGrid(host.mesh, [0, -1, 0]);

function block(
  x: number[],
  z: number[],
  sole: (x: number, z: number) => number,
  top: number,
  n = 8,
): RegionMesh {
  const pos: number[] = [];
  const id = (i: number, j: number, up: number) =>
    up * (n + 1) * (n + 1) + i * (n + 1) + j;
  for (const up of [0, 1])
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= n; j++) {
        const px = x[0] + ((x[1] - x[0]) * i) / n;
        const pz = z[0] + ((z[1] - z[0]) * j) / n;
        pos.push(px, up ? top : sole(px, pz), pz);
      }
  const tri: number[] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      tri.push(id(i, j, 0), id(i + 1, j, 0), id(i + 1, j + 1, 0));
      tri.push(id(i, j, 0), id(i + 1, j + 1, 0), id(i, j + 1, 0));
      tri.push(id(i, j, 1), id(i + 1, j + 1, 1), id(i + 1, j, 1));
      tri.push(id(i, j, 1), id(i, j + 1, 1), id(i + 1, j + 1, 1));
    }
  const ring: [number, number][] = [];
  for (let i = 0; i < n; i++) ring.push([i, 0]);
  for (let j = 0; j < n; j++) ring.push([n, j]);
  for (let i = n; i > 0; i--) ring.push([i, n]);
  for (let j = n; j > 0; j--) ring.push([0, j]);
  for (let k = 0; k < ring.length; k++) {
    const [i0, j0] = ring[k];
    const [i1, j1] = ring[(k + 1) % ring.length];
    tri.push(id(i0, j0, 0), id(i1, j1, 1), id(i1, j1, 0));
    tri.push(id(i0, j0, 0), id(i0, j0, 1), id(i1, j1, 1));
  }
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri),
    region: new Uint32Array(tri.length / 3),
    regions: [{ name: "b:all", op: "b" }],
    hardEdges: new Uint32Array(0),
  };
}
const depth = (m: RegionMesh, n: number) => {
  const d: number[] = [];
  for (let i = 0; i < n; i++) {
    const P = m.positions;
    const h = grid.height([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    if (h !== null) d.push(-h);
  }
  const r = (v: number) => Math.round(v * 10000) / 10;
  return `${r(Math.min(...d))} to ${r(Math.max(...d))} mm`;
};
let hi = -Infinity;
for (let i = 0; i <= 8; i++)
  for (let j = 0; j <= 8; j++)
    hi = Math.max(
      hi,
      10 - grid.height([1.35 + (0.4 * i) / 8, 10, -1.9 + (0.8 * j) / 8])!,
    );
const cases: [string, () => RegionMesh, object][] = [
  [
    "box sole on the smooth skin + 3 mm",
    () => block([0.22, 0.62], [-2.4, -1.4], (x, z) => smooth(x, z) + 0.003, 0.9),
    {},
  ],
  [
    "flat sole over the wing curving away (reach 0.12)",
    () => block([1.35, 1.75], [-1.9, -1.1], () => hi + 0.003, hi + 0.3),
    { reach: 0.12 },
  ],
];
for (const [label, make, o] of cases) {
  const a = make();
  const b = make();
  const before = depth(a, 81);
  const ro = seatOld("b", a, "body", host.mesh, o);
  const rn = seatInto("b", b, "body", host.mesh, o);
  console.log(
    `${label}: before ${before}; P3.3f seat ${depth(a, 81)} (ok ${ro.ok}); P3.3g seat ${depth(b, 81)} (ok ${rn.ok})`,
  );
}
