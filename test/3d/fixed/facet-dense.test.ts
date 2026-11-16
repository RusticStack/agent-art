// Faceting a dense closed mesh into a fixed topology whose corners are dense vertices, and the
// plane loop cut that states rings before faceting. Generated shapes only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  cutLoop,
  facetDense,
  mirrorPairs,
  pointsToMesh,
} from "../../../src/core3d/soft/fixed/index.ts";
import { limbMesh } from "./shapes.ts";

const limb = () => {
  const m = limbMesh().mesh;
  return {
    P: Float64Array.from(m.positions),
    T: Uint32Array.from(m.triangles),
  };
};
const pick = (S: Float64Array, ids: ArrayLike<number>) => {
  const out = new Float64Array(ids.length * 3);
  for (let i = 0; i < ids.length; i++)
    for (let k = 0; k < 3; k++) out[i * 3 + k] = S[ids[i] * 3 + k];
  return out;
};

test("facetDense: corners are dense ids, the result is closed and valid, fewer triangles", () => {
  const { P, T } = limb();
  const r = facetDense({ positions: P, triangles: T, size: 0.03, seed: 3 });
  assert.ok(
    r.stats.triangles < T.length / 3,
    `${r.stats.triangles} < ${T.length / 3}`,
  );
  assert.ok(r.stats.valid[0], r.stats.validity[0]);
  for (const c of r.corners) assert.ok(c < P.length / 3);
  const rep = checkMesh(
    makeMesh({ positions: pick(P, r.corners), triangles: r.triangles }),
  );
  assert.ok(rep.ok, rep.message);
});

test("facetDense: same input gives the same topology; forced vertices stay", () => {
  const { P, T } = limb();
  const forced = [5, 40];
  const a = facetDense({
    positions: P,
    triangles: T,
    size: 0.03,
    seed: 7,
    forced,
  });
  const b = facetDense({
    positions: P,
    triangles: T,
    size: 0.03,
    seed: 7,
    forced,
  });
  assert.deepEqual([...a.triangles], [...b.triangles]);
  for (const f of forced) assert.ok(a.corners.includes(f), `forced ${f} kept`);
});

test("facetDense: a second shape of the same dense mesh is checked and read at the same ids", () => {
  const { P, T } = limb();
  const Q = P.map((x, i) => (i % 3 === 1 ? x * 1.1 : x));
  const r = facetDense({
    positions: P,
    triangles: T,
    check: [Q],
    size: 0.03,
    seed: 2,
  });
  assert.equal(r.stats.valid.length, 2);
  assert.ok(r.stats.valid[1], r.stats.validity[1]);
});

test("facetDense with mirror pairs gives a mirror-symmetric result", () => {
  const { P, T } = limb();
  const M = mirrorPairs(P, 1e-6);
  const r = facetDense({
    positions: P,
    triangles: T,
    size: 0.025,
    seed: 4,
    mirror: M,
  });
  const out = pick(P, r.corners);
  const pairs = mirrorPairs(out, 1e-6);
  let unpaired = 0;
  for (const p of pairs) if (p < 0) unpaired++;
  assert.ok(unpaired <= 2, `${unpaired} corners without a mirror partner`);
});

test("cutLoop: a plane across a limb becomes a closed loop of new vertices on the plane", () => {
  const { P, T } = limb();
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < P.length; i += 3)
    ((lo = Math.min(lo, P[i])), (hi = Math.max(hi, P[i])));
  const y = (lo + hi) / 2 + 0.0013;
  const cut = cutLoop(P, T, { point: [0, y, 0], normal: [0, 1, 0], radius: 1 });
  assert.ok(cut.loop.length >= 6);
  for (const v of cut.loop)
    assert.ok(Math.abs(cut.positions[v * 3 + 1] - y) < 1e-9);
  const rep = checkMesh(
    makeMesh({ positions: cut.positions, triangles: cut.triangles }),
  );
  assert.ok(rep.ok, rep.message);
  assert.equal(cut.added.length, cut.loop.length);
  assert.throws(
    () =>
      cutLoop(P, T, { point: [0, hi + 1, 0], normal: [0, 1, 0], radius: 0.5 }),
    /no closed loop/,
  );
});

test("pointsToMesh: distance of points to a surface", () => {
  const { P, T } = limb();
  const d = pointsToMesh(P, P, T, 0.05);
  for (const x of d) assert.ok(x < 1e-9);
});
