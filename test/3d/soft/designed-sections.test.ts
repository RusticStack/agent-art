// Designed sections: a section family stated by a few numbers (flat top, flat bottom, shoulder
// height, flat side, corner sharpness), the numbers proposed from a traced section with the
// distance, blended smoothly between key stations: one key changed changes the body smoothly.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  designedHalf,
  halfDistance,
  proposeParams,
  paramsAt,
  clampParams,
} from "../../../src/core3d/soft/designed.ts";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { outlineNumbers } from "../../../src/core3d/compare/outlines.ts";
import { craftReferences } from "./viewcraft.ts";
import { rng } from "../ref/noisytrace.ts";

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "designed-"));

test("the numbers of a designed section are found again from a noisy trace of it", () => {
  const truth = {
    shoulder: 0.4,
    top: 0.35,
    belly: 0.15,
    n: 4,
    n_bottom: 2.2,
    side: 0.02,
  };
  const r = rng(5);
  const traced = designedHalf(truth).pts.map(([u, v]): [number, number] => [
    u + (r() - 0.5) * 0.02,
    v + (r() - 0.5) * 0.02,
  ]);
  const p = proposeParams(traced);
  assert.ok(
    Math.abs(p.params.shoulder - truth.shoulder) < 0.08,
    `shoulder ${p.params.shoulder}`,
  );
  assert.ok(Math.abs(p.params.top - truth.top) < 0.1, `top ${p.params.top}`);
  assert.ok(
    p.median < 0.02 && p.max < 0.06,
    `median ${p.median}, max ${p.max}`,
  );
  // a stated number is held
  const held = proposeParams(traced, { shoulder: 0.6 });
  assert.equal(held.params.shoulder, 0.6);
  // halves have one fixed list of point names whatever the numbers (the loft joins by name)
  assert.deepEqual(
    designedHalf({ n: 8 }).names,
    designedHalf({ top: 0.02 }).names,
  );
  // blending between keys stays inside the keys' range (monotone, no overshoot)
  const keys = [
    { z: -2, p: clampParams({ shoulder: 0.3 }) },
    { z: 0, p: clampParams({ shoulder: 0.7 }) },
    { z: 2, p: clampParams({ shoulder: 0.7 }) },
  ];
  for (let z = -2; z <= 2; z += 0.1) {
    const s = paramsAt(keys, z).shoulder;
    assert.ok(s >= 0.3 - 1e-9 && s <= 0.7 + 1e-9, `shoulder ${s} at z ${z}`);
  }
  assert.ok(
    halfDistance(designedHalf(truth).pts, designedHalf(truth).pts).max < 1e-9,
  );
});

test("a pod with designed sections proposed from its front and rear outlines: valid, near both views, smooth to change", () => {
  const set = craftReferences(dir(), { origin: true, v3: true });
  const spec = {
    plan: "top_pod",
    profile: "left_pod",
    centre: "own" as const,
    section: {
      family: "designed" as const,
      keys: [
        { at: "front" as const, ref: "front_pod" },
        { at: "rear" as const, ref: "back_pod" },
      ],
    },
  };
  const b = buildFromViews("pod", spec, { refs: set.refs });
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const rep = b.report.join("\n");
  assert.match(
    rep,
    /section key 1 at z -?[\d.]+: proposed from (front|back)_pod: shoulder [\d.]+, top [\d.]+, belly [\d.]+, n [\d.]+, n_bottom [\d.]+, side [\d.]+; matches \w+ with median [\d.]+ m, largest [\d.]+ m/,
  );
  const g = outlineNumbers(b.mesh, set.refs, [
    { outline: "front_pod" },
    { outline: "top_pod" },
    { outline: "left_pod" },
  ]).gaps;
  for (const x of g)
    assert.ok(x.overlap > 0.85, `${x.outline} overlap ${x.overlap}`);
  // one key changed: the body moves most at that key and less and less away from it
  const keys3 = (shoulder: number) => ({
    ...spec,
    stations: "even" as const,
    section: {
      family: "designed" as const,
      keys: [
        { at: "rear" as const, shoulder: 0.5 },
        { at: 0, shoulder },
        { at: "front" as const, shoulder: 0.5 },
      ],
    },
  });
  const a = buildFromViews("pod", keys3(0.5), { refs: set.refs });
  const c = buildFromViews("pod", keys3(0.65), { refs: set.refs });
  assert.equal(a.mesh.positions.length, c.mesh.positions.length);
  const moveAt = new Map<number, number>();
  for (let i = 0; i < a.mesh.positions.length; i += 3) {
    const z = Math.round(a.mesh.positions[i + 2] * 1000) / 1000;
    const d = Math.hypot(
      a.mesh.positions[i] - c.mesh.positions[i],
      a.mesh.positions[i + 1] - c.mesh.positions[i + 1],
    );
    moveAt.set(z, Math.max(moveAt.get(z) ?? 0, d));
  }
  const rows = [...moveAt.entries()].sort((p, q) => p[0] - q[0]);
  const peak = rows.reduce((m, r) => (r[1] > m[1] ? r : m));
  assert.ok(Math.abs(peak[0]) < 1.0, `largest move at z ${peak[0]}`);
  // falls off monotonically on both sides of the key (within a millimetre)
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] <= peak[0])
      assert.ok(
        rows[i][1] >= rows[i - 1][1] - 1e-3,
        `rises towards the key at z ${rows[i][0]}`,
      );
    else
      assert.ok(
        rows[i][1] <= rows[i - 1][1] + 1e-3,
        `falls away from the key at z ${rows[i][0]}`,
      );
  }
  assert.ok(
    rows[0][1] < 0.05 * peak[1] && rows[rows.length - 1][1] < 0.05 * peak[1],
    JSON.stringify(rows),
  );
});
