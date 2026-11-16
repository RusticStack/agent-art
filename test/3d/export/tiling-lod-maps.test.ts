// Export additions for nature assets: tiling UVs in metres beside the atlas, a level-of-detail
// copy with its own smaller maps, and a texel floor set by the asset's class.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lodCopy } from "../../../src/core3d/backends/lod.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import { readGlb, writeGlb } from "../../../src/core3d/backends/gltf.ts";
import { tilingUVs } from "../../../src/core3d/backends/tiling.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { buildTube } from "../../../src/core3d/soft/tube.ts";

const path: [number, number, number][] = [
  [0, 0, 0],
  [0, 1.5, 0],
  [0, 3, 0],
];
const mesh = buildTube("pole", { path, radius: 0.5, facets: 24 }).mesh;
const layout = unwrap(mesh, { size: 256 });
const b = bake(mesh, layout, { occlusion: false });
const maps = compose(
  mesh,
  layout,
  b,
  [],
  {},
  {},
  { assign: [{ id: "a", material: { colour: "#806040", roughness: 0.8 } }] },
);
const full = { mesh, layout, maps };

test("tiling UVs round a centre line: a whole number of tiles round it, metres along it", () => {
  const r = tilingUVs(mesh, {
    metres: 1,
    lines: [{ path, radius: 0.5 }],
    texels: 1024,
  });
  // 2 pi 0.5 m round = 3.14 m: 3 tiles round
  assert.match(
    r.words,
    /round each of 1 centre lines a whole number of tiles \(3 to 3: no seam/,
  );
  assert.match(r.words, /a 1024 texel material gives 1024 texels per m/);
  // no triangle spans more than half the wrap (the seam is closed by whole tiles)
  let worst = 0,
    vmax = -Infinity;
  for (let t = 0; t < r.uv.length / 6; t++) {
    // side faces only (a cap's centre has no angle round the line)
    const ps = [0, 1, 2].map((k) => mesh.triangles[t * 3 + k] * 3);
    const ys = ps.map((v) => mesh.positions[v + 1]);
    if (Math.max(...ys) - Math.min(...ys) < 1e-6) continue;
    const us = [0, 1, 2].map((k) => r.uv[t * 6 + k * 2]);
    worst = Math.max(worst, Math.max(...us) - Math.min(...us));
    for (let k = 0; k < 3; k++) vmax = Math.max(vmax, r.uv[t * 6 + k * 2 + 1]);
  }
  assert.ok(worst < 1, `a triangle spans ${worst} tiles`);
  assert.ok(Math.abs(vmax - 3) < 0.05, `3 m along is 3 tiles: ${vmax}`);
  const out = writeGlb(full as never, {
    name: "pole",
    tiling: { metres: 1, lines: [{ path, radius: 0.5 }] },
  });
  assert.match(out.reply, /tiling UVs in metres/);
  const back = readGlb(out.glb);
  assert.equal(back.problems.length, 0, back.problems.join("; "));
  const json = JSON.parse(
    new TextDecoder().decode(
      out.glb.subarray(
        20,
        20 +
          new DataView(out.glb.buffer, out.glb.byteOffset).getUint32(12, true),
      ),
    ),
  );
  assert.ok(json.meshes[0].primitives[0].attributes.TEXCOORD_1 !== undefined);
});

test("a lod copy with its own smaller maps is smaller; the full maps stay by default", async () => {
  const lib = await loadMesh();
  const same = lodCopy(lib, full as never, { ratio: 0.5 });
  const small = lodCopy(lib, full as never, { ratio: 0.5, mapSize: 64 });
  assert.match(
    small.words,
    /its own maps at 64 x 64 texels \(box-filtered from 256\)/,
  );
  assert.match(same.words, /the same maps and UVs/);
  const a = writeGlb(same.input as never, { name: "p" }).glb.length;
  const z = writeGlb(small.input as never, { name: "p" });
  assert.ok(z.glb.length < a, `${z.glb.length} vs ${a}`);
  assert.ok(
    z.facts.textures.every((t: { width: number }) => t.width === 64),
    JSON.stringify(z.facts.textures),
  );
  assert.equal(readGlb(z.glb).problems.length, 0);
  assert.throws(
    () => lodCopy(lib, full as never, { mapSize: 100 }),
    /divided by a power of two/,
  );
});

test("the texel floor follows the stated class", () => {
  const plain = writeGlb(full as never, { name: "p" }).reply;
  const nature = writeGlb(full as never, {
    name: "p",
    densityClass: "large_nature",
  }).reply;
  assert.match(plain, /under the floor of 2/);
  assert.doesNotMatch(nature, /under the floor/);
  assert.throws(
    () => writeGlb(full as never, { name: "p", densityClass: "tree" as never }),
    /must be weapon, prop or large_nature/,
  );
});
