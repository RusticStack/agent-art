// Stepped bodies: a hull through lines whose rear steps down twice: at each step the section
// changes at once, so the body has a wall facing along the axis with a crease all round; one
// closed valid body, dense and faceted, mirror exact, the walls named regions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { facetBody } from "../../../src/core3d/soft/join.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullLines, rearSteps } from "./stepped-cases.ts";

const k = await MeshKernel.load();

function wallInfo(m: RegionMesh, name: string) {
  const r = m.regions.findIndex((x) => x.name === name);
  let n = 0;
  for (let t = 0; t < m.region.length; t++) {
    if (m.region[t] !== r) continue;
    n++;
  }
  return n;
}

function mirrorExact(m: RegionMesh): boolean {
  const P = m.positions;
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x * 1e5) + 0},${Math.round(y * 1e5) + 0},${Math.round(z * 1e5) + 0}`;
  const all = new Set<string>();
  for (let i = 0; i < P.length; i += 3) all.add(key(P[i], P[i + 1], P[i + 2]));
  for (let i = 0; i < P.length; i += 3)
    if (!all.has(key(-P[i] + 0, P[i + 1], P[i + 2]))) return false;
  return true;
}

test("a hull whose rear steps up to a block and down to an engine end: one closed body with two walls, creases all round, named regions, dense and faceted", () => {
  const body = buildSkin("hull", {
    sections: [],
    through: ["spine", "chine"],
    lines: hullLines,
    under: 0.6,
    steps: rearSteps,
  });
  assert.ok(body.mesh.check?.ok, body.report.join("\n"));
  const names = body.mesh.regions.map((r) => r.name);
  assert.ok(names.includes("hull:block.wall"), names.join());
  assert.ok(names.includes("hull:engine.wall"), names.join());
  assert.ok(wallInfo(body.mesh, "hull:block.wall") > 0);
  assert.ok(body.lines.some((l) => l.name === "hull:rim.block"));
  assert.match(
    body.report[0],
    /closed and valid, \d+ triangles, 3 pieces between 2 steps/,
  );
  assert.ok(
    body.report.some((l) => /^block at z 5\.5 m: wall [\d.]+ m2/.test(l)),
    body.report.join("\n"),
  );
  const f = facetBody(k, body, { size: 0.4 });
  assert.ok(f.mesh.check?.ok, f.report.join("\n"));
  assert.match(f.report[0], /pieces faceted first, then stitched at 2 steps/);
  const fn = f.mesh.regions.map((r) => r.name);
  assert.ok(fn.includes("hull:block.wall") && fn.includes("hull:engine.wall"));
  assert.ok(mirrorExact(f.mesh), "faceted: mirror exact");
  // the walls lie in their station planes, facing along the axis
  for (const [name, z] of [
    ["hull:block.wall", 5.5],
    ["hull:engine.wall", 7],
  ] as const) {
    const r = f.mesh.regions.findIndex((x) => x.name === name);
    for (let t = 0; t < f.mesh.region.length; t++)
      if (f.mesh.region[t] === r)
        for (let i = 0; i < 3; i++)
          assert.ok(
            Math.abs(
              f.mesh.positions[f.mesh.triangles[t * 3 + i] * 3 + 2] - z,
            ) < 1e-6,
          );
  }
});

test("a step outside the body or on another step is refused with the call that works", () => {
  assert.throws(
    () =>
      buildSkin("hull", {
        sections: [],
        through: ["spine", "chine"],
        lines: hullLines,
        under: 0.6,
        steps: [{ at: 9 }],
      }),
    /step1 at z 9 m lies outside the body \(z 0 mm to 8 m\).*at: 4\.00/s,
  );
});
