// The typed point weld gives exactly what the string-keyed map it replaced gave: the same index
// per point, first-seen order, the first-seen coordinates (0 and -0 one point, NaN one value).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PointWeld } from "../../../src/core3d/backends/mesh.ts";

/** The weld as it was: `${x}|${y}|${z}` keys in a Map. */
function stringWeld(p: ArrayLike<number>) {
  const at = new Map<string, number>();
  const pos: number[] = [];
  const ids: number[] = [];
  for (let i = 0; i < p.length / 3; i++) {
    const k = `${p[i * 3]}|${p[i * 3 + 1]}|${p[i * 3 + 2]}`;
    let v = at.get(k);
    if (v === undefined) {
      v = pos.length / 3;
      at.set(k, v);
      pos.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
    }
    ids.push(v);
  }
  return { ids, pos: Float64Array.from(pos) };
}

function typedWeld(p: ArrayLike<number>, expected?: number) {
  const w = new PointWeld(expected);
  const ids: number[] = [];
  for (let i = 0; i < p.length / 3; i++)
    ids.push(w.add(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!));
  return { ids, pos: w.coords() };
}

const bits = (a: Float64Array) =>
  Array.from(new Uint32Array(a.buffer, a.byteOffset, a.length * 2));

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

test("typed weld equals the string weld on seeded soups with repeats, signed zeros and NaN", () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = seeded(seed);
    const pool: number[] = [];
    const n = 50 + Math.floor(r() * 3000);
    const pts: number[] = [];
    for (let i = 0; i < n; i++) {
      const u = r();
      if (pool.length && u < 0.5) {
        const j = Math.floor(r() * (pool.length / 3));
        pts.push(pool[j * 3]!, pool[j * 3 + 1]!, pool[j * 3 + 2]!);
        continue;
      }
      const c = () => {
        const v = r();
        if (v < 0.05) return 0;
        if (v < 0.1) return -0;
        if (v < 0.11) return NaN;
        if (v < 0.2) return Math.round(r() * 8) / 8;
        return (r() - 0.5) * 0.3;
      };
      const p = [c(), c(), c()];
      pool.push(...p);
      pts.push(...p);
    }
    const f = Float32Array.from(pts); // the library's vertices are float32
    for (const src of [pts, f]) {
      const a = stringWeld(src);
      const b = typedWeld(src, seed % 2 ? undefined : src.length / 3);
      assert.deepEqual(b.ids, a.ids, `seed ${seed}`);
      assert.deepEqual(bits(b.pos), bits(a.pos), `seed ${seed}`);
    }
  }
});

test("the first seen of 0 and -0 is kept", () => {
  const a = typedWeld([-0, 0, 1, 0, -0, 1, 0, 0, 1]);
  assert.deepEqual(a.ids, [0, 0, 0]);
  assert.ok(Object.is(a.pos[0], -0) && Object.is(a.pos[1], 0));
});
