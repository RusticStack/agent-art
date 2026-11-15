// A finish on a union runs on each part before the union: the same finished solid where the
// parts do not merge edges (closed, the volume within the chamfers' difference, the same kinds
// of faces), the edges where parts meet left as joined and counted, and a late change
// re-finishing only the part it changed. `lean` keeps nothing between builds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { finishReport } from "../../../src/core3d/hard/finish.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const STAGE: Record<string, string> = {
  profile: "form",
  union: "features",
  finish: "finish",
};
const docOf = (steps: S[]) =>
  addOps(
    createDoc({ name: "pp", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (STAGE[s.kind] ?? "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const profile = (id: string, o: unknown, width: number): S => ({
  id,
  kind: "profile",
  params: { outline: o, plane: "left", width },
});
// a base, four blocks standing into its top, a pocket on one block
const steps = (blockTop = 0.06): S[] => [
  profile("base", rect(0, 0, 0.3, 0.04), 0.04),
  ...[0, 1, 2, 3].map((k) =>
    profile(
      `b${k}`,
      rect(0.02 + k * 0.07, 0.035, 0.06 + k * 0.07, k === 3 ? blockTop : 0.06),
      0.02,
    ),
  ),
  {
    id: "all",
    kind: "union",
    inputs: ["base", "b0", "b1", "b2", "b3"],
    params: { union: "all" },
  },
  {
    id: "fin",
    kind: "finish",
    inputs: ["all"],
    params: { clamp: true, rules: [{ chamfer: 0.001, edges: "outer" }] },
  },
];

test("a finish on a union runs part by part: closed, near the joined part's finish, the meeting edges counted", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(steps()));
  const lines = buildReply(r);
  assert.ok(r.ok, lines.join("\n"));
  const p = r.results.get("fin") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  const rep = finishReport(p)!;
  assert.equal(rep.perPart?.parts, 5);
  assert.ok(rep.done.length > 40, `${rep.done.length} done`);
  // the finish per part: five finishes and one join ran
  assert.deepEqual(
    r.ran.filter((x) => x.id.startsWith("fin[")).length,
    5,
    JSON.stringify(r.ran),
  );
  assert.ok(
    lines.some((l) =>
      /ran on each of the 5 parts of "all" before joining/.test(l),
    ),
    lines.join("\n"),
  );
  // the joined part finished whole: the same kinds of faces, a volume within 1 %
  const w = new HardBuilder(cad, { perPart: false });
  const rw = await w.build(docOf(steps()));
  const pw = rw.results.get("fin") as Part;
  const mw = pw.measure();
  assert.ok(mw.closed);
  assert.ok(
    Math.abs(m.volume - mw.volume) < 0.01 * mw.volume,
    `${m.volume} vs ${mw.volume}`,
  );
  const kinds = (q: Part) =>
    new Set(q.names().map((n) => n.replace(/[.#][^:]*$/, "").split(":")[0]));
  assert.deepEqual(kinds(p), kinds(pw));
  w.dispose();

  // a late change (one block higher): that block finished again, the others reused
  const r2 = await b.build(docOf(steps(0.065)));
  const finRan = r2.ran.filter((x) => x.id.startsWith("fin[")).map((x) => x.id);
  assert.deepEqual(finRan, ["fin[b3]"], JSON.stringify(r2.ran));
  assert.ok(r2.reused.includes("fin[b0]") && r2.reused.includes("base"));
  assert.ok((r2.results.get("fin") as Part).measure().closed);
  b.dispose();
});

test("lean: nothing is kept between builds and the results hold only the model", async () => {
  const b = new HardBuilder(cad, { lean: true });
  const r = await b.build(docOf(steps()));
  assert.deepEqual([...r.results.keys()], ["fin"]);
  assert.equal(b.size, 0);
  const r2 = await b.build(docOf(steps()));
  assert.equal(r2.reused.length, 0);
  assert.equal(r2.ran.length, r.ran.length);
  (r.results.get("fin") as Part).dispose();
  (r2.results.get("fin") as Part).dispose();
});
