// Weathering: one call that ages any material the same way: fresh warmer, silvered greyer on the
// exposed fibres, damp darker and glossier, mossy green in the recesses; refused states say what works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const doc = (state: string | null, base: object) =>
  ({
    size: 0.5,
    resolution: 192,
    seed: 4,
    layers: [
      { id: "fill", kind: "fill", colour: "#3a2418" },
      base,
      ...(state ? [{ id: "age", kind: "weather", state, amount: 1 }] : []),
    ],
  }) as never;

const BASES = {
  wood: {
    id: "w",
    kind: "wood",
    cut: "flat",
    colours: ["#b07a52", "#8a5a3c"],
    checks: { count: 3 },
  },
  boards: {
    id: "b",
    kind: "boards",
    along: "x",
    width_mm: [120, 160],
    length_mm: [400, 900],
    colours: ["#9e6a48", "#b07a52"],
  },
  rope: {
    id: "r",
    kind: "rope",
    strands: 3,
    lay_mm: 60,
    colours: ["#8a6a4a", "#a08060"],
  },
};

const stats = (r: ReturnType<typeof bakeTileDoc>) => {
  const c = r.field.colour,
    n = c.length / 3;
  let L = 0,
    sat = 0,
    green = 0,
    rough = 0;
  for (let i = 0; i < n; i++) {
    const R = c[i * 3],
      G = c[i * 3 + 1],
      B = c[i * 3 + 2];
    L += 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const mx = Math.max(R, G, B),
      mn = Math.min(R, G, B);
    sat += mx > 0 ? (mx - mn) / mx : 0;
    if (G > R && G > B) green++;
    rough += r.field.rough[i];
  }
  return { L: L / n, sat: sat / n, green: green / n, rough: rough / n };
};

test("the same call ages every material the same way", () => {
  for (const [name, base] of Object.entries(BASES)) {
    const raw = stats(bakeTileDoc(doc(null, base)));
    const fresh = stats(bakeTileDoc(doc("fresh", base)));
    const silver = stats(bakeTileDoc(doc("silvered", base)));
    const damp = stats(bakeTileDoc(doc("damp", base)));
    const mossy = stats(bakeTileDoc(doc("mossy", base)));
    assert.ok(
      fresh.sat > raw.sat,
      `${name}: fresh ${fresh.sat} more saturated than ${raw.sat}`,
    );
    assert.ok(
      silver.sat < raw.sat * 0.7,
      `${name}: silvered ${silver.sat} greyer than ${raw.sat}`,
    );
    assert.ok(silver.rough > raw.rough, `${name}: silvered rougher`);
    assert.ok(
      damp.L < raw.L * 0.85,
      `${name}: damp ${damp.L} darker than ${raw.L}`,
    );
    assert.ok(damp.rough < raw.rough - 0.1, `${name}: damp glossier`);
    assert.ok(
      mossy.green > raw.green + 0.03,
      `${name}: mossy green share ${mossy.green}`,
    );
  }
});

test("silvering follows the exposure: high points greyer than the recesses", () => {
  const r = bakeTileDoc(doc("silvered", BASES.boards));
  const f = r.field;
  const idx = Array.from(f.height.keys()).sort(
    (a, b) => f.height[a] - f.height[b],
  );
  const sat = (i: number) => {
    const R = f.colour[i * 3],
      G = f.colour[i * 3 + 1],
      B = f.colour[i * 3 + 2];
    const mx = Math.max(R, G, B);
    return mx > 0 ? (mx - Math.min(R, G, B)) / mx : 0;
  };
  const k = Math.floor(idx.length / 10);
  let lo = 0,
    hi = 0;
  for (let j = 0; j < k; j++) {
    lo += sat(idx[j]);
    hi += sat(idx[idx.length - 1 - j]);
  }
  assert.ok(hi < lo, `tops ${hi / k} greyer than gaps ${lo / k}`);
  assert.match(r.lines.join("\n"), /weather "age": silvered at 100 %/);
});

test("an unknown state is refused with the list", () => {
  assert.throws(
    () => bakeTileDoc(doc("rotten", BASES.wood)),
    /state "rotten" is not one of fresh, silvered, damp, mossy/,
  );
});
