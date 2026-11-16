// A level-of-detail copy keeps the maps and UVs on fewer triangles and writes a sound glb.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lodCopy } from "../../../src/core3d/backends/lod.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { buildTube } from "../../../src/core3d/soft/tube.ts";

test("a lod copy of a 24-sided tube: about half the triangles, same maps, read back sound", async () => {
  const lib = await loadMesh();
  const mesh = buildTube("pole", {
    path: [
      [0, 0, 0],
      [0, 1, 0],
      [0.2, 2, 0],
      [0.5, 3, 0],
    ],
    radius: [0.3, 0.25, 0.2, 0.15],
    facets: 24,
  }).mesh;
  const layout = unwrap(mesh, { size: 256 });
  const b = bake(mesh, layout, { occlusion: false });
  const maps = compose(
    mesh,
    layout,
    b,
    [],
    {},
    {},
    {
      assign: [{ id: "a", material: { colour: "#806040", roughness: 0.8 } }],
    },
  );
  const full = { mesh, layout, maps };
  const r = lodCopy(lib, full as never, { ratio: 0.5 });
  const T = mesh.triangles.length / 3;
  const nT = r.input.mesh.triangles.length / 3;
  assert.ok(nT < T * 0.75 && nT > T * 0.2, `${T} to ${nT}`);
  assert.match(r.words, /^lod: \d+ to \d+ triangles/);
  const out = writeGlb(r.input as never, { name: "pole_lod1" });
  const back = readGlb(out.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  const whole = writeGlb(full as never, { name: "pole" }).facts;
  assert.equal(back.facts.textures.length, whole.textures.length);
  assert.ok(
    Math.abs(back.facts.box_mm.size[1] - whole.box_mm.size[1]) < 5,
    `height kept: ${back.facts.box_mm.size[1]}`,
  );
});
