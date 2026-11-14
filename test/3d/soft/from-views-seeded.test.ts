// The faceted look on view-driven bodies: a from_views body, a bridge and a whole craft as flat
// facets of irregular triangles (not strips along the stations) between kept creases, sized by a
// stated edge length; seeded faceting of a coarse from_views loft (meshed finer first) works.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildBridge } from "../../../src/core3d/soft/bridge.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { facetBody } from "../../../src/core3d/soft/join.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { craftReferences } from "./viewcraft.ts";
import { CRAFT2 } from "./craft.test.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "seed-")), {
  origin: true,
  v3: true,
});
const hullSpec = {
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "spine" as const },
  creases: [
    {
      name: "shoulder",
      side: { offset_from: "left_hull", by: -0.3 },
      z: [-5.988, 3.89] as [number, number],
    },
  ],
};

/** Median of each triangle's smallest angle, degrees (strips along stations are thin). */
function medianSmallest(m: RegionMesh): number {
  const P = m.positions;
  const T = m.triangles;
  const out: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    const p = [0, 1, 2].map((k) => [
      P[T[t + k] * 3],
      P[T[t + k] * 3 + 1],
      P[T[t + k] * 3 + 2],
    ]);
    let s = 180;
    for (let k = 0; k < 3; k++) {
      const a = p[k];
      const b = p[(k + 1) % 3];
      const c = p[(k + 2) % 3];
      const u = b.map((x, i) => x - a[i]);
      const v = c.map((x, i) => x - a[i]);
      const d =
        (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) /
        (Math.hypot(...u) * Math.hypot(...v) || 1);
      s = Math.min(
        s,
        (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI,
      );
    }
    out.push(s);
  }
  out.sort((a, b) => a - b);
  return out[Math.floor(out.length / 2)];
}

test("seeded faceting of a from_views hull without facets: meshed finer first, valid", async () => {
  const b = buildFromViews("hull", hullSpec, { refs: set.refs });
  const k = await MeshKernel.load();
  const f = facetBody(k, b, { size: 0.6 });
  assert.ok(f.mesh.check?.ok, f.report.join("\n"));
  assert.match(f.report.join("\n"), /meshed finer first for the seeded method/);
});

test("from_views facets seeded: irregular facets, outlines kept, numbers before and after", () => {
  const plain = buildFromViews("hull", hullSpec, { refs: set.refs });
  const b = buildFromViews(
    "hull",
    { ...hullSpec, facets: { method: "seeded", size: 0.5 } },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  const rep = b.report.join("\n");
  assert.match(rep, /facets \(seeded, size 0\.5 m.*closed and valid/);
  assert.match(rep, /facets: top top_hull median [\d.]+ -> [\d.]+ m/);
  // the outlines hold within the tolerance after faceting
  const top = b.views!.checks[0];
  assert.ok(top.within > 0.9, `top ${top.within}`);
  // not strips: the typical triangle is far from thin
  assert.ok(medianSmallest(b.mesh) > 25, `${medianSmallest(b.mesh)}`);
  assert.ok(
    medianSmallest(b.mesh) > medianSmallest(plain.mesh),
    "rounder than the loft",
  );
});

test("a bridge and a whole craft take the seeded look", async () => {
  const hull = buildFromViews("hull", hullSpec, { refs: set.refs });
  const pod = buildFromViews(
    "pod",
    { plan: "top_pod", profile: "left_pod", centre: "own" },
    { refs: set.refs },
  );
  const w = buildBridge(
    "wing",
    {
      plan: "top_wing",
      thickness: "front_wing",
      section: { family: "lens" },
      from: { blend: 0.6 },
      to: { blend: 0.4 },
      clamp: true,
      facets: { method: "seeded", size: 0.4 },
    } as never,
    hull,
    pod,
    { refs: set.refs },
  );
  assert.ok(w.mesh.check?.ok, w.report.join("\n"));
  assert.ok(w.report.some((l) => /^facets \(seeded, size 0\.4 m/.test(l)));
  const set2 = craftReferences(
    fs.mkdtempSync(path.join(os.tmpdir(), "seed2-")),
    { origin: true, v2: true },
  );
  const r = buildCraft(
    "craft",
    { ...CRAFT2, facets: { method: "seeded", size: 0.5 } },
    { refs: set2.refs, kernel: await MeshKernel.load() },
  );
  assert.ok(r.mesh.check?.ok, r.report.join("\n"));
  assert.ok(
    r.report.some((l) => /^craft facets \(seeded, size 0\.5 m/.test(l)),
    r.report.join("\n"),
  );
  assert.ok(r.report.some((l) => /outline numbers joined -> faceted/.test(l)));
});
