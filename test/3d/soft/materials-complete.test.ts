// Materials complete: a weld piece takes its body's material, the craft fills what the join left
// without one and counts the rest, a body built inside another's piece stays nameable for a weld,
// and the look draws tinted glass in its tint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  bodySubmesh,
  regionOfBody,
} from "../../../src/core3d/kernel/mesh/submesh.ts";
import { buildSkin, type SkinSpec } from "../../../src/core3d/soft/skin.ts";
import { joinBodies } from "../../../src/core3d/soft/join.ts";
import { fillMaterials } from "../../../src/core3d/soft/craft.ts";
import {
  mainMaterial,
  materialCounts,
  materialLook,
} from "../../../src/core3d/soft/rails-paint.ts";

type V3 = [number, number, number];

function corners(name: string, lo: V3, hi: V3): Record<string, V3> {
  const out: Record<string, V3> = {};
  for (const [zn, z] of [
    ["rear", lo[2]],
    ["front", hi[2]],
  ] as const) {
    out[`${name}_${zn}_top_out`] = [hi[0], hi[1], z];
    out[`${name}_${zn}_low_out`] = [hi[0], lo[1], z];
    out[`${name}_${zn}_top_in`] = [lo[0], hi[1], z];
    out[`${name}_${zn}_low_in`] = [lo[0], lo[1], z];
  }
  return out;
}

/** Rename every region of a body: `<prefix>:<role>~<mat>`. */
function paint(
  b: ReturnType<typeof buildSkin>,
  prefix: string,
  mat: string,
): void {
  b.mesh.regions = b.mesh.regions.map((r) => ({
    ...r,
    name: `${prefix}:${r.name.slice(r.name.indexOf(":") + 1)}~${mat}`,
  }));
}

const hullSpec = {
  sections: [
    { at: 0, shape: "rect", w: 1.2, h: 0.55 },
    { at: 5, shape: "rect", w: 1.2, h: 0.55 },
  ],
  spine: { start: [0, -0.025, -3], dir: [0, 0, 1], length: 5 },
} as unknown as SkinSpec;

const podOf = () => {
  const points = corners("pod", [1.0, -0.35, -2.4], [1.6, 0.15, 0.6]);
  return buildSkin("pod", {
    corners_from: Object.keys(points),
    points,
    mirror: false,
    sections: [],
  } as unknown as SkinSpec);
};

test("a weld piece takes the main material of the body it belongs to", async () => {
  const k = await MeshKernel.load();
  const hull = buildSkin("hull", hullSpec);
  paint(hull, "hull", "painted_metal");
  const pod = podOf();
  paint(pod, "pod", "cowl");
  const j = joinBodies(k, "craft", [
    { name: "hull", body: hull },
    { name: "pod", body: pod, mirror: true, into: "hull", weld: 0.05 },
  ]);
  assert.equal(j.mesh.check?.ok, true, String(j.mesh.check?.message));
  const welds = j.mesh.regions.filter((r) => /weld/.test(r.name));
  assert.ok(welds.length >= 2, j.mesh.regions.map((r) => r.name).join(", "));
  for (const r of welds) assert.match(r.name, /~cowl$/);
  assert.equal(materialCounts(j.mesh).get("none") ?? 0, 0);
  assert.ok(
    j.report.some((l) => /region pod:weld, material cowl/.test(l)),
    j.report.join("\n"),
  );
  const f = fillMaterials(j.mesh);
  assert.equal(f.filled, 0);
  assert.match(f.line, /every triangle has a material/);
});

test("fillMaterials gives a bare region its body's main material and counts bodies with none", () => {
  // two triangles of body a (one painted big, one bare), one of b (bare, no material anywhere)
  const m = makeMesh({
    positions: [
      0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1, 0.1, 0, 1, 0, 0.1, 1, 5, 0, 0, 6, 0,
      0, 5, 1, 0,
    ],
    triangles: [0, 1, 2, 3, 4, 5, 6, 7, 8],
    region: [0, 1, 2],
    regionNames: ["a:side~steel", "a:seam", "b:plate"],
  });
  assert.equal(mainMaterial(m), "steel");
  const f = fillMaterials(m);
  assert.equal(f.filled, 1);
  assert.equal(f.left, 1);
  assert.equal(m.regions[1].name, "a:seam~steel");
  assert.equal(m.regions[2].name, "b:plate");
  assert.match(f.line, /1 triangle/);
  assert.match(f.line, /\bb\b/);
});

test("a body built inside another's piece is welded into by its own name", async () => {
  const k = await MeshKernel.load();
  // one piece "main" holding two bodies' regions: hull:... and deck:...
  const hull = buildSkin("hull", hullSpec);
  hull.mesh.regions = hull.mesh.regions.map((r, i) => ({
    ...r,
    name: `${i % 2 ? "deck" : "hull"}:${r.name.slice(r.name.indexOf(":") + 1)}~painted_metal`,
  }));
  assert.ok(hull.mesh.regions.some((r) => regionOfBody(r.name, "hull")));
  const sub = bodySubmesh(hull.mesh, "hull")!;
  assert.ok(
    sub.region.length > 0 && sub.region.length < hull.mesh.region.length,
  );
  assert.ok(sub.regions.every((r) => regionOfBody(r.name, "hull")));
  assert.equal(bodySubmesh(hull.mesh, "nothing"), null);
  const pod = podOf();
  paint(pod, "pod", "cowl");
  const j = joinBodies(k, "craft", [
    { name: "main", body: hull },
    {
      name: "pod",
      body: pod,
      mirror: true,
      into: "main",
      intoRegions: "hull",
      weld: 0.05,
    },
  ]);
  assert.equal(j.mesh.check?.ok, true, String(j.mesh.check?.message));
  assert.ok(
    j.report.some((l) =>
      /pod into hull \(its triangles in main's piece\)/.test(l),
    ),
    j.report.join("\n"),
  );
  assert.throws(
    () =>
      joinBodies(k, "craft", [
        { name: "main", body: hull },
        {
          name: "pod",
          body: podOf(),
          mirror: true,
          into: "main",
          intoRegions: "nothing",
        },
      ]),
    /to be welded into "nothing" in main's piece, which has no triangles of it/,
  );
});

test("the look draws tinted glass in its tint, untinted glass in its colour", () => {
  const m = makeMesh({
    positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0],
    triangles: [0, 1, 2, 3, 4, 5],
    region: [0, 1],
    regionNames: ["c:pane~smoked", "c:pane2~glass"],
  });
  const look = materialLook(m, {
    smoked: {
      from: "glass",
      glass: { transmission: 0.8, tint: [0.2, 0.4, 0.8] },
    },
  });
  assert.deepEqual(
    [...look.faceColors.slice(0, 3)].map((v) => +v.toFixed(3)),
    [0.2, 0.4, 0.8],
  );
  // the preset glass has no tint: its colour #dfe8ee
  assert.deepEqual(
    [...look.faceColors.slice(3, 6)].map((v) => Math.round(v * 255)),
    [0xdf, 0xe8, 0xee],
  );
  assert.equal(look.regionMaterials["c:pane~smoked"], "glass");
  assert.equal(look.regionMaterials["c:pane2~glass"], "glass");
});
