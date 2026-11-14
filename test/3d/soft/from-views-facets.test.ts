// Facets on a from_views body that are not strips: stations stay edges only where the surface
// bends or a bump ends, flat bands become one face across stations, thin triangles are named, and
// a bump that raises the section's middle past a corner makes no fold (rows join by name).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { facetBody } from "../../../src/core3d/soft/join.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "fv-facets-")),
  { origin: true },
);
const spec = {
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "spine" as const },
  bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
};

/** Largest angle between the normals of two triangles that share an edge, degrees. */
function worstFold(pos: Float64Array, tri: Uint32Array): number {
  const nrm = (t: number) => {
    const p = [0, 1, 2].map((k) => {
      const v = tri[t * 3 + k] * 3;
      return [pos[v], pos[v + 1], pos[v + 2]];
    });
    const u = p[1].map((x, i) => x - p[0][i]);
    const w = p[2].map((x, i) => x - p[0][i]);
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const L = Math.hypot(n[0], n[1], n[2]) || 1;
    return n.map((x) => x / L);
  };
  const edge = new Map<string, number>();
  let worst = 0;
  for (let t = 0; t < tri.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const a = tri[t * 3 + k];
      const b = tri[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const o = edge.get(key);
      if (o === undefined) edge.set(key, t);
      else {
        const n1 = nrm(t);
        const n2 = nrm(o);
        const d = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
        worst = Math.max(
          worst,
          (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI,
        );
      }
    }
  return worst;
}

test("a bump over a shoulder makes no fold: rows join corner to corner by name", () => {
  const b = buildFromViews("hull", spec, { refs: set.refs });
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  // a fold turns a face over (near 180 degrees); the hull's sharpest real corner is under 120
  const fold = worstFold(b.mesh.positions, b.mesh.triangles);
  assert.ok(fold < 120, `fold ${fold.toFixed(1)} deg`);
});

test("facets: stations dropped where flat, flat bands one face, thin triangles named", async () => {
  const plain = buildFromViews("hull", spec, { refs: set.refs });
  const b = buildFromViews(
    "hull",
    { ...spec, facets: 0.6 },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const line = b.report.find((l) => l.startsWith("facets at size 0.6 m"));
  const m =
    /: (\d+) of (\d+) stations kept as edges.*?, (\d+) of them flat across several stations/.exec(
      line ?? "",
    );
  assert.ok(m, b.report.join("\n"));
  assert.ok(Number(m[1]) < Number(m[2]) / 2, line ?? "");
  assert.ok(Number(m[3]) > 10, line ?? "");
  assert.ok(
    b.mesh.triangles.length < plain.mesh.triangles.length / 2,
    `${b.mesh.triangles.length / 3} vs ${plain.mesh.triangles.length / 3}`,
  );
  assert.ok(
    b.report.some((l) =>
      /triangles under 5 degrees: \d+ inside flat faces/.test(l),
    ),
  );
  // outline numbers hold on the faceted body
  const top = b.report.find((l) => l.startsWith("top top_hull"));
  assert.match(top ?? "", /100 % within/);
  // facet keeps the faces as built
  const k = await MeshKernel.load();
  const f = facetBody(k, b, { size: 0.6 });
  assert.equal(f.mesh.triangles.length, b.mesh.triangles.length);
  assert.match(f.report[0], /kept as built/);
});
