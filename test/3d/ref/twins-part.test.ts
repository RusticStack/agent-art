// Twins from the right part: marks carry a part; a mark's twin candidates of the same part come
// first, each with the pair residual and lifted place it would give; a candidate already in a pair
// is said to be; a lifted pair far over the others' rms is named at once. On the generated craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import { camBasis, groupRender } from "../../../src/core3d/ref/campairs.ts";
import { projectB, type Px } from "../../../src/core3d/ref/symmetry.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { craft } from "./craft.ts";

type V3 = [number, number, number];
const W = 1200;
const H = 700;
const TRUTH: CamParams = {
  az: 50,
  el: 30,
  roll: 3,
  distance: 11,
  fov: 40,
  sx: 0,
  sy: 0,
};
const C = craft();
const B = camBasis(TRUTH, meshCentre(C.mesh).centre, W, H);
const BODY: [string, V3][] = [
  ["hull_top_front", [0.6, 0.25, 2]],
  ["hull_top_rear", [0.6, 0.25, -3]],
  ["canopy_top_front", [0.3, 0.6, 1.6]],
  ["canopy_top_rear", [0.3, 0.6, 0.4]],
  ["nose_top_front", [0.35, 0.1, 3.4]],
  ["tail_top_rear", [0.45, 0.75, -3]],
  ["tail_top_front", [0.45, 0.75, -2]],
];
const POD: [string, V3][] = [
  ["pod_top_front", [1.9, 0.15, 0.6]],
  ["pod_bottom_front", [1.9, -0.35, 0.6]],
  ["pod_top_rear", [1.9, 0.15, -2.4]],
];

test("twin candidates of the same part come first with residuals; duplicates named; a wrong pair named at once", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-twins-"));
  try {
    const { ids } = groupRender(
      C.mesh,
      C.part,
      TRUTH,
      meshCentre(C.mesh).centre,
      W,
      H,
      1,
    );
    const data = new Uint8Array(W * H * 3);
    for (let i = 0; i < W * H; i++)
      data.fill(
        ids[i] < 0 ? 40 : 110 + ((ids[i] * 37) % 120),
        i * 3,
        i * 3 + 3,
      );
    const pic = path.join(dir, "craft.png");
    fs.writeFileSync(
      pic,
      await encodePng({ width: W, height: H, channels: 3, data }),
    );
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "perspective" });
    const marks = (list: [string, V3][]) => {
      const o: Record<string, Px> = {};
      for (const [n, X] of list) {
        o[`${n}_l`] = projectB(B, X)!;
        o[`${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
      }
      return o;
    };
    let r = await run(state, {
      op: "points",
      points: {
        ...marks(BODY),
        nose_mid: projectB(B, [0, 0.1, 3.4])!,
        canopy_mid: projectB(B, [0, 0.6, 1.6])!,
      },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, { op: "points", part: "pod", points: marks(POD) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.part, "pod");
    // a new pod mark whose twin is to be found (the far pod's inner top rear corner shows)
    r = await run(state, {
      op: "points",
      part: "pod",
      points: { pod_in_top_rear_l: projectB(B, [1.3, 0.15, -2.4])! },
    });
    const all = [...BODY, ...POD];
    r = await run(state, {
      op: "camera",
      mirror: all.map(([n]) => ({ name: n, left: `${n}_l`, right: `${n}_r` })),
      centre: ["nose_mid", "canopy_mid"],
      along: [{ from: "hull_top_rear", to: "hull_top_front", axis: "z" }],
      length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
      origin: "nose_mid",
      shift: false,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    // twin candidates near the line through the pod mark toward the x vanishing point
    r = await run(state, {
      op: "suggest",
      rect: [0, 0, W, H],
      max: 200,
      twin_of: "pod_in_top_rear_l",
      within: 6,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const list = r.twin_candidates as string[];
    assert.ok(list.length >= 1, JSON.stringify(r));
    const truth = projectB(B, [-1.3, 0.15, -2.4])!;
    // the true twin is listed as the same part, with the place it lifts to (solver frame: origin
    // at the nose mark)
    const hit = list.find((s) => {
      const m = /\[([\d.]+), ([\d.]+)\]/.exec(s)!;
      return Math.hypot(Number(m[1]) - truth[0], Number(m[2]) - truth[1]) < 1.5;
    });
    assert.ok(hit, JSON.stringify(list));
    assert.match(hit!, /: same part, pair residual [\d.]+ px, lifts to \[/);
    const at = /lifts to \[([-\d.]+), ([-\d.]+), ([-\d.]+)\]/
      .exec(hit!)!
      .slice(1)
      .map(Number);
    assert.ok(Math.hypot(at[0] - 1.3, at[1] - 0.05, at[2] + 5.8) < 0.05, hit);
    // same part first, then other parts, then candidates already in a pair
    const rank = (s: string) =>
      /already a mark/.test(s) ? 2 : /: same part,/.test(s) ? 0 : 1;
    const ranks = list.map(rank);
    assert.deepEqual(ranks, ranks.slice().sort());
    assert.ok(ranks.includes(1), "an other-part candidate is listed"); // a candidate on an existing pair's mark is named as such
    r = await run(state, {
      op: "suggest",
      rect: [0, 0, W, H],
      max: 200,
      twin_of: "pod_top_front_l",
      within: 6,
    });
    assert.match(
      JSON.stringify(r.twin_candidates),
      /already a mark of pair pod_top_front/,
    );
    // a wrong twin lifted as a pair: named at once
    r = await run(state, {
      op: "lift",
      pairs: [
        {
          left: "pod_in_top_rear_l",
          right: "hull_top_rear_r",
          name: "pod_bad",
        },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(
      JSON.stringify(r.inconsistent),
      /pod_bad: pair residual [\d.]+ px, [\d.]+ x the pairs' rms/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
