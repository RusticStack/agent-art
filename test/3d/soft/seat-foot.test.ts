// A seated body's foot follows the host's panels as built (T10): its corners go to the host's skin
// as built, `overlap` inside, not each pushed by the most its triangles need (a jagged foot). On a
// panel skin of size 0.5 m (facets up to 0.042 m off the smooth skin), with a box pod, a round pod
// and a flat foot over a skin curving away under it (a hollow under its sides).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RayGrid } from "../../../src/core3d/kernel/mesh/raygrid.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { seatInto } from "../../../src/core3d/soft/seat.ts";
import { planformReferences, planformSpec } from "./planformcraft.ts";

const set = planformReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "seat-foot-")),
);

const mesh = (pos: number[], tri: number[], name: string): RegionMesh => ({
  positions: Float64Array.from(pos),
  triangles: Uint32Array.from(tri),
  region: new Uint32Array(tri.length / 3),
  regions: [{ name: `${name}:all`, op: name }],
  hardEdges: new Uint32Array(0),
});

/** A block on a grid: its sole at `sole(x, z)`, its top flat at `top`, n by n panels. */
export function gridBlock(
  x: [number, number],
  z: [number, number],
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
      // sole looking down, top looking up
      tri.push(id(i, j, 0), id(i + 1, j, 0), id(i + 1, j + 1, 0));
      tri.push(id(i, j, 0), id(i + 1, j + 1, 0), id(i, j + 1, 0));
      tri.push(id(i, j, 1), id(i + 1, j + 1, 1), id(i + 1, j, 1));
      tri.push(id(i, j, 1), id(i, j + 1, 1), id(i + 1, j + 1, 1));
    }
  // the sides: the grid's edge, sole to top, walls looking out
  const ring: [number, number][] = [];
  for (let i = 0; i < n; i++) ring.push([i, 0]);
  for (let j = 0; j < n; j++) ring.push([n, j]);
  for (let i = n; i > 0; i--) ring.push([i, n]);
  for (let j = n; j > 0; j--) ring.push([0, j]);
  for (let k = 0; k < ring.length; k++) {
    const [i0, j0] = ring[k];
    const [i1, j1] = ring[(k + 1) % ring.length];
    const a = id(i0, j0, 0);
    const b = id(i1, j1, 0);
    tri.push(a, id(i1, j1, 1), b);
    tri.push(a, id(i0, j0, 1), id(i1, j1, 1));
  }
  return mesh(pos, tri, "block");
}

/** A round pod along z: rings of `m` points, radius r, its lowest line at `low(z)`, capped. */
function roundPod(
  cx: number,
  z: [number, number],
  r: number,
  low: (z: number) => number,
  m = 16,
  rings = 9,
): RegionMesh {
  const pos: number[] = [];
  for (let k = 0; k < rings; k++) {
    const pz = z[0] + ((z[1] - z[0]) * k) / (rings - 1);
    const cy = low(pz) + r;
    for (let i = 0; i < m; i++) {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / m;
      pos.push(cx + r * Math.cos(a), cy + r * Math.sin(a), pz);
    }
  }
  const c0 = pos.length / 3;
  pos.push(cx, low(z[0]) + r, z[0]);
  pos.push(cx, low(z[1]) + r, z[1]);
  const tri: number[] = [];
  for (let k = 0; k + 1 < rings; k++)
    for (let i = 0; i < m; i++) {
      const a = k * m + i;
      const b = k * m + ((i + 1) % m);
      tri.push(a, b, b + m, a, b + m, a + m);
    }
  for (let i = 0; i < m; i++) {
    tri.push(c0, (i + 1) % m, i);
    tri.push(c0 + 1, (rings - 1) * m + i, (rings - 1) * m + ((i + 1) % m));
  }
  return mesh(pos, tri, "pod");
}

const host = buildPlanform("body", planformSpec({ size: 0.5 }) as never, {
  refs: set.refs,
});
const smooth = (x: number, z: number) => host.planform.heights(x, z).top;
const grid = new RayGrid(host.mesh, [0, -1, 0]);

/** The depth inside the host at each sole corner over it (sole: lowest corners of the body). */
function depths(m: RegionMesh, sole: (i: number) => boolean) {
  const P = m.positions;
  const d: number[] = [];
  for (let i = 0; i < P.length / 3; i++) {
    if (!sole(i)) continue;
    const h = grid.height([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
    if (h !== null) d.push(-h);
  }
  return { least: Math.min(...d), most: Math.max(...d), n: d.length };
}

test("a box pod on 0.5 m panels: its sole goes to the panels as built, every corner 20 mm in", () => {
  assert.ok(host.mesh.check?.ok, host.report[0]);
  // the sole on the smooth skin, 3 mm over it: the facets stand up to 0.04 m under or over it
  const b = gridBlock(
    [0.22, 0.62],
    [-2.4, -1.4],
    (x, z) => smooth(x, z) + 0.003,
    0.9,
  );
  const n = 81;
  const before = depths(b, (i) => i < n);
  const r = seatInto("box", b, "body", host.mesh, {});
  assert.ok(r.ok, r.words);
  const after = depths(b, (i) => i < n);
  assert.ok(after.n === n, `${after.n} corners over the host`);
  assert.ok(after.least >= 0.0199, `${JSON.stringify(after)} ${r.words}`);
  // the foot follows the panels: every corner within 5 mm of the same depth
  assert.ok(
    after.most - after.least < 0.005,
    `before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`,
  );
  assert.match(r.words, /now inside body by at least/);
});

test("a round pod on 0.5 m panels: its lowest line goes in, its flanks stay round", () => {
  const z: [number, number] = [-2.4, -1.2];
  const low = (pz: number) => smooth(0.42, pz) + 0.004;
  const p = roundPod(0.42, z, 0.12, low);
  const P0 = Float64Array.from(p.positions);
  const r = seatInto("pod", p, "body", host.mesh, {});
  assert.ok(r.ok, r.words);
  // the lowest line (i = 0 of every ring) is inside by 20 mm or a little more, all alike
  const lowest = (i: number) => i < 16 * 9 && i % 16 === 0;
  const after = depths(p, lowest);
  assert.ok(after.least >= 0.0199, JSON.stringify(after));
  assert.ok(after.most - after.least < 0.005, JSON.stringify(after));
  // the flanks over a quarter round up are where they were (no skirt pulled onto the host)
  for (let i = 0; i < 16 * 9; i++) {
    const k = i % 16;
    if (k < 4 || k > 12) continue;
    assert.ok(
      Math.abs(p.positions[i * 3 + 1] - P0[i * 3 + 1]) < 1e-9,
      `flank corner ${i} moved`,
    );
  }
});

test("a flat foot over a skin curving away under it: its corners follow the skin, no spike", () => {
  // the foot flat at the skin's highest point under it plus 3 mm: its sides stand over the hull
  // curving down by up to a few centimetres (a hollow under the foot as the foot sees it)
  const x: [number, number] = [1.35, 1.75];
  const z: [number, number] = [-1.9, -1.1];
  let hi = -Infinity;
  for (let i = 0; i <= 8; i++)
    for (let j = 0; j <= 8; j++)
      hi = Math.max(
        hi,
        -grid.height([
          x[0] + ((x[1] - x[0]) * i) / 8,
          10,
          z[0] + ((z[1] - z[0]) * j) / 8,
        ])! + 10,
      );
  const b = gridBlock(x, z, () => hi + 0.003, hi + 0.3);
  const n = 81;
  const before = depths(b, (i) => i < n);
  const r = seatInto("flat", b, "body", host.mesh, { reach: 0.12 });
  assert.ok(r.ok, r.words);
  const after = depths(b, (i) => i < n);
  // every corner (standing off by up to 0.1 m: within the stated reach) is in by 20 mm, alike
  assert.ok(-before.least < 0.12, JSON.stringify(before));
  assert.ok(after.least >= 0.0199, JSON.stringify(after));
  assert.ok(
    after.most - after.least < 0.005,
    `before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`,
  );
});
