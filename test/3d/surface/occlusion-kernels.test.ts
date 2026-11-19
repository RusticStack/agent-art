// The occlusion bake's rays: the flat ray tree against the tree it replaced, and the occlusion
// kernel in TypeScript, WASM and native (1, 4 and 24 threads), every count and every baked map
// byte for byte. A kernel file that is not built (node scripts/build-native.mjs) is skipped with
// its reason; AGENT_ART_KERNELS_REQUIRE=1 turns a skip into a failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Bvh } from "../../../src/core3d/surface/bvh.ts";
import { bake, occlusionOpen } from "../../../src/core3d/surface/bake.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import type { Kernels } from "../../../src/core3d/backends/kernels.ts";
import {
  loadKernels,
  useKernels,
} from "../../../src/core3d/backends/kernels.ts";
import { BvhReference } from "./bvh-reference.ts";
import { block, round } from "./solids.ts";

const rnd = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

const require = process.env.AGENT_ART_KERNELS_REQUIRE === "1";
const modes = (["native", "wasm"] as const).map((name) => ({
  name,
  k: loadKernels(name),
}));
const built = (): { name: string; k: Kernels }[] => {
  const out: { name: string; k: Kernels }[] = [];
  for (const m of modes) {
    if (typeof m.k === "string") {
      if (require) assert.fail(`${m.name}: ${m.k}`);
      continue;
    }
    out.push({ name: m.name, k: m.k });
  }
  return out;
};

/** A soup of small triangles in the unit cube, plus a closed axis-aligned box (flat tree boxes). */
function soup(seed: number, n: number): { P: Float64Array; T: Uint32Array } {
  const r = rnd(seed);
  const P: number[] = [];
  const T: number[] = [];
  for (let t = 0; t < n; t++) {
    const c = [r(), r(), r()];
    for (let k = 0; k < 3; k++)
      P.push(
        c[0] + (r() - 0.5) * 0.2,
        c[1] + (r() - 0.5) * 0.2,
        c[2] + (r() - 0.5) * 0.2,
      );
    T.push(t * 3, t * 3 + 1, t * 3 + 2);
  }
  // a box from 0.25 to 0.75, two triangles a side, sharing corners (rays along its faces)
  const b = P.length / 3;
  for (let i = 0; i < 8; i++)
    P.push(i & 1 ? 0.75 : 0.25, i & 2 ? 0.75 : 0.25, i & 4 ? 0.75 : 0.25);
  const quads = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  for (const q of quads)
    T.push(b + q[0], b + q[1], b + q[2], b + q[0], b + q[2], b + q[3]);
  return { P: Float64Array.from(P), T: Uint32Array.from(T) };
}

/** Rays: random, along axes, through box corners and edges, and with zero components. */
function rays(seed: number, n: number): number[][] {
  const r = rnd(seed);
  const out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const o = [r() * 1.2 - 0.1, r() * 1.2 - 0.1, r() * 1.2 - 0.1];
    let d = [r() - 0.5, r() - 0.5, r() - 0.5];
    if (i % 5 === 1)
      d = [
        [1, 0, 0],
        [0, -1, 0],
        [0, 0, 1],
        [-0, 1, 0],
      ][i % 4];
    if (i % 7 === 3) {
      o[0] = 0.25;
      o[1] = 0.25 + r() * 0.5;
    }
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    out.push([...o, d[0] / l, d[1] / l, d[2] / l, i % 3 === 0 ? 0.05 : 2]);
  }
  return out;
}

test("the flat ray tree answers every ray as the tree it replaced (any hit, nearest hit)", () => {
  for (const seed of [1, 2, 3]) {
    const { P, T } = soup(seed, 300 + seed * 211);
    const a = new Bvh(P, T);
    const ref = new BvhReference(P, T);
    for (const q of rays(seed * 7, 20000)) {
      const [ox, oy, oz, dx, dy, dz, tmax] = q;
      assert.equal(
        a.anyHit(ox, oy, oz, dx, dy, dz, tmax),
        ref.anyHit(ox, oy, oz, dx, dy, dz, tmax),
      );
      const h = a.firstHit(ox, oy, oz, dx, dy, dz, tmax);
      const g = ref.firstHit(ox, oy, oz, dx, dy, dz, tmax);
      assert.equal(h.tri, g.tri);
      assert.ok(Object.is(h.s, g.s));
    }
  }
});

test("occlusion counts are the same in TypeScript, WASM and native on 1, 4 and 24 threads", () => {
  for (const seed of [4, 5]) {
    const { P, T } = soup(seed, 900);
    const bvh = new Bvh(P, T);
    const r = rnd(seed * 13);
    const n = 3000;
    const position = new Float32Array(n * 3);
    const normal = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const v = [r() - 0.5, r() - 0.5, r() - 0.5];
      if (i % 9 === 0) v.splice(0, 3, 1, 0, 0);
      const l = Math.hypot(v[0], v[1], v[2]) || 1;
      for (let k = 0; k < 3; k++) {
        position[i * 3 + k] = r();
        normal[i * 3 + k] = v[k] / l;
      }
    }
    // every texel but a few, out of order
    const list = Int32Array.from({ length: n - 7 }, (_, i) => (i * 7919) % n);
    const dirs = new Float64Array(16 * 3);
    for (let i = 0; i < 16; i++) {
      const u = (i + 0.5) / 16;
      dirs[i * 3] = Math.sqrt(u) * Math.cos(i * 2.399963229728653);
      dirs[i * 3 + 1] = Math.sqrt(u) * Math.sin(i * 2.399963229728653);
      dirs[i * 3 + 2] = Math.sqrt(1 - u);
    }
    const ts = occlusionOpen(
      bvh,
      list,
      position,
      normal,
      dirs,
      1e-6,
      seed,
      0.3,
      null,
    );
    let some = 0;
    for (const v of ts) if (v > 0 && v < 16) some++;
    assert.ok(
      some > 100,
      `only ${some} texels partly open: the case tests too little`,
    );
    for (const m of built()) {
      for (const threads of m.name === "native" ? [1, 4, 24] : [1]) {
        const got = occlusionOpen(
          bvh,
          list,
          position,
          normal,
          dirs,
          1e-6,
          seed,
          0.3,
          m.k,
          threads,
        );
        assert.deepEqual(got, ts, `${m.name}, ${threads} threads`);
      }
    }
  }
});

const hashes = (b: ReturnType<typeof bake>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const k of [
    "covered",
    "filled",
    "tri",
    "face",
    "region",
    "position",
    "normal",
    "occlusion",
    "curvature",
  ] as const) {
    const a = b[k];
    out[k] = createHash("sha256")
      .update(new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
      .digest("hex");
  }
  return out;
};

test("every baked map is byte-equal in TypeScript, WASM and native on 1, 4 and 24 threads", async () => {
  const cases = [
    { mesh: (await round()).mesh, size: 256, occlusion: { rays: 16 } },
    { mesh: (await block()).mesh, size: 192, occlusion: { rays: 12, step: 2 } },
  ];
  const prevThreads = process.env.AGENT_ART_THREADS;
  const prev = useKernels(null);
  try {
    for (const c of cases) {
      const l = unwrap(c.mesh, { size: c.size });
      useKernels(null);
      const ts = hashes(bake(c.mesh, l, { occlusion: c.occlusion }));
      for (const m of built()) {
        useKernels(m.k);
        for (const threads of m.name === "native" ? ["1", "4", "24"] : ["1"]) {
          process.env.AGENT_ART_THREADS = threads;
          assert.deepEqual(
            hashes(bake(c.mesh, l, { occlusion: c.occlusion })),
            ts,
            `${m.name}, ${threads} threads, ${c.size} px`,
          );
        }
      }
    }
  } finally {
    useKernels(prev);
    if (prevThreads === undefined) delete process.env.AGENT_ART_THREADS;
    else process.env.AGENT_ART_THREADS = prevThreads;
  }
});
