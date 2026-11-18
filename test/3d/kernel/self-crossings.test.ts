// The crossing counter's own entry: the self-intersection pass alone gives the same count and the
// same listed pairs, in the same order, as checkMesh, on seeded random triangle soups.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import {
  checkMesh,
  selfCrossings,
} from "../../../src/core3d/kernel/mesh/validity.ts";

const rnd = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

test("selfCrossings matches checkMesh's self-intersection faults on random soups", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = rnd(seed);
    const n = 60 + Math.floor(r() * 200);
    const P = new Float64Array(n * 9);
    for (let t = 0; t < n; t++) {
      const c = [r(), r(), r()];
      for (let k = 0; k < 3; k++)
        for (let a = 0; a < 3; a++)
          P[t * 9 + k * 3 + a] = c[a] + (r() - 0.5) * 0.3;
    }
    // some shared corners, so the weld matters
    for (let t = 1; t < n; t += 7)
      for (let a = 0; a < 3; a++) P[t * 9 + a] = P[(t - 1) * 9 + a];
    const T = Uint32Array.from({ length: n * 3 }, (_, i) => i);
    const m = makeMesh({ positions: P, triangles: T });
    for (const limit of [5, 100000]) {
      const full = checkMesh(m, { listLimit: limit });
      const own = selfCrossings(m, limit);
      assert.equal(own.count, full.counts["self-intersection"]);
      const want = full.faults
        .filter((f) => f.kind === "self-intersection")
        .map((f) => ({ triangles: f.triangles, at: f.at }));
      assert.equal(JSON.stringify(own.pairs), JSON.stringify(want));
      assert.ok(own.count > 0, `seed ${seed} has crossings`);
    }
  }
});
