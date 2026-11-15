// One build, every refusal: a document with deliberate faults builds once, every fault is named
// (refused, skipped, buried, unseen) with its cause, place and fix, and the result is a valid
// model of what did build. The cache reuses unchanged statements; check mode finds the
// placement and size refusals without cutting.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
const BODY = new Set(["profile"]);
function docOf(steps: S[]) {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (BODY.has(s.kind) ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
}
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const slab = (id: string, o: unknown, width: number): S => ({
  id,
  kind: "profile",
  params: { outline: o, plane: "left", width },
});
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
// a slab 0.2 x 0.06 m, 0.04 m across (its left side at x = 0.02), and six faults
const STEPS: S[] = [
  slab("a", rect(0, 0, 0.2, 0.06), 0.04),
  // 1. a pocket whose centre misses its face by 0.3 m: refused, the slab kept as it was
  {
    id: "p_off",
    kind: "pocket",
    inputs: ["a"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.002,
      at: at(0.02, 0.03, -0.5),
    },
  },
  // 2. a boss on the refused pocket's floor: skipped, waiting on it
  {
    id: "b_on",
    kind: "boss",
    inputs: ["p_off"],
    params: {
      face: "p_off:floor",
      outline: { circle: 0.004 },
      height: 0.002,
    },
  },
  // 3. a small pocket that a later, larger pocket cuts away: unseen
  {
    id: "p_small",
    kind: "pocket",
    inputs: ["b_on"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.01, 0.01] },
      depth: 0.002,
      at: at(0.02, 0.03, -0.1),
    },
  },
  {
    id: "p_big",
    kind: "pocket",
    inputs: ["p_small"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.04, 0.03] },
      depth: 0.004,
      at: at(0.02, 0.03, -0.11),
      allow_overlap: true,
    },
  },
  // 4. a row of 40 slots that cannot fit on the face: refused
  {
    id: "row",
    kind: "pattern",
    inputs: ["p_big"],
    params: {
      on: "a:side_left",
      feature: {
        kind: "pocket",
        outline: { rect: [0.012, 0.01] },
        depth: 0.001,
      },
      layout: { type: "across", count: 40 },
    },
  },
  // 5. a body with a width under zero: refused; the pocket on it skipped; the union leaves it out
  slab("c", rect(0, 0, 0.05, 0.03), -0.01),
  {
    id: "c_pk",
    kind: "pocket",
    inputs: ["c"],
    params: { face: "c:side_left", outline: { circle: 0.005 }, depth: 0.001 },
  },
  // 6. a block 0.3 m away (does not touch: the union refuses it) and one wholly inside (buried)
  slab("far", rect(0.5, 0, 0.55, 0.03), 0.02),
  slab("inner", rect(0.05, 0.01, 0.1, 0.03), 0.01),
  {
    id: "all",
    kind: "union",
    inputs: ["row", "c_pk", "far", "inner"],
    params: { union: "all" },
  },
];

test("one build names every fault and still yields a valid model", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(STEPS));
  const lines = buildReply(r);
  const of = (id: string) => r.refusals.filter((x) => x.id === id);
  const cls = (id: string) => of(id).map((x) => x.class);
  assert.deepEqual(cls("p_off"), ["refused"], lines.join("\n"));
  assert.match(of("p_off")[0]!.fix, /move its centre/);
  assert.deepEqual(cls("b_on"), ["skipped"]);
  assert.equal(of("b_on")[0]!.waits, "p_off");
  assert.deepEqual(cls("row"), ["refused"]);
  assert.deepEqual(cls("c"), ["refused"]);
  assert.deepEqual(cls("c_pk"), ["skipped"]);
  assert.equal(of("c_pk")[0]!.waits, "c");
  assert.ok(
    of("all").some((x) => x.class === "refused" && /"far"/.test(x.cause)),
    lines.join("\n"),
  );
  assert.deepEqual(cls("inner"), ["buried"], lines.join("\n"));
  assert.deepEqual(cls("p_small"), ["unseen"]);
  // where it stood and the statement that took it away (not the chain's previous statement)
  assert.equal(
    of("p_small")[0]!.place,
    '"p_small" on face "a:side_left", gone at "p_big"',
  );
  assert.match(of("p_small")[0]!.cause, /"p_big" \(pocket\) cut it away/);
  // the model: the slab with the large pocket, one closed solid; the far block left out
  const m = r.results.get(r.last!) as Part;
  assert.equal(r.last, "all");
  const meas = m.measure();
  assert.ok(meas.closed && meas.solids === 1, JSON.stringify(meas));
  assert.ok(m.names().some((n) => n.startsWith("p_big:")));
  assert.ok(!m.names().some((n) => n.startsWith("far:")));
  // the reply: the count first, then one line per entry with Where and Fix
  assert.match(
    lines[0]!,
    /^build: 11 statement\(s\), 6 built; 4 refused, 2 skipped, 1 buried, 1 unseen/,
  );
  assert.equal(
    lines.filter((l) => /^\d+\. /.test(l)).length,
    r.refusals.length,
  );
  assert.ok(
    lines.some((l) => /^\d+\. refused "p_off".*Where: .*Fix: /.test(l)),
  );
  // a second build of the same document runs nothing; one changed late statement runs alone
  const r2 = await b.build(docOf(STEPS));
  assert.equal(r2.ran.length, 0);
  assert.equal(r2.reused.length, r.ran.length);
  assert.equal(r2.refusals.length, r.refusals.length);
  const changed = STEPS.map((s) =>
    s.id === "row"
      ? {
          ...s,
          params: {
            ...(s.params as object),
            layout: { type: "across", count: 6 },
          },
        }
      : s,
  );
  const r3 = await b.build(docOf(changed));
  assert.deepEqual(
    r3.ran.map((x) => x.id),
    ["row", "all"],
  );
  assert.ok(!r3.refusals.some((x) => x.id === "row"));
  assert.match(
    buildReply(r3).join("\n"),
    /reused: \d+ statement\(s\) unchanged/,
  );
  b.dispose();
});

test("check mode finds the placement and size refusals without cutting", async () => {
  const b = new HardBuilder(cad);
  const t = performance.now();
  const r = await b.build(docOf(STEPS), { check: true });
  const ms = performance.now() - t;
  const lines = buildReply(r);
  const cls = (id: string) =>
    r.refusals.filter((x) => x.id === id).map((x) => x.class);
  assert.deepEqual(cls("p_off"), ["refused"], lines.join("\n"));
  assert.deepEqual(cls("b_on"), ["skipped"]);
  assert.deepEqual(cls("row"), ["refused"]);
  assert.deepEqual(cls("c"), ["refused"]);
  assert.match(lines[0]!, /^check: /);
  assert.ok(lines.some((l) => /cannot foresee/.test(l)));
  // nothing was cut: the slab carries no pocket
  const a = r.results.get("p_big") as Part;
  assert.ok(!a.names().some((n) => n.startsWith("p_big:")));
  assert.ok(ms < 20000, `${ms} ms`);
  b.dispose();
});
