// Check mode agrees with the build for the shaped statements: a border with stretches and
// proud, a loop, ridges on a face with a band, a panel and a band; three of them faulty. Check
// mode and the build refuse the same statements with the same causes and reply the same lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import type { BuildReport } from "../../../src/core3d/hard/build.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const RECT = {
  start: [0, 0],
  segments: [
    { to: [0.1, 0], name: "low" },
    { to: [0.1, 0.04], name: "back" },
    { to: [0, 0.04], name: "top" },
    { to: [0, 0], name: "front" },
  ],
};
const P = (id: string, params: object) => ({
  id,
  kind: "profile",
  params: { plane: "left", width: 0.024, outline: RECT, ...params },
});
const STEPS = [
  P("plate", {
    proud: 0.005,
    border: {
      width: 0.006,
      drop: 0.003,
      stretches: [{ from: "low", to: "back", width: 0.009 }],
    },
  }),
  P("plate_bad", { proud: 0.002, border: { width: 0.006, drop: 0.003 } }),
  P("guard", {
    loop: {
      inner: {
        start: [0.02, 0.01],
        segments: [
          { to: [0.08, 0.01] },
          { to: [0.08, 0.03] },
          { to: [0.02, 0.03] },
        ],
        close: true,
      },
      section: { round: 0.003 },
    },
  }),
  P("ribbed", {
    across: { pillow: { edge: 0.014, reach: 0.004 } },
    ridges: {
      on: "left",
      along: ["front"],
      inset: 0.001,
      count: 4,
      width: 0.003,
      height: 0.0015,
      length: 0.01,
      lean: 0,
      band: { width: 0.006, height: 0.001 },
    },
  }),
  P("ribbed_bad", {
    ridges: {
      on: "left",
      along: ["front"],
      count: 5,
      width: 0.003,
      height: 0.0015,
      length: 0.01,
      lean: 60,
    },
  }),
  P("paneled", {
    across: { pillow: { edge: 0.014, reach: 0.004 } },
    panel: { offset: 0.006, from: "low", to: "back", depth: 0.0008 },
    band: { along: ["top"], width: 0.004, raise: 0.0008 },
  }),
  P("banded_bad", { band: { along: ["nose"], width: 0.004, raise: 0.0008 } }),
];
const docOf = () =>
  addOps(
    createDoc({ name: "cs", solids: [{ name: "w", kind: "exact" }] }).doc,
    STEPS.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: "form" as never,
      params: s.params as unknown as JsonObject,
      inputs: [],
      names: [],
    })),
  ).doc;
const refused = (r: BuildReport) =>
  r.refusals
    .filter((x) => x.class !== "caution")
    .map((x) => `${x.id}: ${x.cause}`)
    .sort();

test("check mode and the build agree on the shaped statements", async () => {
  const b = new HardBuilder(cad);
  const c = await b.build(docOf(), { check: true });
  const r = await b.build(docOf());
  const cl = buildReply(c).join("\n");
  const rl = buildReply(r).join("\n");
  assert.deepEqual(
    r.refusals.map((x) => x.id).sort(),
    ["banded_bad", "plate_bad", "ribbed_bad"],
    rl,
  );
  assert.deepEqual(refused(c), refused(r), `${cl}\n---\n${rl}`);
  for (const id of ["plate", "guard", "ribbed", "paneled"]) {
    const pc = c.results.get(id) as Part | undefined;
    const pr = r.results.get(id) as Part | undefined;
    assert.ok(pc && pr, `${id} built in both`);
    assert.deepEqual(refLines(pc), refLines(pr), id);
  }
  b.dispose();
});
