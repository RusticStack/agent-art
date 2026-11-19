// The stacks of compose are composited as they are built (LayerFold) and their layers share one
// picture (scratchLayers); the bake pads its triangle map in place. Each must give the bytes of
// the routine it replaced: `compositeLayers` of the whole stack (src/base/layers.js, kept as it
// is) and padding a copy of the map.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compositeLayers, Layer } from "../../../src/base/layers.js";
import { BLEND_MODES } from "../../../src/base/numeric.js";
import { LayerFold, scratchLayers } from "../../../src/core3d/surface/fold.ts";
import { padFrom, padSources } from "../../../src/core3d/surface/raster.ts";

/** A small seeded generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The bottom layer compose used to push: `rgb` at full alpha everywhere. */
function bottom(N: number, rgb: number[]): Layer {
  const l = new Layer("base", 0, 0);
  const d = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) d.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
  l.data = d;
  return l;
}

test("a fold gives compositeLayers' bytes after every push: all blend modes, opacity, hidden layers, partial alpha", () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = rng(seed);
    const N = 1 + Math.floor(r() * 900);
    const rgb = [r() * 255, r() * 255, r() * 255].map((v, k) =>
      // the stacks start from rounded and from unrounded values (a material's roughness times 255)
      k === 0 ? Math.round(v) : v,
    );
    const stack: Layer[] = [bottom(N, rgb)];
    const fold = new LayerFold(N, rgb);
    assert.deepEqual(
      fold.copy(),
      compositeLayers(stack, N * 4),
      `seed ${seed} bottom`,
    );
    const layers = 1 + Math.floor(r() * 8);
    for (let k = 0; k < layers; k++) {
      const l = new Layer(`l${k}`, N, 1);
      for (let i = 0; i < N; i++) {
        if (r() < 0.3) continue;
        l.data[i * 4] = r() * 256;
        l.data[i * 4 + 1] = r() * 256;
        l.data[i * 4 + 2] = r() * 256;
        l.data[i * 4 + 3] = r() < 0.4 ? 255 : r() * 256;
      }
      l.blend =
        r() < 0.5
          ? "normal"
          : BLEND_MODES[Math.floor(r() * BLEND_MODES.length)];
      if (r() < 0.3) l.opacity = r();
      if (r() < 0.1) l.visible = false;
      stack.push(l);
      fold.push(l);
      assert.deepEqual(
        fold.copy(),
        compositeLayers(stack, N * 4),
        `seed ${seed} layer ${k} (${l.blend})`,
      );
    }
    assert.deepEqual(fold.out, compositeLayers(stack, N * 4));
  }
});

test("a fold over a transparent start matches a blend layer laid on nothing (the blend skip)", () => {
  const N = 4;
  const fold = new LayerFold(N, [10, 20, 30]);
  const l = new Layer("m", N, 1);
  l.data.set([200, 100, 50, 128, 0, 0, 0, 0, 255, 255, 255, 255, 1, 2, 3, 4]);
  l.blend = "multiply";
  fold.push(l);
  assert.deepEqual(
    fold.out,
    compositeLayers([bottom(N, [10, 20, 30]), l], N * 4),
  );
});

test("scratch layers: each is cleared, as a new layer, and shares the one picture", () => {
  const make = scratchLayers(3);
  const a = make("a");
  assert.equal(a.data.length, 12);
  assert.ok(a.data.every((v) => v === 0));
  assert.equal(a.visible, true);
  assert.equal(a.opacity, 1);
  assert.equal(a.blend, "normal");
  a.data.fill(7);
  a.blend = "multiply";
  const b = make("b");
  assert.equal(b.name, "b");
  assert.equal(b.blend, "normal");
  assert.ok(b.data.every((v) => v === 0));
  assert.equal(b.data, a.data);
  // folding scratch layers one at a time is the stack of separate layers
  const fold = new LayerFold(3, [50, 60, 70]);
  const stack: Layer[] = [bottom(3, [50, 60, 70])];
  for (const [rgba, blend] of [
    [[1, 2, 3, 100, 9, 9, 9, 255, 0, 0, 0, 0], "normal"],
    [[200, 200, 200, 255, 30, 40, 50, 60, 70, 80, 90, 100], "screen"],
  ] as const) {
    const s = make("s");
    s.data.set(rgba);
    s.blend = blend;
    fold.push(s);
    const own = new Layer("s", 3, 1, rgba);
    own.blend = blend;
    stack.push(own);
  }
  assert.deepEqual(fold.out, compositeLayers(stack, 12));
});

test("padding a map in place gives the bytes of padding a copy (the bake's triangle map)", () => {
  for (let seed = 1; seed <= 8; seed++) {
    const r = rng(seed);
    const S = 8 + Math.floor(r() * 40);
    const N = S * S;
    const filled = new Uint8Array(N);
    const tri = new Int32Array(N).fill(-1);
    for (let i = 0; i < N; i++)
      if (r() < 0.35) {
        filled[i] = 1;
        tri[i] = Math.floor(r() * 500);
      }
    const src = padSources(filled, S, 1 + Math.floor(r() * 6));
    // the replaced routine, verbatim: const triPad = tri.slice(); padFrom(triPad, 1, src);
    const triPad = tri.slice();
    const haveCopy = padFrom(triPad, 1, src);
    const haveIn = padFrom(tri, 1, src);
    assert.deepEqual(tri, triPad, `seed ${seed}`);
    assert.deepEqual(haveIn, haveCopy);
  }
});
