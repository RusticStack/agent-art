// Joins that hold when faceted: bodies that only just touch as stated stay joined after faceting
// (a weld the tool computes when facets pull them apart), and stated welds facet with the weld
// piece as part of its body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import { components } from "../../../src/core3d/kernel/mesh/validity.ts";

const k = await MeshKernel.load();

const hull = () =>
  buildSkin("hull", {
    sections: [
      { at: 0, shape: "ellipse", w: 1.2, h: 0.8 },
      { at: 6, shape: "ellipse", w: 1.2, h: 0.8 },
    ],
    spine: { start: [0, 0, -3], dir: [0, 0, 1], length: 6 },
    ends: { start: "flat", end: { kind: "point", length: 1.2 } },
  } as unknown as SkinSpec);

/** A plate whose root lies 1 cm inside the hull's side, a pod 1 cm over the plate's tip, a canopy 1 cm into the hull's top. */
function justTouching() {
  const wing = buildSkin("wing", {
    plate: {
      outline: [
        [0.59, 0, -1.5],
        [2.5, 0, -1.2],
        [2.5, 0, 0.2],
        [0.59, 0, 0.5],
      ],
      thickness: 0.12,
      edge: { taper: 0.15 },
    },
    sections: [],
  } as unknown as SkinSpec);
  const pod = buildSkin("pod", {
    sections: [
      { at: 0, w: 0.4, h: 0.4 },
      { at: 2, w: 0.4, h: 0.4 },
    ],
    spine: { start: [2.69, 0, -1.6], dir: [0, 0, 1], length: 2 },
  } as unknown as SkinSpec);
  const canopy = buildSkin("canopy", {
    sections: [
      { at: 0, shape: "ellipse", w: 0.5, h: 0.5 },
      { at: 1.5, shape: "ellipse", w: 0.5, h: 0.5 },
    ],
    spine: { start: [0, 0.39 + 0.25, 0], dir: [0, 0, 1], length: 1.5 },
    ends: { start: "dome", end: "dome" },
  } as unknown as SkinSpec);
  return { wing, pod, canopy };
}

test("plate on hull, pod on plate end, canopy on hull, each only just touching: joined, then faceted, one valid piece", () => {
  const { wing, pod, canopy } = justTouching();
  const j = joinBodies(k, "craft", [
    { name: "hull", body: hull() },
    { name: "wing", body: wing, mirror: true },
    { name: "pod", body: pod, mirror: true },
    { name: "canopy", body: canopy },
  ]);
  assert.equal(j.mesh.check?.ok, true, String(j.mesh.check?.message));
  for (const size of [0.25, 0.5, 0.9]) {
    const f = facetBody(k, j, { size });
    assert.equal(
      f.mesh.check?.ok,
      true,
      `size ${size}: ${f.mesh.check?.message}`,
    );
    const comp = components(f.mesh);
    assert.equal(new Set(comp).size, 1, `size ${size}: pieces`);
    const contact = f.report.filter((l) => l.startsWith("contact:"));
    console.log(
      `size ${size}: ${f.mesh.triangles.length / 3} triangles; ${contact.join(" ") || "contact kept by the facets"}`,
    );
    for (const l of contact)
      assert.match(
        l,
        /welded into \w+ [\d.]+ (mm|m) deep \(the weld piece is part of \w+\)/,
      );
  }
});

test("a plate whose tip lies inside a finely meshed pod is found touching it (gap 0), not apart", async () => {
  const { closestBetween } = await import("../../../src/core3d/soft/weld.ts");
  const { insideMesh } = await import("../../../src/core3d/soft/join.ts");
  const wing = buildSkin("wing", {
    plate: {
      outline: [
        [0.3, 0, -1.5],
        [1.45, 0, -1.3],
        [1.45, 0, 0.1],
        [0.3, 0, 0.3],
      ],
      thickness: 0.1,
    },
    sections: [],
  } as unknown as SkinSpec);
  const pod = buildSkin("pod", {
    sections: [
      { at: 0, w: 0.6, h: 0.5 },
      { at: 3, w: 0.6, h: 0.5 },
    ],
    spine: { start: [1.6, 0, -2], dir: [0, 0, 1], length: 3 },
    detail: 0.02,
  } as unknown as SkinSpec);
  const c = closestBetween(wing.mesh, pod.mesh, insideMesh);
  assert.equal(c.gap, 0, JSON.stringify(c));
});

test("a stated weld facets: the weld piece is part of its body (regions pod:left.weld, pod:right.weld)", () => {
  const pod = buildSkin("pod", {
    sections: [
      { at: 0, shape: "ellipse", w: 0.4, h: 0.4 },
      { at: 2, shape: "ellipse", w: 0.4, h: 0.4 },
    ],
    spine: { start: [1.0, 0, -1.6], dir: [0, 0, 1], length: 2 },
  } as unknown as SkinSpec);
  const j = joinBodies(k, "craft", [
    { name: "hull", body: hull() },
    { name: "pod", body: pod, mirror: true, into: "hull", weld: 0.05 },
  ]);
  assert.equal(j.mesh.check?.ok, true);
  const names = j.mesh.regions.map((r) => r.name);
  assert.ok(
    names.includes("pod:left.weld") && names.includes("pod:right.weld"),
    names.join(", "),
  );
  assert.ok(
    j.report.some((l) =>
      /the weld piece is part of pod: region pod:weld/.test(l),
    ),
  );
  // no seam between a body and its own weld piece
  assert.ok(
    !j.lines.some((l) => /seam\.pod\.pod_weld|seam\.pod_weld/.test(l.name)),
    j.lines.map((l) => l.name).join(", "),
  );
  const f = facetBody(k, j, { size: 0.4 });
  assert.equal(f.mesh.check?.ok, true, String(f.mesh.check?.message));
  assert.equal(new Set(components(f.mesh)).size, 1);
  assert.ok(f.mesh.regions.some((r) => r.name === "pod:left.weld"));
});
