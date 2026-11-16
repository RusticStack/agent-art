// Shading as a stated property: flat by default, smooth where a body or face group says so, hard
// at real creases and at stated seams; the outline and the triangles never change. The bake and
// the normal map are drawn in the same frame the export writes (corner normals, corner tangents).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import {
  checkShading,
  setShading,
  shadingNormals,
  shadingOfDoc,
} from "../../../src/core3d/look/shading.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { bakeDetail } from "../../../src/core3d/surface/detail.ts";
import {
  cornerTangents,
  statedFrame,
} from "../../../src/core3d/surface/normalmap.ts";
import { cover } from "../../../src/core3d/surface/raster.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import {
  assign,
  evaluateSurface,
  SurfaceCache,
} from "../../../src/core3d/surface/statements.ts";
import { cylinder, DRUM, join, shadedAsset } from "../export/shadedshapes.ts";

const deg = (a: number[], b: number[]) =>
  (Math.acos(
    Math.max(
      -1,
      Math.min(
        1,
        (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) /
          (Math.hypot(a[0], a[1], a[2]) * Math.hypot(b[0], b[1], b[2])),
      ),
    ),
  ) *
    180) /
  Math.PI;

const facet = (
  m: { positions: ArrayLike<number>; triangles: ArrayLike<number> },
  t: number,
) => {
  const P = m.positions,
    I = m.triangles;
  const p = [0, 1, 2].map((k) => [0, 1, 2].map((q) => P[I[t * 3 + k] * 3 + q]));
  const e1 = [0, 1, 2].map((q) => p[1][q] - p[0][q]);
  const e2 = [0, 1, 2].map((q) => p[2][q] - p[0][q]);
  return [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
};

test("shading: flat by default, smooth on a stated body, hard at the drum's end creases; triangles unchanged", () => {
  const { low } = shadedAsset(32);
  const before = Float64Array.from(low.positions);
  const T = low.triangles.length / 3;
  const flat = shadingNormals(low, {});
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++)
      assert.ok(
        deg(
          Array.from(flat.normals.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3)),
          facet(low, t),
        ) < 1e-3,
      );
  assert.equal(flat.counts.smoothTriangles, 0);
  const s = shadingNormals(low, {
    groups: [{ body: "drum", shading: "smooth" }],
  });
  assert.deepEqual(Array.from(low.positions), Array.from(before));
  let side = 0,
    worst = 0;
  for (let t = 0; t < T; t++) {
    const name = low.regions[low.region[t]].name;
    for (let k = 0; k < 3; k++) {
      const n = Array.from(
        s.normals.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3),
      );
      const v = low.triangles[t * 3 + k] * 3;
      if (name === "drum:side") {
        // radial: from the axis (along x) to the corner
        const r = [
          0,
          low.positions[v + 1] - DRUM.centre[1],
          low.positions[v + 2] - DRUM.centre[2],
        ];
        worst = Math.max(worst, deg(n, r));
        side++;
      } else assert.ok(deg(n, facet(low, t)) < 1e-3, `${name} stays flat`);
    }
  }
  assert.ok(side > 0);
  assert.ok(
    worst < 0.5,
    `drum side corners radial within ${worst.toFixed(3)} deg`,
  );
  // the ends fold 90 degrees from the side: hard creases
  assert.ok(s.counts.creases >= 64, `${s.counts.creases} creases`);
  assert.match(s.text, /^shading stated: 128 triangles smooth, 36 flat/);
  assert.match(s.text, /outline and triangles unchanged/);
});

test("shading: a crease angle under the facet fold keeps a coarse drum faceted; a stated border and material seams stay hard", () => {
  // 12 segments: 30 degrees between facets
  const drum = cylinder("drum", [0, 0, 0], 0.02, 0.02, 12);
  const m = join([drum]);
  // edges with no fold (the quads' diagonals, the end fans' spokes) are smooth either way: 36
  const tight = shadingNormals(m, {
    groups: [{ body: "drum", shading: { crease_deg: 20 } }],
  });
  assert.equal(tight.counts.smoothEdges, 36);
  const T = m.triangles.length / 3;
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++)
      assert.ok(
        deg(
          Array.from(tight.normals.subarray(t * 9 + k * 3, t * 9 + k * 3 + 3)),
          facet(m, t),
        ) < 1e-3,
        "a 30 degree fold over a 20 degree crease stays a facet",
      );
  const loose = shadingNormals(m, {
    crease_deg: 35,
    groups: [{ body: "drum", shading: "smooth" }],
  });
  assert.equal(loose.counts.smoothEdges, 36 + 12); // and the side's 12 long edges
  assert.equal(loose.counts.creases, 24); // the rims
  // the whole drum smooth with a 100 degree crease: the ends join the side unless stated hard
  const all = shadingNormals(m, { default: { crease_deg: 100 } });
  assert.equal(all.counts.smoothEdges, 36 + 12 + 24);
  const bordered = shadingNormals(m, {
    default: { crease_deg: 100 },
    groups: [
      { face: "drum:side", shading: { crease_deg: 100 }, border: "hard" },
    ],
  });
  assert.equal(bordered.counts.smoothEdges, 48);
  assert.equal(bordered.counts.borders, 24);
  const r = m.regions.map((x) => (x.name === "drum:side" ? 0 : 1));
  const seams = shadingNormals(
    m,
    { default: { crease_deg: 100 }, material_seams: "hard" },
    { materials: r },
  );
  assert.equal(seams.counts.seams, 24);
});

test("shading: refused shapes name the call that works; the document carries it", () => {
  assert.throws(
    () => checkShading({ default: "round" as never }),
    /use "flat", "smooth" or \{ crease_deg: 30 \}/,
  );
  assert.throws(
    () => checkShading({ crease_deg: 0 }),
    /crease_deg 0 must be degrees above 0 up to 180/,
  );
  assert.throws(
    () => checkShading({ groups: [{ shading: "smooth" }] }),
    /names nothing; give body, face, region or a query/,
  );
  assert.throws(
    () =>
      checkShading({
        groups: [{ body: "x", shading: "smooth", hard: 1 } as never],
      }),
    /has no "hard"/,
  );
  const d = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const r = setShading(d, { groups: [{ body: "drum", shading: "smooth" }] });
  assert.deepEqual(shadingOfDoc(r.doc), {
    groups: [{ body: "drum", shading: "smooth" }],
  });
  assert.match(
    r.change.text,
    /shading flat by default, crease 40 deg, 1 group/,
  );
  // a group naming no body is kept and said
  const { low } = shadedAsset(16);
  const s = shadingNormals(low, {
    groups: [{ body: ["drum", "drumm"], shading: "smooth" }],
  });
  assert.match(s.text, /body "drumm" matches nothing \(near: /);
  assert.ok(s.counts.smoothTriangles > 0);
});

test("shading: tangents square to the stated normals, one per smooth vertex; the bake carries the same frame", () => {
  const { low } = shadedAsset(32);
  const layout = unwrap(low, { size: 256 });
  const s = shadingNormals(low, {
    groups: [{ body: "drum", shading: "smooth" }],
  });
  const tg = cornerTangents(low, layout, s.normals);
  const T = low.triangles.length / 3;
  for (let c = 0; c < T * 3; c++) {
    const n = s.normals.subarray(c * 3, c * 3 + 3);
    const t = tg.subarray(c * 4, c * 4 + 3);
    assert.ok(Math.abs(n[0] * t[0] + n[1] * t[1] + n[2] * t[2]) < 1e-5);
    assert.ok(Math.abs(Math.hypot(t[0], t[1], t[2]) - 1) < 1e-5);
    assert.equal(Math.abs(tg[c * 4 + 3]), 1);
  }
  const b = bake(low, layout, {
    occlusion: false,
    normals: s.normals,
    tangents: tg,
    shading: s.key,
  });
  assert.equal(b.shading, s.key);
  assert.ok(b.tangent);
  // at a covered texel of the drum's side: the bake's normal and tangent are the stated frame there
  const cov = cover(layout);
  let checked = 0;
  for (let i = 0; i < cov.tri.length && checked < 200; i++) {
    const t = cov.tri[i];
    if (t < 0 || low.regions[low.region[t]].name !== "drum:side") continue;
    const w1 = cov.b1[i],
      w2 = cov.b2[i];
    const f = statedFrame(s.normals, tg, t, 1 - w1 - w2, w1, w2);
    assert.ok(deg(Array.from(b.normal.subarray(i * 3, i * 3 + 3)), f.n) < 0.01);
    assert.ok(
      deg(Array.from(b.tangent!.subarray(i * 4, i * 4 + 3)), f.tg) < 0.01,
    );
    checked++;
  }
  assert.equal(checked, 200);
  // without stated normals the bake is as before: no tangent, no key
  const old = bake(low, layout, { occlusion: false });
  assert.equal(old.tangent, undefined);
  assert.equal(old.shading, undefined);
});

test("shading: a fine drum baked onto a coarse smooth one reads back as the fine surface in the stated frame", () => {
  const coarse = join([cylinder("drum", [0, 0, 0], 0.02, 0.03, 12)]);
  const fine = join([cylinder("drum", [0, 0, 0], 0.02, 0.03, 96)]);
  const layout = unwrap(coarse, { size: 256 });
  const s = shadingNormals(coarse, {
    groups: [{ body: "drum", shading: "smooth" }],
  });
  const tg = cornerTangents(coarse, layout, s.normals);
  const d = bakeDetail(coarse, fine, {
    layout,
    occlusion: false,
    normals: s.normals,
    tangents: tg,
    cage_mm: 3,
  });
  const dFlat = bakeDetail(coarse, fine, {
    layout,
    occlusion: false,
    cage_mm: 3,
  });
  assert.notEqual(d.key, dFlat.key);
  const cov = cover(layout);
  // decode each texel in a frame; compare with the fine drum's true normal (radial)
  const err = (
    map: Uint8ClampedArray,
    frameAt: (
      t: number,
      w: number[],
    ) => { n: number[]; tg: number[]; bt: number[] },
  ) => {
    let sum = 0,
      n = 0;
    for (let i = 0; i < cov.tri.length; i++) {
      const t = cov.tri[i];
      if (t < 0 || coarse.regions[coarse.region[t]].name !== "drum:side")
        continue;
      const w = [1 - cov.b1[i] - cov.b2[i], cov.b1[i], cov.b2[i]];
      const p = [0, 1, 2].map((q) =>
        [0, 1, 2].reduce(
          (a, k) =>
            a + coarse.positions[coarse.triangles[t * 3 + k] * 3 + q] * w[k],
          0,
        ),
      );
      const f = frameAt(t, w);
      const x = map[i * 4] / 127.5 - 1,
        y = map[i * 4 + 1] / 127.5 - 1,
        z = map[i * 4 + 2] / 127.5 - 1;
      const world = [0, 1, 2].map(
        (q) => f.tg[q] * x + f.bt[q] * y + f.n[q] * z,
      );
      sum += deg(world, [0, p[1], p[2]]);
      n++;
    }
    return sum / n;
  };
  const stated = err(d.normal, (t, w) =>
    statedFrame(s.normals, tg, t, w[0], w[1], w[2]),
  );
  // the same smooth normals with the map baked for the faces' own frame: a reuse without a rebake
  const reused = err(dFlat.normal, (t, w) =>
    statedFrame(s.normals, tg, t, w[0], w[1], w[2]),
  );
  // measured: 0.36 deg in its own frame, 1.07 deg reused without a rebake
  assert.ok(
    stated < 0.6,
    `stated bake read in its own frame: ${stated.toFixed(2)} deg off the fine surface`,
  );
  assert.ok(
    reused > stated * 2,
    `reused ${reused.toFixed(2)} deg against ${stated.toFixed(2)}`,
  );
});

test("shading: evaluateSurface bakes with the document's shading and says so; a document without it is as before", () => {
  const { low } = shadedAsset(24);
  let d = createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc;
  d = assign(d, [{ id: "all", material: { colour: "#777777" } }]).doc;
  const plain = evaluateSurface(
    {
      ...d,
      surface: {
        ...(d.surface ?? {}),
        unwrap: { size: 128 },
        bake: { occlusion: false },
      },
    },
    low,
    {},
    new SurfaceCache(),
  );
  assert.equal(plain.shading, undefined);
  assert.equal(plain.bake.shading, undefined);
  d = setShading(
    {
      ...d,
      surface: {
        ...(d.surface ?? {}),
        unwrap: { size: 128 },
        bake: { occlusion: false },
      },
    },
    { groups: [{ body: "drum", shading: "smooth" }] },
  ).doc;
  const r = evaluateSurface(d, low, {}, new SurfaceCache());
  assert.ok(r.shading);
  assert.equal(r.bake.shading, r.shading!.key);
  assert.match(r.reply, /shading stated: 96 triangles smooth/);
  assert.match(
    r.reply,
    /pass SurfaceResult\.shading to texturedMesh and writeGlb/,
  );
  // the old maps are byte for byte the same without the statement
  const again = evaluateSurface(
    {
      ...d,
      surface: { ...(d.surface as object), shading: undefined } as never,
    },
    low,
    {},
    new SurfaceCache(),
  );
  assert.deepEqual(again.maps.baseColor, plain.maps.baseColor);
  assert.deepEqual(again.bake.normal, plain.bake.normal);
});
