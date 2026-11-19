// The CPU renderer's id and mask passes and mask numbers (native/render): native on 1, 4 and 24
// threads with 32 and 64 px tiles against WASM, byte for byte; outline, distance transform and
// largest gap against the page's own JavaScript (studio.js), number for number. A mode whose file
// is not built (node scripts/build-native.mjs) is skipped with its reason;
// AGENT_ART_KERNELS_REQUIRE=1 turns a skip into a failure.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadKernels } from "../../../src/core3d/backends/kernels.ts";
import type {
  RasterKernels,
  RasterScene,
} from "../../../src/core3d/backends/kernels.ts";
import { hostScene } from "../../../src/core3d/backends/renderer.ts";

const require = process.env.AGENT_ART_KERNELS_REQUIRE === "1";
const here = path.dirname(fileURLToPath(import.meta.url));

function rasterOf(mode: "native" | "wasm"): RasterKernels | string {
  const k = loadKernels(mode);
  if (typeof k === "string") return k;
  return k.raster ?? `${mode} file has no renderer`;
}
const native = rasterOf("native");
const wasm = rasterOf("wasm");
const skipOf = (r: RasterKernels | string) =>
  typeof r === "string" ? (require ? false : r) : false;

const rnd = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

const I16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Column-major a * b. */
function mul(a: number[], b: number[]): number[] {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  return o;
}

/** A perspective camera at (0.3, 0.4, 3) looking at the origin, three.js conventions. */
function perspective(): number[] {
  const f = 1 / Math.tan((40 * Math.PI) / 360);
  const near = 0.1,
    far = 10;
  const P = [
    f,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) / (near - far),
    -1,
    0,
    0,
    (2 * far * near) / (near - far),
    0,
  ];
  // view: a translation and a small turn about y
  const c = Math.cos(0.1),
    s = Math.sin(0.1);
  const V = [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, -0.3, -0.4, -3, 1];
  return mul(P, V);
}

/** Random triangles (with ids) plus a dense sphere-like strip under two model matrices. */
function scene(seed: number, viewProj: number[]): RasterScene {
  const r = rnd(seed);
  const pos: number[] = [];
  const tri: number[] = [];
  const ids: number[] = [];
  for (let t = 0; t < 300; t++) {
    for (let k = 0; k < 3; k++)
      pos.push(r() * 3 - 1.5, r() * 3 - 1.5, r() * 2 - 1);
    tri.push(t * 3, t * 3 + 1, t * 3 + 2);
    ids.push(1 + (t % 70));
  }
  // a fan grid: many small triangles sharing edges
  const base = pos.length / 3;
  const n = 40;
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++)
      pos.push(
        i / n - 0.5,
        j / n - 0.5,
        0.3 * Math.sin(i * 0.4) * Math.cos(j * 0.3),
      );
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = base + j * (n + 1) + i;
      tri.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
      ids.push(200 + i, 300 + j);
    }
  const nt = tri.length / 3;
  const turn = [
    0.8, 0.6, 0, 0, -0.6, 0.8, 0, 0, 0, 0, 1, 0, 0.1, -0.2, 0.05, 1,
  ];
  return {
    pos: Float64Array.from(pos),
    tri: Uint32Array.from(tri),
    ids: Uint32Array.from(ids),
    mats: Float64Array.from([...I16, ...turn]),
    draws: Uint32Array.from([0, 300, 300, nt - 300]),
    viewProj: Float64Array.from(viewProj),
    cull: 0,
  };
}

const ORTHO = [0.6, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, -0.4, 0, 0, 0, 0, 1];

test(
  "raster: native ids equal on 1, 4 and 24 threads and 32 and 64 px tiles, and equal WASM",
  { skip: skipOf(native) || skipOf(wasm) },
  () => {
    const N = native as RasterKernels,
      W = wasm as RasterKernels;
    for (const [name, vp] of [
      ["ortho", ORTHO],
      ["perspective", perspective()],
    ] as const) {
      for (const cull of [0, 1, 2] as const) {
        const s = { ...scene(7, vp as number[]), cull };
        const w = 333,
          h = 207;
        const ref = W.ids(s, w, h);
        assert.ok(ref.covered > 1000, `${name}: covered ${ref.covered}`);
        const seen = new Set(ref.ids);
        assert.ok(seen.size > 20, `${name}: ${seen.size} ids seen`);
        for (const threads of [1, 4, 24])
          for (const tile of [32, 64]) {
            const got = N.ids(s, w, h, { threads, tile });
            assert.equal(got.covered, ref.covered, `${name} cull ${cull}`);
            assert.ok(
              Buffer.from(got.ids.buffer).equals(Buffer.from(ref.ids.buffer)),
              `${name} cull ${cull}: ids differ on ${threads} threads, ${tile} px tiles`,
            );
          }
        // the mask pass is the id pass with every id 1
        const m = N.ids({ ...s, ids: null }, w, h);
        for (let i = 0; i < w * h; i++)
          if ((m.ids[i] !== 0) !== (ref.ids[i] !== 0))
            assert.fail(`${name}: mask and ids disagree at ${i}`);
      }
    }
  },
);

/** outlineOf, edt and largestGap as studio.js defines them, taken from its source. */
function pageMeasures(): {
  outlineOf: (m: Uint8Array, w: number, h: number) => Uint8Array;
  edt: (f: Uint8Array, w: number, h: number) => Float64Array;
  largestGap: (
    a: Uint8Array,
    b: Uint8Array,
    w: number,
    h: number,
  ) => { px: number; at: number[]; side: string; outline: Uint8Array } | null;
} {
  const src = fs.readFileSync(
    path.join(
      here,
      "..",
      "..",
      "..",
      "src",
      "core3d",
      "look",
      "page",
      "studio.js",
    ),
    "utf8",
  );
  const from = src.indexOf("function outlineOf(");
  const to = src.indexOf("// ---- the CPU renderer's passes");
  assert.ok(from > 0 && to > from, "studio.js: measure functions not found");
  return new Function(
    `${src.slice(from, to)}; return { outlineOf, edt, largestGap };`,
  )();
}

function blob(seed: number, w: number, h: number): Uint8Array {
  const r = rnd(seed);
  const m = new Uint8Array(w * h);
  const discs = Array.from({ length: 5 }, () => [
    r() * w,
    r() * h,
    5 + r() * 25,
  ]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (const [cx, cy, rad] of discs)
        if ((x - cx) ** 2 + (y - cy) ** 2 < rad * rad) m[y * w + x] = 1;
  return m;
}

for (const [mode, r] of [
  ["native", native],
  ["wasm", wasm],
] as const)
  test(
    `measure (${mode}): outline, distance transform and largest gap equal the page's JavaScript`,
    { skip: skipOf(r) },
    () => {
      const R = r as RasterKernels;
      const js = pageMeasures();
      const w = 157,
        h = 121;
      for (let seed = 1; seed <= 6; seed++) {
        const a = blob(seed, w, h),
          b = blob(seed + 100, w, h);
        assert.deepEqual(R.outline(a, w, h), js.outlineOf(a, w, h));
        const o = js.outlineOf(a, w, h);
        const d = R.edt(o, w, h),
          dj = js.edt(o, w, h);
        assert.ok(
          Buffer.from(d.buffer).equals(Buffer.from(dj.buffer)),
          `edt bits differ, seed ${seed}`,
        );
        const g = R.gap(a, b, w, h),
          gj = js.largestGap(a, b, w, h)!;
        assert.ok(g.gap && gj);
        assert.equal(g.gap.px, gj.px);
        assert.deepEqual([g.gap.x, g.gap.y], gj.at);
        assert.equal(g.gap.onModel ? "model" : "reference", gj.side);
        assert.deepEqual(g.outline, gj.outline);
      }
      // an empty mask has no gap
      assert.equal(R.gap(new Uint8Array(w * h), blob(1, w, h), w, h).gap, null);
    },
  );

test("raster host: page draws join into one scene with offset indices", () => {
  const b = (a: ArrayBufferView) =>
    Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString("base64");
  const g = new Map();
  const tri = Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const s = hostScene(
    g,
    [
      { key: "a", matrix: I16, pos: b(tri), ids: b(Uint32Array.from([5])) },
      {
        key: "b",
        matrix: I16,
        pos: b(Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0])),
        tri: b(Uint32Array.from([0, 1, 2, 1, 3, 2])),
      },
    ],
    I16,
    true,
  );
  assert.deepEqual([...s.tri], [0, 1, 2, 3, 4, 5, 4, 6, 5]);
  assert.deepEqual([...s.ids!], [5, 1, 1]);
  assert.deepEqual([...s.draws], [0, 1, 1, 2]);
  // geometry is kept for the sheet: a later pass sends matrices only
  const again = hostScene(g, [{ key: "a", matrix: I16 }], I16, false);
  assert.equal(again.pos.length, 9);
  assert.equal(again.ids, null);
});
