// Twins of marks that have a part before the part is lifted, the one-line reason when no candidate
// is plausible, and a plane stated through a lifted line, level along an axis.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../src/core3d/ref/symmetry.ts";
import {
  noPlausibleTwin,
  type TwinRanked,
} from "../../../src/core3d/ref/twins.ts";
import { B, POD, podScene } from "./podscene.ts";

type V3 = [number, number, number];
/** The lifted frame of the pod scene: the truth shifted by the camera solve's origin. */
const SHIFT: V3 = [0, -0.5, 3];

test("twin candidates of a part's marks, a reason when none is plausible, a plane through a line level along x", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-twins-plane-"));
  try {
    const state = await podScene(dir);
    const pts: Record<string, [number, number]> = {};
    for (const n of ["f1", "f2", "r1"]) {
      const X = POD.corners[n];
      pts[`q_${n}_l`] = projectB(B, X)!;
      pts[`q_${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
    }
    let r = await run(state, { op: "points", part: "pod", points: pts });
    assert.equal(r.ok, true, JSON.stringify(r));
    // the part has marks but none is lifted: not "part unknown"
    r = await run(state, { op: "suggest", kind: "facets", twin_of: "q_f1_l" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const c = r.twin_candidates as string[];
    assert.ok(c.length > 0);
    assert.ok(
      c.every((l) => !/part unknown/.test(l)),
      c.join("\n"),
    );
    assert.ok(c.some((l) => /part not lifted/.test(l)));
    // a place with no corner near its twin line: one line with the reason
    r = await run(state, { op: "suggest", kind: "facets", twin_of: [5, 5] });
    assert.match(
      String(r.twin_none),
      /^no plausible twin: no corner lies within 3 px/,
    );
    // a plane through a lifted line, level along x: a point lifted on it lands on the truth
    r = await run(state, {
      op: "lift",
      pairs: [
        { left: "q_f2_l", right: "q_f2_r" },
        { left: "q_r1_l", right: "q_r1_r" },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, {
      op: "lift",
      planes: { deck: { through_line: ["q_f2_l", "q_r1_l"], level: "x" } },
      on_plane: [{ point: "q_f1_l", plane: "deck" }],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const lifted = JSON.parse(fs.readFileSync(String(r.file), "utf8"));
    const at = lifted.points.q_f1_l as V3;
    const want = POD.corners.f1.map((v, i) => v + SHIFT[i]);
    assert.ok(
      Math.hypot(at[0] - want[0], at[1] - want[1], at[2] - want[2]) < 0.02,
      `${at} vs ${want}`,
    );
    // a line along the level axis is refused
    r = await run(state, {
      op: "lift",
      planes: { bad: { through_line: ["q_f2_l", "q_f2_l"], level: "x" } },
      on_plane: [{ point: "q_f1_l", plane: "bad" }],
    });
    assert.equal(r.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no plausible twin: the reason counts the candidates of another part, the duplicates and the far residuals", () => {
  const t = (o: Partial<TwinRanked>): TwinRanked => ({
    n: 1,
    at: [0, 0],
    off_px: 0,
    along_px: 10,
    part: "same part",
    residual_px: 0.2,
    lifted: [1, 0, 0],
    ...o,
  });
  assert.equal(noPlausibleTwin([t({})], 3), null);
  const why = noPlausibleTwin(
    [
      t({ part: "other part" }),
      t({ duplicates: "a" }),
      t({ residual_px: 4 }),
      t({ lifted: [-1, 0, 0] }),
    ],
    3,
  );
  assert.match(
    String(why),
    /^no plausible twin among 4 candidates: 1 of another part, 1 already another pair's twin, 1 with a pair residual over 1\.5 px, 1 lifting to the far side/,
  );
});
