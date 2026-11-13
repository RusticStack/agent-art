// Seeded faceting on organic forms without help from the caller: no slivers at coarse sizes,
// rounded tube tips, tube axes found from the form (or from a region or a bone), fan caps of the
// input named or rebuilt, and the reply on bodies of flat faces.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkMesh,
  makeMesh,
  seededFacet,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/index.ts";
import * as B from "./mesh-seeded-bodies.ts";

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const at = (m: RegionMesh, v: number): Vec3 => [
  m.positions[v * 3],
  m.positions[v * 3 + 1],
  m.positions[v * 3 + 2],
];

test("no angle under 12 degrees on the smooth blob at coarse, middle and fine size", () => {
  const m = B.blob(0.06);
  for (const size of [0.4, 0.25, 0.15])
    for (let seed = 1; seed <= 4; seed++) {
      const { mesh, report } = seededFacet(m, {
        size,
        seed,
        uneven: seed % 2 ? 0.3 : 0.8,
      });
      assert.ok(
        mesh.check?.ok,
        `size ${size} seed ${seed}: ${mesh.check?.message}`,
      );
      assert.ok(
        report.smallestAngle >= 12,
        `size ${size} seed ${seed}: smallest angle ${report.smallestAngle.toFixed(1)}`,
      );
    }
});

test("no angle under 12 degrees on the mirrored hull where a crease meets the plane", () => {
  const m = B.hullBody(0.08);
  for (const size of [0.9, 0.5])
    for (let seed = 1; seed <= 3; seed++) {
      const { mesh, report } = seededFacet(m, { size, seed, symmetry: true });
      assert.ok(mesh.check?.ok, String(mesh.check?.message));
      assert.ok(
        report.smallestAngle >= 12,
        `size ${size} seed ${seed}: ${report.smallestAngle.toFixed(1)}`,
      );
    }
});

test("a tube ends in shrinking rings and a small cap, not a point", () => {
  const m = B.bentTube();
  const { mesh, report } = seededFacet(m, {
    size: 0.12,
    seed: 2,
    axes: [{ points: B.bentAxis() }],
  });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  // stations plus at least two tip rings
  assert.ok((report.zones[0].rings ?? 0) >= B.bentAxis().length + 1);
  // the corner farthest along the tube's end: its edges leave it sideways (a dome), not along
  // the tube (a pencil point)
  const end = B.BENT.centre(1);
  const tan = (() => {
    const d = sub(B.BENT.centre(1), B.BENT.centre(0.99));
    return [d[0] / len(d), d[1] / len(d), d[2] / len(d)] as Vec3;
  })();
  let apex = -1;
  let best = -Infinity;
  for (let v = 0; v < mesh.positions.length / 3; v++) {
    const s = dot(sub(at(mesh, v), end), tan);
    if (s > best) {
      best = s;
      apex = v;
    }
  }
  const nb = new Set<number>();
  for (let t = 0; t < mesh.triangles.length / 3; t++) {
    const tri = [0, 1, 2].map((k) => mesh.triangles[t * 3 + k]);
    if (tri.includes(apex)) for (const x of tri) if (x !== apex) nb.add(x);
  }
  let mean = 0;
  for (const x of nb) {
    const d = sub(at(mesh, x), at(mesh, apex));
    mean += (Math.acos(-dot(d, tan) / len(d)) * 180) / Math.PI / nb.size;
  }
  assert.ok(
    mean >= 50,
    `edges leave the tip at ${mean.toFixed(0)} deg from the axis`,
  );
});

test("tube axes are found from the form when none is stated", () => {
  const tube = seededFacet(B.bentTube(), { size: 0.12, seed: 1 });
  assert.ok(tube.mesh.check?.ok);
  assert.deepEqual(
    tube.report.tubes.filter((t) => !t.skipped).map((t) => t.from),
    ["found"],
  );
  assert.ok(tube.report.volumeRatio > 0.9);
  const hand = seededFacet(B.handBody(), { size: 0.018, seed: 1 });
  assert.ok(hand.mesh.check?.ok, String(hand.mesh.check?.message));
  const used = hand.report.tubes.filter((t) => !t.skipped);
  assert.equal(used.length, 5, hand.report.message);
  for (const t of used) {
    assert.ok(
      t.radius > 0.006 && t.radius < 0.012,
      `${t.name} radius ${t.radius}`,
    );
    assert.ok(t.length > 0.04, `${t.name} length ${t.length}`);
  }
  assert.match(hand.report.message, /tubes: tube1 \(found\)/);
  // bodies without tubes: none found
  for (const [name, m, size] of [
    ["blob", B.blob(0.06), 0.25],
    ["box", B.chamferBox(0.5, 0.08, 0.045), 0.2],
    ["plate", B.thinPlate(), 0.2],
  ] as [string, RegionMesh, number][]) {
    const r = seededFacet(m, { size, seed: 1 });
    assert.deepEqual(r.report.tubes, [], `${name}: ${r.report.message}`);
  }
});

test("a region stated as a tube gets its axis; a bone is corrected to the section centres", () => {
  const m = B.handBody();
  const byRegion = seededFacet(m, {
    size: 0.018,
    seed: 2,
    axes: B.HAND.fingers.map((f) => ({ region: f.name })),
  });
  assert.ok(byRegion.mesh.check?.ok, String(byRegion.mesh.check?.message));
  assert.deepEqual(
    byRegion.report.tubes.map((t) => t.from),
    ["region", "region", "region", "region", "region"],
  );
  // bones: from inside the palm to beyond the tip, and off the centre by 2 mm
  const bones = B.HAND.fingers.map((f) => {
    const d = f.dir.map((x) => x / len(f.dir)) as Vec3;
    const p = (s: number): Vec3 => [
      f.base[0] + d[0] * s + 0.002,
      f.base[1] + d[1] * s + 0.002,
      f.base[2] + d[2] * s,
    ];
    return {
      name: f.name,
      points: [p(-0.02), p(0.03), p(f.length + 0.01)],
      bone: true,
    };
  });
  const byBone = seededFacet(m, { size: 0.018, seed: 2, axes: bones });
  assert.ok(byBone.mesh.check?.ok, String(byBone.mesh.check?.message));
  assert.equal(byBone.report.tubes.length, 5);
  assert.ok(byBone.report.tubes.every((t) => t.from === "bone"));
  assert.ok(byBone.report.volumeRatio > 0.95, byBone.report.message);
});

/** A refined cube whose top hole is closed by a fan to a corner below the bottom: the fan crosses the bottom face. */
function cubeWithBadCap(): RegionMesh {
  const P: number[] = [];
  for (const x of [-0.5, 0.5])
    for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) P.push(x, y, z);
  const id = (x: number, y: number, z: number) => x * 4 + y * 2 + z;
  const quads = [
    [id(0, 0, 0), id(0, 0, 1), id(0, 1, 1), id(0, 1, 0)],
    [id(1, 0, 0), id(1, 1, 0), id(1, 1, 1), id(1, 0, 1)],
    [id(0, 0, 0), id(1, 0, 0), id(1, 0, 1), id(0, 0, 1)],
    [id(0, 1, 0), id(0, 1, 1), id(1, 1, 1), id(1, 1, 0)],
    [id(0, 0, 0), id(0, 1, 0), id(1, 1, 0), id(1, 0, 0)],
    [id(0, 0, 1), id(1, 0, 1), id(1, 1, 1), id(0, 1, 1)],
  ];
  const T: number[] = [];
  for (const [a, b, c, d] of quads) T.push(a, b, c, a, c, d);
  const r = B.refine(P, T, 0.12);
  // drop the top triangles near the middle, close the hole by a fan to (0, -0.9, 0)
  const keep: number[] = [];
  for (let t = 0; t < r.T.length; t += 3) {
    const c = [0, 1, 2].map(
      (a) =>
        (r.P[r.T[t] * 3 + a] +
          r.P[r.T[t + 1] * 3 + a] +
          r.P[r.T[t + 2] * 3 + a]) /
        3,
    );
    if (c[1] > 0.49 && Math.abs(c[0]) < 0.25 && Math.abs(c[2]) < 0.25) continue;
    keep.push(r.T[t], r.T[t + 1], r.T[t + 2]);
  }
  const half = new Set<string>();
  for (let t = 0; t < keep.length; t += 3)
    for (let k = 0; k < 3; k++)
      half.add(`${keep[t + k]},${keep[t + ((k + 1) % 3)]}`);
  const next = new Map<number, number>();
  for (const e of half) {
    const [a, b] = e.split(",").map(Number);
    if (!half.has(`${b},${a}`)) next.set(b, a);
  }
  const start = next.keys().next().value as number;
  const loop = [start];
  for (
    let v = next.get(start) as number;
    v !== start;
    v = next.get(v) as number
  )
    loop.push(v);
  const apex = r.P.length / 3;
  r.P.push(0, -0.9, 0);
  for (let i = 0; i < loop.length; i++)
    keep.push(loop[i], loop[(i + 1) % loop.length], apex);
  return makeMesh({
    positions: r.P,
    triangles: keep,
    regionNames: ["cube:body"],
  });
}

test("a fan cap that crosses the input is named, and rebuilt only when asked", () => {
  const m = cubeWithBadCap();
  const c = checkMesh(m);
  assert.ok(c.counts["self-intersection"] > 0);
  assert.throws(
    () => seededFacet(m, { size: 0.3, seed: 1 }),
    (e: Error) =>
      /crosses itself/.test(e.message) &&
      /fan cap round vertex \d+/.test(e.message) &&
      /repair: "caps"/.test(e.message),
  );
  const { mesh, report } = seededFacet(m, {
    size: 0.3,
    seed: 1,
    repair: "caps",
  });
  assert.ok(mesh.check?.ok, String(mesh.check?.message));
  assert.equal(report.caps.length, 1);
  assert.equal(report.caps[0].rebuilt, "flat");
  assert.match(report.message, /caps rebuilt: vertex \d+ \(\d+ corners\) flat/);
});

test("the reply says when the form is made of flat faces", () => {
  const box = seededFacet(B.chamferBox(0.5, 0.08, 0.045), {
    size: 0.2,
    seed: 1,
  });
  assert.match(
    box.report.message,
    /^The form is made of flat faces \(\d+ % of its area\)/,
  );
  assert.equal(
    box.report.message.split("\n")[0].includes("size only changes"),
    true,
  );
  const blob = seededFacet(B.blob(0.06), { size: 0.25, seed: 1 });
  assert.doesNotMatch(blob.report.message, /flat faces/);
});
