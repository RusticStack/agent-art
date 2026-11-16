// Polymer, rubber and cloth: pebble stipple on a cell layout (round pebbles of mixed size, not a
// grid), a parting line as a thin raised flash, handling polish, a tape wrapped in overlapping
// turns with frayed ends, a weave; never metal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, round } from "./solids.ts";

async function on(shape: typeof round, size = 1024) {
  const { mesh } = await shape();
  const l = unwrap(mesh, { size });
  const b = bake(mesh, l, { occlusion: false });
  const run = (polymer: object, extra: Partial<LayerSpec> = {}) =>
    compose(
      mesh,
      l,
      b,
      [
        {
          id: "p",
          kind: "polymer",
          colour: "#303438",
          polymer,
          ...extra,
        } as LayerSpec,
      ],
      { showMasks: true },
    );
  return { b, run, l };
}

test("polymer: stipple pebbles lie on cells, not a grid; a parting line is a raised line on its plane; polish lowers roughness", async () => {
  const { b, run } = await on(block);
  const f = run({ grain: false, stipple: { size_mm: 1, depth_mm: 0.2 } });
  const h = f.height!;
  // pebble tops: local height maxima over the top face; their spacing varies (a grid would not)
  const key = (x: number, z: number) =>
    `${Math.round(x / 0.0001)},${Math.round(z / 0.0001)}`;
  const top = new Map<string, number>();
  for (let i = 0; i < h.length; i++)
    if (
      b.covered[i] &&
      b.normal[i * 3 + 1] > 0.99 &&
      b.position[i * 3 + 1] > 0.049
    )
      top.set(key(b.position[i * 3], b.position[i * 3 + 2]), h[i]);
  const peaks: [number, number][] = [];
  for (const [k, v] of top) {
    if (v < 0.00008) continue;
    const [x, z] = k.split(",").map(Number);
    let max = true;
    for (let dx = -2; dx <= 2 && max; dx++)
      for (let dz = -2; dz <= 2; dz++) {
        const w = top.get(`${x + dx},${z + dz}`);
        if (w !== undefined && w > v) {
          max = false;
          break;
        }
      }
    if (max) peaks.push([x * 0.0001, z * 0.0001]);
  }
  assert.ok(peaks.length > 100, `pebbles ${peaks.length}`);
  const nn = peaks.slice(0, 300).map(([x, z]) => {
    let d = Infinity;
    for (const [x2, z2] of peaks) {
      const e = Math.hypot(x - x2, z - z2);
      if (e > 1e-6 && e < d) d = e;
    }
    return d;
  });
  const m = nn.reduce((s, v) => s + v, 0) / nn.length;
  const sd = Math.sqrt(nn.reduce((s, v) => s + (v - m) ** 2, 0) / nn.length);
  assert.ok(m > 0.0004 && m < 0.0012, `mean spacing ${m}`);
  assert.ok(sd / m > 0.15, `spacing varies: ${sd / m}`);
  for (let i = 0; i < b.covered.length; i++)
    if (b.covered[i]) assert.equal(f.metallicRoughness[i * 4 + 2], 0);
  // parting line at y 25 mm: raised only within its width
  const p = run({
    grain: false,
    parting: {
      point: [0, 0.025, 0],
      normal: [0, 1, 0],
      width_mm: 0.4,
      height_mm: 0.05,
    },
  });
  let ridge = 0;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i]) continue;
    const y = b.position[i * 3 + 1];
    if (Math.abs(y - 0.025) < 0.0001 && p.height![i] > 0.00004) ridge++;
    if (Math.abs(y - 0.025) > 0.0006) assert.ok(!(p.height![i] > 0.000001));
  }
  assert.ok(ridge > 50, `ridge texels ${ridge}`);
  const pol = run({
    grain: false,
    polish: { mask: { height: { axis: "y", from: 0.03, to: 1 } }, amount: 0.8 },
  });
  let smooth = 0;
  for (let i = 0; i < b.covered.length; i++)
    if (
      b.covered[i] &&
      b.position[i * 3 + 1] > 0.032 &&
      pol.metallicRoughness[i * 4 + 1] < 0.7 * 255 * 0.6
    )
      smooth++;
  assert.ok(smooth > 1000);
  assert.throws(() => run({}, { metallic: 1 }), /polymer is not a metal/);
});

test("polymer: a tape wraps round its axis in overlapping turns (one and two layers), frays at its ends, nothing past them", async () => {
  const { b, run } = await on(round);
  const f = run({
    grain: false,
    tape: {
      from: [0, 0, 0.02],
      to: [0, 0, 0.06],
      width_mm: 8,
      pitch_mm: 6,
      thickness_mm: 0.3,
      fray_mm: 1.5,
    },
  });
  const h = f.height!;
  let one = 0,
    two = 0,
    past = 0,
    frayed = 0;
  for (let i = 0; i < h.length; i++) {
    if (!b.covered[i] || Math.abs(b.normal[i * 3 + 2]) > 0.3) continue;
    const z = b.position[i * 3 + 2];
    if (z > 0.025 && z < 0.055) {
      if (Math.abs(h[i] - 0.0003) < 0.00008) one++;
      if (Math.abs(h[i] - 0.0006) < 0.00008) two++;
    }
    if (z < 0.018 || z > 0.062) if (f.masks!["p.tape"][i] > 0) past++;
    if (f.masks!["p.fray"][i] > 0) frayed++;
  }
  assert.ok(one > 200 && two > 200, `one layer ${one}, two ${two}`);
  assert.equal(past, 0);
  assert.ok(frayed > 50);
  assert.match(
    f.effects[0],
    /polymer "p": tape on \d+ texels round .* \(\d+ turns overlapping, fray on \d+ texels/,
  );
  assert.throws(
    () =>
      run({
        tape: { from: [0, 0, 0], to: [0, 0, 0.05], width_mm: 6, pitch_mm: 8 },
      }),
    /pitch_mm 8 must be under width_mm 6/,
  );
  // a weave: thread relief both ways
  const w = run({ grain: false, weave: { pitch_mm: 1, depth_mm: 0.1 } });
  assert.ok(
    w.height &&
      w.height.some((v) => v > 0.00003) &&
      w.height.some((v) => v < -0.00003),
  );
});
