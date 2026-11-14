// The finish part by part on a union that welds gaps. A base with 12 bevelled blocks standing
// into its top and two blocks 0.5 mm over it (the proof script builds the same with 30 blocks) (the union's weld: 0.8 mm closes the gaps): the
// finished parts join in one call (the welds are made on the parts before their finish), the
// solid is closed, one piece, within 0.5 % of the joined part's finish, and a late change to one
// block finishes that block alone. The fault this reproduces: the finished parts were joined
// without the union's welds, so two pieces stayed apart and the finish fell back to the joined
// part (minutes on a weapon-sized model) on every rebuild.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { finishReport } from "../../../src/core3d/hard/finish.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { docOf } from "./through-helpers.ts";
import type { S } from "./through-helpers.ts";

const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};
const cad = await loadCad();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const profile = (id: string, o: unknown, width: number, round = 0): S => ({
  id,
  kind: "profile",
  inputs: [],
  params: {
    outline: o,
    plane: "left",
    width,
    ...(round ? { across: { chamfer: round } } : {}),
  },
});

/** 2n + 3 parts: the base, 2n blocks into its top (two rows), two blocks 0.5 mm over it. */
export function weldSteps(lastTop = 0.05, finish = true, n = 15): S[] {
  const parts: S[] = [profile("base", rect(0, 0, 0.32, 0.04), 0.05, 0.002)];
  for (let k = 0; k < n; k++)
    for (const [row, w] of [
      [0, 0.012],
      [1, 0.03],
    ] as const)
      parts.push(
        profile(
          `b${row}_${k}`,
          rect(
            0.01 + k * 0.02,
            0.038,
            0.022 + k * 0.02,
            row ? 0.046 : k === n - 1 ? lastTop : 0.05,
          ),
          w,
          0.001,
        ),
      );
  // over the base by 0.5 mm: the weld closes the gap
  parts.push(profile("g0", rect(0.05, -0.012, 0.09, -0.0005), 0.02, 0.001));
  parts.push(profile("g1", rect(0.2, -0.012, 0.24, -0.0005), 0.02, 0.001));
  return [
    ...parts,
    {
      id: "all",
      kind: "union",
      inputs: parts.map((p) => p.id),
      params: { weld: 0.0008 },
    },
    ...(finish
      ? [
          {
            id: "fin",
            kind: "finish",
            inputs: ["all"],
            params: {
              clamp: true,
              rules: [{ chamfer: 0.0006, edges: "outer" }],
            },
          },
        ]
      : []),
  ];
}

const N = 6;

test("finished parts join in one call when the union welds gaps; a late change refinishes one part", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(weldSteps(0.05, true, N)));
  const lines = buildReply(r);
  show("weld, part by part", lines);
  assert.ok(r.ok, lines.join("\n"));
  assert.ok(
    !lines.some((l) => /finished the joined part/.test(l)),
    lines.join("\n"),
  );
  const p = r.results.get("fin") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  assert.equal(finishReport(p)!.perPart?.parts, 2 * N + 3);
  // the joined part finished whole: within 0.5 % of its volume
  const w = new HardBuilder(cad, { perPart: false });
  const rw = await w.build(docOf(weldSteps(0.05, true, N)));
  const mw = (rw.results.get("fin") as Part).measure();
  assert.ok(mw.closed && mw.solids === 1);
  assert.ok(
    Math.abs(m.volume - mw.volume) < 0.005 * mw.volume,
    `${m.volume} vs ${mw.volume}`,
  );
  w.dispose();
  // a late change: the last block higher; only its finish runs again
  const r2 = await b.build(docOf(weldSteps(0.053, true, N)));
  show("late change", buildReply(r2));
  const finRan = r2.ran.filter((x) => x.id.startsWith("fin[")).map((x) => x.id);
  assert.deepEqual(finRan, [`fin[b0_${N - 1}]`], JSON.stringify(r2.ran));
  const p2 = r2.results.get("fin") as Part;
  assert.ok(p2.measure().closed && p2.measure().solids === 1);
  b.dispose();
});

test('finish: "later" builds the draft without the finish and says the finish is owed', async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(weldSteps(0.05, true, N)), { finish: "later" });
  const lines = buildReply(r);
  show("finish later", lines);
  assert.ok(r.ok, lines.join("\n"));
  assert.equal(r.last, "all");
  assert.ok(!r.ran.some((x) => x.id.startsWith("fin")), JSON.stringify(r.ran));
  assert.match(
    lines.join("\n"),
    /finish owed: "fin" not run \(finish: "later"\)/,
  );
  const p = r.results.get("all") as Part;
  assert.ok(p.measure().closed && p.measure().solids === 1);
  // then with the finish: the parts are reused, only the finish and the join run
  const r2 = await b.build(docOf(weldSteps(0.05, true, N)));
  assert.equal(r2.last, "fin");
  assert.ok(!r2.ran.some((x) => /^b\d_/.test(x.id)), JSON.stringify(r2.ran));
  b.dispose();
});
