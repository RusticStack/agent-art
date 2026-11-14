// Measures the studio's look light with the light probe: a white rough square facing many normals,
// each light alone. Prints the measured linear values, so the surface layer's light model
// (surface/values.ts) can be checked and its environment term fitted.
//
//   node docs/plans/3d-replan/handover/P4.6/calibrate.ts
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { bake } from "../../../../../src/core3d/surface/bake.ts";
import { compose } from "../../../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../../../src/core3d/surface/unwrap.ts";
import { block } from "../../../../../test/3d/surface/solids.ts";

type V3 = [number, number, number];
const lin = (v: number) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const normals: V3[] = [];
for (const x of [-1, 0, 1])
  for (const y of [-1, 0, 1])
    for (const z of [-1, 0, 1]) if (x || y || z) normals.push([x, y, z]);
const { mesh } = await block();
const l = unwrap(mesh, { size: 256 });
const b = bake(mesh, l, { occlusion: false });
const f = compose(mesh, l, b, [{ id: "all", kind: "fill", colour: "#808080" }]);
const tm = texturedMesh(mesh, l, f);
const studio = new Studio();
const OFF = { key: 0, top: 0, ambient: 0, fill: 0, rim: 0, environment: 0 };
const runs: [string, Record<string, number>][] = [
  ["env", { ...OFF, environment: 1 }],
  ["key", { ...OFF, key: 1 }],
  ["top", { ...OFF, top: 1 }],
  ["hemi", { ...OFF, ambient: 1 }],
  ["fill", { ...OFF, fill: 1 }],
  ["rim", { ...OFF, rim: 1 }],
];
const out: Record<string, number[]> = {};
for (const [name, L] of runs) {
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: ["front"],
    tile: 700,
    edges: false,
    look: {
      preset: "flat_studio",
      ...L,
      underside: "#000000",
      probe: { normals, roughness: 1 },
    },
  });
  out[name] = s.probe!.map((c) => lin(c[1]));
  console.log(
    name,
    normals
      .map((n, i) => `${n.join(",")}=${out[name][i].toFixed(4)}`)
      .join(" "),
  );
}
console.log(JSON.stringify({ normals, out }));
await studio.close();
process.exit(0);
