// Colour and material on a rails body: the whole body, a band between two rails from station to
// station, the rim, recess and cap of an intake mouth; counted per material, carried through a
// craft's join in the region names, and coloured for a look.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails } from "../../../src/core3d/soft/rails.ts";
import {
  materialCounts,
  materialLook,
  materialOfRegion,
} from "../../../src/core3d/soft/rails-paint.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { hullSpec } from "./railshull.ts";

const painted = () =>
  hullSpec({
    material: "bare_metal",
    materials: {
      cowl: { colour: "#b3262d", roughness: 0.35, metallic: 0.2 },
      dark: { colour: "#2a1414", roughness: 0.8, metallic: 0 },
    },
    paint: [
      { material: "cowl", from: "crease", to: "chine", z: [-2, 2] },
      { material: "cowl", end: "front", part: "rim" },
      { material: "dark", end: "front", part: "recess" },
      { material: "glass", end: "front", part: "cap" },
    ],
    ends: { front: { kind: "flat", inset: 0.08, recess: 0.2 } },
  });

test("bands between rails from station to station and the parts of a mouth, counted per material", () => {
  const b = buildRails("hull", painted());
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const c = materialCounts(b.mesh);
  // the band: strips crease-edge and edge-chine over 4 station rows, two triangles a cell, both
  // halves; the rim and recess rings: 6 strips a side, two triangles each, both halves
  assert.equal(c.get("cowl"), 2 * 4 * 2 * 2 + 6 * 2 * 2);
  assert.equal(c.get("dark"), 6 * 2 * 2);
  assert.ok((c.get("glass") ?? 0) > 0);
  assert.equal(c.get("none") ?? 0, 0);
  const total = b.mesh.triangles.length / 3;
  assert.equal(
    [...c.values()].reduce((a, n) => a + n, 0),
    total,
  );
  // a band region keeps its role: <op>:<rail>-<rail>~<material>
  assert.ok(b.mesh.regions.some((r) => r.name === "hull:crease-edge~cowl"));
  assert.ok(b.mesh.regions.some((r) => r.name === "hull:front~glass"));
  assert.equal(materialOfRegion("hull:crease-edge~cowl"), "cowl");
  assert.equal(materialOfRegion("hull:crease-edge"), null);
  assert.match(
    b.report.join("\n"),
    /materials: bare_metal \d+ triangles, cowl 56 triangles, dark 24 triangles, glass \d+ triangles/,
  );
  // a look: the cowl red, the cap see-through
  const look = materialLook(b.mesh, b.rails.materials);
  const t = b.mesh.region.findIndex(
    (r) => b.mesh.regions[r].name === "hull:crease-edge~cowl",
  );
  assert.ok(look.faceColors[t * 3] > 0.6 && look.faceColors[t * 3 + 1] < 0.25);
  assert.equal(look.regionMaterials["hull:front~glass"], "glass");
});

test("a paint naming a rail the body does not have is refused", () => {
  assert.throws(
    () =>
      buildRails(
        "hull",
        hullSpec({ paint: [{ material: "cowl", from: "crease", to: "nope" }] }),
      ),
    /paint 1 names rail "nope", which is not one of top_centre/,
  );
});

test("materials go through a craft's join in the region names", async () => {
  const k = await MeshKernel.load();
  const r = buildCraft(
    "craft",
    {
      join: true,
      compare: false,
      bodies: [{ name: "hull", kind: "rails", spec: painted() as never }],
    },
    { refs: refsOf(createDoc({ name: "paint" }).doc), kernel: k },
  );
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  const c = materialCounts(r.mesh);
  assert.ok((c.get("cowl") ?? 0) >= 56, [...c.entries()].join(" "));
  assert.ok((c.get("dark") ?? 0) > 0);
  assert.deepEqual(Object.keys(r.craft.materials).sort(), ["cowl", "dark"]);
});
