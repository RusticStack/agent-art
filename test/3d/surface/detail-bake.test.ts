// Detail baked from a detailed build onto its plain body: a slab whose top carries two cut
// grooves (one 1 mm deep, one 2 mm deep) baked onto the flat slab's layout. The height map holds
// the depth, the normal map leans the way the height's own normal map does, the groove floor is
// darker in the occlusion, the ids name the groove faces, the deep groove is a "keep as geometry"
// candidate, a feature under two texels is warned about, and a second call comes from the cache.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { bakeDetail } from "../../../src/core3d/surface/detail.ts";
import { reliefNormal } from "../../../src/core3d/surface/normalmap.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";

const W = 0.02; // slab 20 x 20 mm, top at y = 0
type Groove = { op: string; x: number; width: number; depth: number };

/** The slab's top as a height field (one row of grid cells per 0.125 mm) with grooves along z. */
export function slab(grooves: Groove[], step = 0.000125): RegionMesh {
  const n = Math.round(W / step);
  const pos: number[] = [];
  const depthAt = (x: number) => {
    for (const g of grooves)
      if (Math.abs(x - g.x) < g.width / 2 + 1e-9) return g;
    return null;
  };
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = -W / 2 + i * step,
        z = -W / 2 + j * step;
      const g = depthAt(x);
      pos.push(x, g ? -g.depth : 0, z);
    }
  const names: string[] = ["slab:top"];
  const nameOf = (s: string) => {
    let k = names.indexOf(s);
    if (k < 0) ((k = names.length), names.push(s));
    return k;
  };
  const tri: number[] = [];
  const reg: number[] = [];
  const v = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = v(i, j),
        b = v(i + 1, j),
        c = v(i + 1, j + 1),
        d = v(i, j + 1);
      const ga = depthAt(-W / 2 + i * step),
        gb = depthAt(-W / 2 + (i + 1) * step);
      const r =
        ga && gb
          ? nameOf(`${ga.op}:groove_floor`)
          : ga || gb
            ? nameOf(`${(ga ?? gb)!.op}:groove_wall`)
            : 0;
      // counter-clockwise seen from +y
      tri.push(a, d, c, a, c, b);
      reg.push(r, r);
    }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

const flat = () =>
  makeMesh({
    positions: [
      -W / 2,
      0,
      -W / 2,
      W / 2,
      0,
      -W / 2,
      W / 2,
      0,
      W / 2,
      -W / 2,
      0,
      W / 2,
    ],
    triangles: [0, 3, 2, 0, 2, 1],
    regionNames: ["slab:top"],
  });

const GROOVES: Groove[] = [
  { op: "grv", x: -0.004, width: 0.002, depth: 0.001 },
  { op: "deep", x: 0.004, width: 0.002, depth: 0.002 },
];

test("bake detail: height, normal, occlusion and ids of two cut grooves on the plain slab", () => {
  const low = flat();
  const high = slab(GROOVES);
  const layout = unwrap(low, { size: 256 });
  const d = bakeDetail(low, high, { layout, occlusion: { rays: 24 } });
  const S = d.size;
  // the texel at a world point on the top
  const texelAt = (x: number, z: number) => {
    // the low mesh is one quad: find the texel whose centre interpolates to (x, z)
    let best = -1,
      bd = Infinity;
    const b = bake(low, layout, { occlusion: false });
    for (let i = 0; i < S * S; i++) {
      if (!b.covered[i]) continue;
      const dd = Math.hypot(b.position[i * 3] - x, b.position[i * 3 + 2] - z);
      if (dd < bd) ((bd = dd), (best = i));
    }
    return best;
  };
  const inShallow = texelAt(-0.004, 0),
    inDeep = texelAt(0.004, 0),
    top = texelAt(0, 0.002);
  assert.ok(
    Math.abs(d.height[inShallow] + 0.001) < 5e-5,
    `shallow ${d.height[inShallow]}`,
  );
  assert.ok(
    Math.abs(d.height[inDeep] + 0.002) < 5e-5,
    `deep ${d.height[inDeep]}`,
  );
  assert.ok(Math.abs(d.height[top]) < 1e-6, `top ${d.height[top]}`);
  // flat on the top and the floors, steep at the walls
  for (const i of [inShallow, inDeep, top])
    assert.deepEqual([...d.normal.subarray(i * 4, i * 4 + 3)], [128, 128, 255]);
  assert.ok(d.steepest > 70, `steepest ${d.steepest}`);
  // ids: the floors name their grooves, the top is the slab
  assert.equal(d.idNames[d.id[inShallow]], "grv:groove_floor");
  assert.equal(d.idNames[d.id[inDeep]], "deep:groove_floor");
  assert.equal(d.idNames[d.id[top]], "slab:top");
  assert.ok(d.detailNames.includes("deep:groove_wall"), d.detailNames.join());
  // occlusion sees the grooves: the deep floor is darker than the shallow one, both than the top
  const oc = d.occlusion!;
  assert.ok(oc[top] > 0.97, `top ${oc[top]}`);
  assert.ok(
    oc[inShallow] < 0.9 && oc[inDeep] < oc[inShallow],
    `floors ${oc[inShallow]} ${oc[inDeep]}`,
  );
  // the reply: covered, no hit, largest distance, steepest, smallest feature, seconds, pairs, keep
  // only texels on the slab's own outer border may slip past the high mesh's edge
  assert.ok(
    d.noHit < d.covered * 0.001,
    `${d.noHit} of ${d.covered} with no hit`,
  );
  assert.match(
    d.text,
    /^bake detail: 256 x 256 texels at \d+ texels\/m .* \d+ covered, \d+ with no hit within the cage of 3 mm; largest distance 2\.00 mm, steepest \d+ degrees; \d+ feature pieces, smallest [\d.]+ texels .*; \d+ detail faces as ids; [\d.]+ s/,
  );
  assert.match(
    d.text,
    /slab <- slab, deep, grv \(by name; deep \(no low body of its name; nearest/,
  );
  assert.deepEqual(
    d.keep.map((k) => k.feature),
    ["deep"],
    "only the 2 mm groove is deeper than 1.5 mm",
  );
  assert.match(
    d.text,
    /keep as geometry \(deeper than 1\.5 mm; a map does not notch the outline\): deep \(2 mm/,
  );
  const smallest = d.smallest_texels!;
  const want = 0.002 * d.density;
  assert.ok(
    Math.abs(smallest - want) < 3,
    `smallest ${smallest} texels, groove ${want}`,
  );
  // a stated limit in texels
  const k3 = bakeDetail(low, high, {
    layout,
    occlusion: false,
    keep: { texels: 3 },
  });
  assert.deepEqual(k3.keep.map((k) => k.feature).sort(), ["deep", "grv"]);
});

test("bake detail: the baked normal leans as the height's own normal map does (one convention)", () => {
  const low = flat();
  const high = slab([{ op: "grv", x: 0, width: 0.004, depth: 0.001 }], 0.0001);
  const layout = unwrap(low, { size: 128 });
  const d = bakeDetail(low, high, { layout, occlusion: false });
  const b = bake(low, layout, { occlusion: false });
  const rn = reliefNormal(low, layout, b, d.height, 0.1);
  let agree = 0,
    differ = 0;
  for (let i = 0; i < d.size * d.size; i++) {
    const ax = d.normal[i * 4] - 128,
      ay = d.normal[i * 4 + 1] - 128;
    const bx = rn.normal[i * 4] - 128,
      by = rn.normal[i * 4 + 1] - 128;
    if (Math.hypot(ax, ay) < 20 || Math.hypot(bx, by) < 20) continue;
    if (ax * bx + ay * by > 0) agree++;
    else differ++;
  }
  assert.ok(agree > 50 && differ === 0, `agree ${agree}, differ ${differ}`);
});

test("bake detail: a groove under two texels is warned about; a second call is cached; a missing layout says the call", () => {
  const low = flat();
  const high = slab([{ op: "fine", x: 0, width: 0.0008, depth: 0.0005 }]);
  const layout = unwrap(low, { size: 32 });
  const d = bakeDetail(low, high, { layout, occlusion: false });
  assert.match(
    d.text,
    /WARNING: \d+ feature pieces? (is|are) under two texels wide at \d+ texels\/m .*raise the density to at least \d+ texels\/m/,
  );
  assert.equal(d.from, "new");
  const again = bakeDetail(low, high, { layout, occlusion: false });
  assert.equal(again.from, "memory");
  assert.equal(again.key, d.key);
  const other = bakeDetail(low, high, { layout, occlusion: false, cage_mm: 2 });
  assert.notEqual(other.key, d.key);
  assert.throws(
    () => bakeDetail(low, high, undefined as never),
    /needs options\.layout.*bakeDetail\(low, high, \{ layout \}\)/,
  );
});
