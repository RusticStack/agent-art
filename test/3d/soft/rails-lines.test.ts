// Lines on a rails body: paint edges cut exactly into the cells (a band ending mid-cell, a curved
// edge in plan, a region between two lines, a region inside a closed line), creases that show (a
// crisp fold changes the surface; a crease along a line reaches its angle), engraved grooves and
// raised frames as real geometry with their own regions. Generated hull only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import {
  materialOfRegion,
  valueAt,
} from "../../../src/core3d/soft/rails-paint.ts";
import { renderModel } from "../../../src/core3d/compare/picture-sheet.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec, SECTION, hullRail } from "./railshull.ts";

const P = (m: RegionMesh, v: number): Vec3 => [
  m.positions[v * 3],
  m.positions[v * 3 + 1],
  m.positions[v * 3 + 2],
];
/** Every vertex of the triangles whose material is `mat`. */
const verts = (m: RegionMesh, mat: string): Vec3[] => {
  const out: Vec3[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (materialOfRegion(m.regions[m.region[t]].name) === mat)
      for (let k = 0; k < 3; k++) out.push(P(m, m.triangles[t * 3 + k]));
  return out;
};
const ok = (m: RegionMesh) =>
  assert.ok(m.check?.ok, m.check?.message ?? "no check");

test("a paint band ending mid-cell is cut there: its edge is the stated z, not a cell's", () => {
  const exact = buildRails(
    "hull",
    hullSpec({
      paint: [
        { material: "red", from: "top_centre", to: "crease", z: [-1.5, 2.3] },
      ],
    }),
  );
  ok(exact.mesh);
  const v = verts(exact.mesh, "red");
  const zs = v.map((p) => p[2]);
  assert.ok(Math.abs(Math.min(...zs) + 1.5) < 1e-6, `min z ${Math.min(...zs)}`);
  assert.ok(Math.abs(Math.max(...zs) - 2.3) < 1e-6, `max z ${Math.max(...zs)}`);
  // the edge is straight: every red vertex at the ends lies on the plane, across the band
  const onEnd = v.filter((p) => Math.abs(p[2] - 2.3) < 1e-6);
  assert.ok(new Set(onEnd.map((p) => p[0].toFixed(4))).size >= 3);
  assert.match(exact.report.join("\n"), /paint edges exact: 1 paint cut/);
  // "edge": "cells" keeps the whole cells (stations -1 and 2), as before
  const cells = buildRails(
    "hull",
    hullSpec({
      paint: [
        {
          material: "red",
          from: "top_centre",
          to: "crease",
          z: [-1.5, 2.3],
          edge: "cells",
        },
      ],
    }),
  );
  const cz = verts(cells.mesh, "red").map((p) => p[2]);
  assert.equal(Math.min(...cz), -1);
  assert.equal(Math.max(...cz), 2);
  assert.equal(
    cells.mesh.triangles.length,
    buildRails("hull", hullSpec()).mesh.triangles.length,
  );
  // the pieces keep their cells' regions
  assert.ok(
    exact.mesh.regions.every((r) =>
      /^hull:[a-z_]+-[a-z_]+(~red)?$|^hull:(front|rear)/.test(r.name),
    ),
    exact.mesh.regions.map((r) => r.name).join(", "),
  );
});

test("a paint edge follows a curve in plan, read at |x| on a mirrored body", () => {
  const line: [number, number][] = [
    [0, 1.2],
    [0.4, 0.8],
    [0.8, 0.1],
  ];
  const b = buildRails(
    "hull",
    hullSpec({
      paint: [
        { material: "red", from: "top_centre", to: "edge", z: [-3.5, line] },
      ],
    }),
  );
  ok(b.mesh);
  const v = verts(b.mesh, "red");
  for (const p of v)
    assert.ok(
      p[2] <= valueAt(line, Math.abs(p[0])) + 1e-6,
      `red vertex past the line at ${p.map((x) => x.toFixed(3))}`,
    );
  // vertices on the line itself on both sides, at several places across
  const on = v.filter(
    (p) => Math.abs(p[2] - valueAt(line, Math.abs(p[0]))) < 1e-5,
  );
  assert.ok(on.filter((p) => p[0] > 0.05).length >= 4);
  assert.ok(on.filter((p) => p[0] < -0.05).length >= 4);
});

test("a region between two lines, and inside a closed line seen from above", () => {
  const a: [number, number][] = [
    [0, -2],
    [0.6, -1.4],
  ];
  const c: [number, number][] = [
    [0, -0.5],
    [0.6, 0.3],
  ];
  const b = buildRails(
    "hull",
    hullSpec({
      paint: [
        { material: "red", from: "top_centre", to: "edge", z: [a, c] },
        {
          material: "dark",
          inside: [
            [0.15, 1.2],
            [0.45, 1.2],
            [0.45, 2.4],
            [0.15, 2.4],
          ],
        },
      ],
    }),
  );
  ok(b.mesh);
  for (const p of verts(b.mesh, "red")) {
    const x = Math.abs(p[0]);
    assert.ok(p[2] >= valueAt(a, x) - 1e-6 && p[2] <= valueAt(c, x) + 1e-6);
  }
  const d = verts(b.mesh, "dark");
  assert.ok(d.length > 0);
  for (const p of d) {
    assert.ok(Math.abs(p[0]) >= 0.15 - 1e-4 && Math.abs(p[0]) <= 0.45 + 1e-4);
    assert.ok(p[2] >= 1.2 - 1e-4 && p[2] <= 2.4 + 1e-4);
    assert.ok(p[1] > 0, "only the faces turned to the view above");
  }
});

/** The hull with one rail's fold stated. */
const folded = (fold: "soft" | "crisp" | "sharp"): RailsSpec =>
  hullSpec({
    rails: SECTION.map(([n, x, y]) =>
      n === "shoulder" ? { ...hullRail(n, x, y), fold } : hullRail(n, x, y),
    ),
  });

test("a crisp fold changes the surface (soft and crisp no longer render the same) and says the angle reached", () => {
  const soft = buildRails("hull", folded("soft"));
  const crisp = buildRails("hull", folded("crisp"));
  ok(crisp.mesh);
  // why they were the same: a fold flag only marks edges; every render is faceted per face, so
  // a crisp fold must be geometry: two narrow facets beside the rail, the rail lifted
  assert.notEqual(soft.mesh.positions.length, crisp.mesh.positions.length);
  const text = crisp.report.join("\n");
  assert.match(
    text,
    /crease on rail shoulder: 0\.03 m across; rails added shoulder_crease1, shoulder_crease1_b; fold reached across the section at the rail 20 to 20 deg \(asked 20\)/,
  );
  // the fold in the mesh along the rail: about 20 deg (it was 14 deg as built)
  assert.match(text, /shoulder (1[89]|2[01])\.\d \/ (1[89]|2[01])\.\d/);
  const cam = {
    view: "top",
    mpp: 0.006,
    origin: [300, 400],
  };
  const img = (m: RegionMesh) =>
    renderModel(m, { camera: cam as never, width: 600, height: 800 }).raster
      .data;
  const a = img(soft.mesh);
  const c = img(crisp.mesh);
  let differ = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== c[i]) differ++;
  assert.ok(differ > 100, `${differ} channels differ`);
});

test("an unknown fold is refused, naming the three", () => {
  assert.throws(
    () => buildRails("hull", folded("bent" as never)),
    /fold "bent", not one of sharp, soft, crisp/,
  );
});

test("a crease along a line reaches about its angle; a valley crease sinks", () => {
  const b = buildRails(
    "hull",
    hullSpec({
      creases: [
        {
          name: "c",
          line: [
            [0.55, -3],
            [0.6, 0],
            [0.55, 3],
          ],
          angle: 25,
        },
        {
          name: "v",
          rail: "chine",
          angle: 15,
          valley: true,
          from: -2,
          to: 2,
        },
      ],
    }),
  );
  ok(b.mesh);
  const text = b.report.join("\n");
  const m = text.match(
    /crease c: .* fold reached across it ([\d.]+) to ([\d.]+) deg \(median ([\d.]+), asked 25\)/,
  );
  assert.ok(m, text);
  assert.ok(Math.abs(Number(m![3]) - 25) < 4, m![0]);
  assert.match(
    text,
    /crease on rail chine: 0\.03 m across from z -2 to 2; rails added chine_crease1, chine_crease1_b; fold reached across the section at the rail 15 to 15 deg/,
  );
  assert.ok(b.mesh.regions.some((r) => r.name === "hull:crease.c"));
});

test("an engraved groove round a closed line (a hatch) is two walls and a floor in its own region", () => {
  const plain = buildRails("hull", hullSpec());
  const b = buildRails(
    "hull",
    hullSpec({
      grooves: [
        {
          name: "hatch",
          line: [
            [-0.3, -2.5],
            [0.3, -2.5],
            [0.3, -1.5],
            [-0.3, -1.5],
          ],
          closed: true,
          width: 0.03,
          depth: 0.01,
          material: "dark",
        },
      ],
    }),
  );
  ok(b.mesh);
  const g = b.mesh.regions.findIndex(
    (r) => r.name === "hull:groove.hatch~dark",
  );
  assert.ok(g >= 0);
  // its floor lies about 0.01 m under the surface (railshull.ts: the top from top_centre at y 0.5
  // to shoulder at x 0.4, y 0.45, scaled by f(z) across and g(z) up)
  const surf = (x: number, z: number) => {
    const f = 1 - 0.5 * (z / 5) ** 2;
    const g = 1 - 0.4 * (z / 6) ** 2;
    return g * (0.5 - (0.05 * (Math.abs(x) / f)) / 0.4);
  };
  const depth = Math.max(
    ...verts(b.mesh, "dark")
      .filter((p) => Math.abs(p[0]) < 0.35)
      .map((p) => surf(p[0], p[2]) - p[1]),
  );
  assert.ok(depth > 0.009 && depth < 0.0115, `${depth}`);
  assert.match(
    b.report.join("\n"),
    /groove hatch: 0\.03 m wide, 0\.01 m deep in 3 facets \(walls and a floor\), along a closed line of 4 points seen from the top/,
  );
  assert.ok(b.mesh.triangles.length > plain.mesh.triangles.length);
});

test("a raised frame on a rail stands its height proud over its stretch only", () => {
  const b = buildRails(
    "hull",
    hullSpec({
      frames: [
        {
          rail: "crease",
          width: 0.06,
          height: 0.03,
          from: -2,
          to: 1,
          material: "dark",
        },
      ],
    }),
  );
  ok(b.mesh);
  const text = b.report.join("\n");
  assert.match(
    text,
    /frame on rail crease: 0\.06 m wide on top, 0\.03 m proud from z -2 to 1; rails added crease_frame2, crease_frame1, crease_frame1_b, crease_frame2_b/,
  );
  const plain = buildRails("hull", hullSpec());
  // at z 0 the crease rail stands 0.03 m off where it was; at z 3 it has not moved
  const at = (m: typeof b, z: number) => m.rails.at("crease", z)!;
  const d0 = Math.hypot(...[0, 1].map((k) => at(b, 0)[k] - at(plain, 0)[k]));
  const d3 = Math.hypot(...[0, 1].map((k) => at(b, 3)[k] - at(plain, 3)[k]));
  assert.ok(Math.abs(d0 - 0.03) < 1e-6, `${d0}`);
  assert.ok(d3 < 1e-9);
});

test("a line that misses the body's faces is refused with the view's coordinates", () => {
  assert.throws(
    () =>
      buildRails(
        "hull",
        hullSpec({
          grooves: [
            {
              name: "far",
              line: [
                [5, 9],
                [6, 9],
              ],
            },
          ],
        }),
      ),
    /groove far does not cross hull's faces turned to the top view/,
  );
});
