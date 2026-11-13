// Seeded faceting: creases kept with no small angles, flat facets, tubes by rings, regions
// carried, mirror-exact symmetry, stated lines and facets, input corners, refusal, speed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { seededFacet } from "../../../src/core3d/kernel/mesh/index.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/index.ts";
import { TriTree } from "../../../src/core3d/kernel/mesh/seeded-util.ts";
import * as B from "./mesh-seeded-bodies.ts";

const key = (P: ArrayLike<number>, v: number) =>
  `${P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`;

function edgeLengthsByRegion(m: RegionMesh): Map<string, number> {
  const sum = new Map<string, [number, number]>();
  const P = m.positions;
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const name = m.regions[m.region[t]].name;
    for (let k = 0; k < 3; k++) {
      const a = m.triangles[t * 3 + k];
      const b = m.triangles[t * 3 + ((k + 1) % 3)];
      const l = Math.hypot(
        P[a * 3] - P[b * 3],
        P[a * 3 + 1] - P[b * 3 + 1],
        P[a * 3 + 2] - P[b * 3 + 2],
      );
      const s = sum.get(name) ?? [0, 0];
      sum.set(name, [s[0] + l, s[1] + 1]);
    }
  }
  return new Map([...sum].map(([n, [s, c]]) => [n, s / c]));
}

test("creases: kept straight, smallest angle along them meets 12 degrees at every size", () => {
  const box = B.chamferBox(0.5, 0.08, 0.045);
  for (const size of [0.4, 0.2, 0.1])
    for (const seed of [1, 2, 3]) {
      const { mesh, report } = seededFacet(box, { size, seed, uneven: 0.6 });
      assert.ok(mesh.check?.ok, String(mesh.check?.message));
      assert.ok(
        report.smallestAngleAtLines >= 12,
        `size ${size} seed ${seed}: ${report.smallestAngleAtLines} deg on creases`,
      );
      assert.ok(report.smallestAngle >= 12, `${report.smallestAngle}`);
      // the box is flat between its creases: 26 flat faces, nothing deviates
      assert.equal(report.facets, 26);
      assert.ok(report.deviation.max < 1e-9, `${report.deviation.max}`);
    }
});

test("facets are single triangles, coplanar ones join; region kept per triangle", () => {
  const { mesh, report } = seededFacet(B.blob(0.06), { size: 0.25, seed: 4 });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  assert.ok(report.facets <= report.triangles);
  assert.ok(report.facetArea.largest >= report.facetArea.median);
  assert.ok(report.facetArea.median >= report.facetArea.smallest);
  assert.ok(report.volumeRatio > 0.9 && report.volumeRatio <= 1.0001);
});

/** Smallest diameter ratio (output over input) over stations and directions round a tube. */
function widthRatio(
  out: RegionMesh,
  input: RegionMesh,
  centre: (u: number) => Vec3,
  us: number[],
): number {
  const to = new TriTree(out.positions, out.triangles);
  const ti = new TriTree(input.positions, input.triangles);
  let worst = Infinity;
  for (const u of us) {
    const c = centre(u);
    const c2 = centre(u + 1e-3);
    const t = [c2[0] - c[0], c2[1] - c[1], c2[2] - c[2]];
    const l = Math.hypot(...t);
    const tn: Vec3 = [t[0] / l, t[1] / l, t[2] / l];
    const ref: Vec3 = Math.abs(tn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const a: Vec3 = [
      tn[1] * ref[2] - tn[2] * ref[1],
      tn[2] * ref[0] - tn[0] * ref[2],
      tn[0] * ref[1] - tn[1] * ref[0],
    ];
    const al = Math.hypot(...a);
    const ua: Vec3 = [a[0] / al, a[1] / al, a[2] / al];
    const va: Vec3 = [
      tn[1] * ua[2] - tn[2] * ua[1],
      tn[2] * ua[0] - tn[0] * ua[2],
      tn[0] * ua[1] - tn[1] * ua[0],
    ];
    for (let k = 0; k < 12; k++) {
      const th = (Math.PI * k) / 12;
      const d: Vec3 = [0, 1, 2].map(
        (i) => ua[i] * Math.cos(th) + va[i] * Math.sin(th),
      ) as Vec3;
      const m: Vec3 = [-d[0], -d[1], -d[2]];
      const wo = (to.ray(c, d)?.t ?? 0) + (to.ray(c, m)?.t ?? 0);
      const wi = (ti.ray(c, d)?.t ?? 0) + (ti.ray(c, m)?.t ?? 0);
      if (wi > 0) worst = Math.min(worst, wo / wi);
    }
  }
  return worst;
}

/** Largest distance of an output vertex from the input surface, over the local radius. */
function spike(out: RegionMesh, input: RegionMesh, radius: number): number {
  const ti = new TriTree(input.positions, input.triangles);
  let worst = 0;
  for (let v = 0; v < out.positions.length / 3; v++) {
    const p: Vec3 = [
      out.positions[v * 3],
      out.positions[v * 3 + 1],
      out.positions[v * 3 + 2],
    ];
    worst = Math.max(worst, (ti.closest(p)?.dist ?? 0) / radius);
  }
  return worst;
}

test("tubes by rings: bent tapered tube keeps 85 % of its thickness, no spikes", () => {
  const tube = B.bentTube();
  for (const size of [0.2, 0.12, 0.07]) {
    const { mesh, report } = seededFacet(tube, {
      size,
      seed: 3,
      axes: [{ points: B.bentAxis() }],
    });
    assert.ok(mesh.check?.ok, String(mesh.check?.message));
    const us = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
    const w = widthRatio(mesh, tube, B.BENT.centre, us);
    assert.ok(w >= 0.85, `size ${size}: thinnest ${w.toFixed(3)} of the input`);
    const sp = spike(mesh, tube, 0.06);
    assert.ok(
      sp < 0.15,
      `size ${size}: a corner ${sp.toFixed(2)} radii off the skin`,
    );
    assert.ok(
      report.smallestAngle >= 12,
      `size ${size}: ${report.smallestAngle}`,
    );
    assert.equal(report.zones[0].kind, "tube");
  }
});

test("hand-like body: five tubes by rings, palm by seeds, no finger under 85 %", () => {
  const hand = B.handBody();
  const axes = B.handAxes();
  for (const size of [0.03, 0.018, 0.011]) {
    const { mesh, report } = seededFacet(hand, { size, seed: 5, axes });
    assert.ok(mesh.check?.ok, String(mesh.check?.message));
    assert.equal(report.zones.length, 5);
    for (const f of B.HAND.fingers) {
      const d = f.dir;
      const l = Math.hypot(...d);
      const centre = (u: number): Vec3 => [
        f.base[0] + (d[0] / l) * f.length * u,
        f.base[1] + (d[1] / l) * f.length * u,
        f.base[2] + (d[2] / l) * f.length * u,
      ];
      const w = widthRatio(mesh, hand, centre, [0.35, 0.55, 0.75]);
      assert.ok(w >= 0.85, `size ${size} ${f.name}: thinnest ${w.toFixed(3)}`);
    }
    const sp = spike(mesh, hand, 0.0062);
    assert.ok(
      sp < 0.15,
      `size ${size}: a corner ${sp.toFixed(2)} radii off the skin`,
    );
    assert.ok(
      report.smallestAngle >= 12,
      `size ${size}: ${report.smallestAngle}`,
    );
  }
});

test("regions carried: borders exactly on the input's borders, region per triangle", () => {
  const hull = B.hullBody(0.08);
  const border = new Set<string>();
  {
    const regionsAt = new Map<string, Set<number>>();
    for (let t = 0; t < hull.triangles.length / 3; t++)
      for (let k = 0; k < 3; k++) {
        const kk = key(hull.positions, hull.triangles[t * 3 + k]);
        const s = regionsAt.get(kk) ?? new Set<number>();
        s.add(hull.region[t]);
        regionsAt.set(kk, s);
      }
    for (const [kk, s] of regionsAt) if (s.size > 1) border.add(kk);
  }
  const { mesh } = seededFacet(hull, { size: 0.5, seed: 2 });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  const regionsAt = new Map<number, Set<number>>();
  for (let t = 0; t < mesh.triangles.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const v = mesh.triangles[t * 3 + k];
      const s = regionsAt.get(v) ?? new Set<number>();
      s.add(mesh.region[t]);
      regionsAt.set(v, s);
    }
  let onBorder = 0;
  for (const [v, s] of regionsAt)
    if (s.size > 1) {
      onBorder++;
      assert.ok(
        border.has(key(mesh.positions, v)),
        "border corner off the input border",
      );
    }
  assert.ok(onBorder > 10);
  // each triangle's region is the input's region under its middle
  const ti = new TriTree(hull.positions, hull.triangles);
  let same = 0;
  const T = mesh.triangles.length / 3;
  for (let t = 0; t < T; t++) {
    const c: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      for (let a = 0; a < 3; a++)
        c[a] += mesh.positions[mesh.triangles[t * 3 + k] * 3 + a] / 3;
    const hit = ti.closest(c);
    if (
      hit &&
      hull.regions[hull.region[hit.tri]].name ===
        mesh.regions[mesh.region[t]].name
    )
      same++;
  }
  assert.ok(same / T > 0.99, `${same} of ${T}`);
});

test("symmetry: mirror-exact, nothing on the plane faulty", () => {
  const hull = B.hullBody(0.08);
  for (const size of [0.9, 0.3]) {
    const { mesh } = seededFacet(hull, { size, seed: 7, symmetry: true });
    assert.ok(mesh.check?.ok, String(mesh.check?.message));
    const P = mesh.positions;
    const keys = new Set<string>();
    for (let v = 0; v < P.length / 3; v++) keys.add(key(P, v));
    for (let v = 0; v < P.length / 3; v++) {
      const mk = `${-P[v * 3] || 0},${P[v * 3 + 1]},${P[v * 3 + 2]}`;
      assert.ok(
        keys.has(mk) ||
          keys.has(`${-P[v * 3]},${P[v * 3 + 1]},${P[v * 3 + 2]}`),
        `no mirror of vertex ${v}`,
      );
    }
  }
});

test("size per region: the hood gets smaller facets than the wing", () => {
  const hull = B.hullBody(0.08);
  const { mesh } = seededFacet(hull, {
    size: { "hull:hood": 0.25, "*": 0.7 },
    seed: 1,
    uneven: 0,
  });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  const e = edgeLengthsByRegion(mesh);
  assert.ok(
    (e.get("hull:hood") ?? 0) < (e.get("hull:wing") ?? 0),
    JSON.stringify([...e]),
  );
  assert.throws(
    () => seededFacet(hull, { size: { "hull:hood": 0.25 } }),
    /no size for region/,
  );
});

test("stated lines are kept as edges; stated facets are one flat polygon", () => {
  const box = B.chamferBox(0.5, 0.08, 0.045);
  const line: Vec3[] = [
    [-0.3, 0.5, -0.3],
    [0.3, 0.5, 0.3],
  ];
  const { mesh } = seededFacet(box, {
    size: 0.3,
    seed: 1,
    lines: [{ points: line }],
  });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  const P = mesh.positions;
  const near = (p: Vec3) => {
    for (let v = 0; v < P.length / 3; v++)
      if (
        Math.hypot(P[v * 3] - p[0], P[v * 3 + 1] - p[1], P[v * 3 + 2] - p[2]) <
        0.05
      )
        return true;
    return false;
  };
  assert.ok(near(line[0]) && near(line[1]), "line ends are corners");
  let along = 0;
  for (let i = 0; i < mesh.hardEdges.length; i += 2) {
    const a = mesh.hardEdges[i];
    const b = mesh.hardEdges[i + 1];
    const mx = (P[a * 3] + P[b * 3]) / 2;
    const mz = (P[a * 3 + 2] + P[b * 3 + 2]) / 2;
    if (
      Math.abs(P[a * 3 + 1] - 0.5) < 1e-9 &&
      Math.abs(mx - mz) < 0.05 &&
      Math.abs(mx) < 0.3
    )
      along++;
  }
  assert.ok(along >= 1, "edges along the stated line");

  const blob = B.blob(0.06);
  const quad: Vec3[] = [
    [0.05, 0.72, -0.2],
    [0.25, 0.68, 0.0],
    [0.05, 0.7, 0.22],
    [-0.15, 0.7, 0.0],
  ];
  const r = seededFacet(blob, {
    size: 0.15,
    seed: 1,
    facets: [{ name: "top", points: quad }],
  });
  assert.ok(r.mesh.check?.ok, String(r.mesh.check?.message));
  assert.equal(r.report.zones[0].kind, "facet");
  assert.ok((r.report.zones[0].planarity ?? 1) < 0.05);
});

test("onVertices: every corner is a vertex of the input", () => {
  const hand = B.handBody();
  const inputKeys = new Set<string>();
  for (let v = 0; v < hand.positions.length / 3; v++)
    inputKeys.add(key(hand.positions, v));
  const { mesh } = seededFacet(hand, {
    size: 0.018,
    seed: 2,
    axes: B.handAxes(),
    onVertices: true,
  });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  for (let v = 0; v < mesh.positions.length / 3; v++)
    assert.ok(
      inputKeys.has(key(mesh.positions, v)),
      `corner ${v} is not an input vertex`,
    );
});

test("thin plate: thickness kept by its creases at sizes far above it", () => {
  const plate = B.thinPlate();
  for (const size of [0.4, 0.1]) {
    const { mesh, report } = seededFacet(plate, { size, seed: 9 });
    assert.ok(mesh.check?.ok, String(mesh.check?.message));
    assert.ok(Math.abs(report.volumeRatio - 1) < 1e-6, `${report.volumeRatio}`);
    assert.ok(report.smallestAngle >= 12, `${report.smallestAngle}`);
  }
});

test("refusal: a size finer than the skin names the smallest size that works", () => {
  assert.throws(
    () => seededFacet(B.chamferBox(0.5, 0.08, 0.045), { size: 0.01 }),
    /smallest size that works is [0-9.]+ m/,
  );
  assert.throws(() => seededFacet(B.chamferBox(), { size: -1 }), /above 0/);
});

test("speed: a 20 000 triangle input at middle size under 2 s", () => {
  const blob = B.blob(0.0445);
  const n = blob.triangles.length / 3;
  assert.ok(n > 18000 && n < 24000, `${n} triangles`);
  seededFacet(blob, { size: 0.15, seed: 1 }); // warm up
  const { report } = seededFacet(blob, { size: 0.15, seed: 2 });
  console.log(
    `speed: ${n} triangles in, ${report.triangles} out, ${report.ms.toFixed(0)} ms`,
  );
  assert.ok(report.ms < 2000, `${report.ms} ms`);
});

test("kernel facet call routes method seeded and sets a tone per facet", () => {
  const { mesh, stats } = B.k.facet(B.chamferBox(0.5, 0.08, 0.045), {
    method: "seeded",
    size: 0.3,
  });
  assert.equal(stats.method, "seeded");
  assert.ok(stats.seeded);
  assert.equal(mesh.tone?.length, mesh.triangles.length / 3);
  assert.ok(mesh.check?.ok);
});
