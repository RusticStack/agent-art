// Partial builds: `only: [ids]` builds those statements with what they depend on (their inputs
// and the statements whose faces they name); `upto: id` builds the document up to that
// statement. The reply says what was left out; the caches (memory and disk) make a look at one
// detail cost only what changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
  partialDoc,
} from "../../../src/core3d/hard/build.ts";

/** With PROOF set, a reply is printed (the proof run keeps the output). */
const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};

const cad = await loadCad();
type S = { id: string; kind: string; inputs: string[]; params: unknown };
const box = (id: string, z0: number, z1: number, w: number): S => ({
  id,
  kind: "profile",
  inputs: [],
  params: {
    outline: {
      start: [z0, 0],
      segments: [{ to: [z1, 0] }, { to: [z1, 0.05] }, { to: [z0, 0.05] }],
      close: true,
    },
    plane: "left",
    width: w,
  },
});
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const STEPS: S[] = [
  box("a", -0.1, 0.1, 0.04),
  {
    id: "p1",
    kind: "pocket",
    inputs: ["a"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.04, 0.03] },
      depth: 0.004,
      at: at(0.02, 0.025, 0.04),
    },
  },
  {
    id: "p2",
    kind: "pocket",
    inputs: ["p1"],
    params: {
      face: "a:side_left",
      outline: { rect: [0.03, 0.02] },
      depth: 0.003,
      at: at(0.02, 0.025, -0.05),
    },
  },
  {
    id: "b_on",
    kind: "boss",
    inputs: ["p2"],
    params: {
      face: "p1:floor.left",
      outline: { circle: 0.006 },
      height: 0.002,
    },
  },
  box("c", 0.1, 0.16, 0.03),
  {
    id: "c_pk",
    kind: "pocket",
    inputs: ["c"],
    params: { face: "c:side_left", outline: { circle: 0.006 }, depth: 0.002 },
  },
  { id: "all", kind: "union", inputs: ["b_on", "c_pk"], params: {} },
];
function docOf(steps: S[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "profile" ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
}

test("only: the statements and what they depend on; the reply says what was left out", async () => {
  const b = new HardBuilder(cad);
  const r = await b.build(docOf(STEPS), { only: ["b_on"] });
  const lines = buildReply(r);
  show("only: [b_on]", lines);
  assert.ok(r.ok, lines.join("\n"));
  assert.deepEqual(
    r.ran.map((x) => x.id),
    ["a", "p1", "p2", "b_on"],
  );
  assert.deepEqual(r.left, ["c", "c_pk", "all"]);
  assert.equal(r.last, "b_on");
  assert.ok(
    lines.some((l) =>
      /^note: partial build: 4 of 7 statement\(s\), "b_on" and what it depends on; left out 3 \(c, c_pk, all\)/.test(
        l,
      ),
    ),
    lines.join("\n"),
  );
  // the whole document next: what the partial build made is reused
  const full = await b.build(docOf(STEPS));
  assert.deepEqual(
    full.ran.map((x) => x.id),
    ["c", "c_pk", "all"],
  );
  // a change to the detail: only it runs
  const changed = STEPS.map((s) =>
    s.id === "b_on"
      ? {
          ...s,
          params: { ...(s.params as object), height: 0.003 },
        }
      : s,
  );
  const again = await b.build(docOf(changed), { only: ["b_on"] });
  assert.deepEqual(
    again.ran.map((x) => x.id),
    ["b_on"],
  );
  // upto: the document up to a statement (in the document's order)
  const doc = docOf(STEPS);
  const order = doc.ops.map((x) => x.id);
  const up = await b.build(doc, { upto: "p2" });
  assert.deepEqual(up.left, order.slice(order.indexOf("p2") + 1));
  // a name that is not a statement: refused with the nearest
  await assert.rejects(
    () => b.build(docOf(STEPS), { only: ["b_onn"] }),
    /partial build: no statement "b_onn".*nearest: b_on/,
  );
  b.dispose();
});

test("a face named in the params pulls its statement in", () => {
  // c_pk names a face of p1 (as a feature on a feature's floor would): p1 and its chain come in
  const steps: S[] = STEPS.map((s) =>
    s.id === "c_pk"
      ? { ...s, params: { ...(s.params as object), note: "p1:floor.left" } }
      : s,
  );
  const p = partialDoc(docOf(steps), { only: ["c_pk"] });
  assert.deepEqual(p.doc.ops.map((x) => x.id).sort(), ["a", "c", "c_pk", "p1"]);
});

test("the disk cache serves a partial build in a new builder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "partial-"));
  const steps = STEPS;
  try {
    const b1 = new HardBuilder(cad, { disk: dir });
    const r1 = await b1.build(docOf(steps), { only: ["b_on"] });
    assert.ok(r1.ok, buildReply(r1).join("\n"));
    b1.dispose();
    const cad2 = await loadCad({ fresh: true });
    const b2 = new HardBuilder(cad2, { disk: dir });
    const t = performance.now();
    const r2 = await b2.build(docOf(steps), { only: ["b_on"] });
    assert.equal(r2.ran.length, 0, buildReply(r2).join("\n"));
    assert.ok(performance.now() - t < 5000);
    // an earlier statement: what ran is not also counted as reused
    const r3 = await b2.build(docOf(steps), { only: ["p1"] });
    const m = /; (\d+) ran.*?, (\d+) reused from the cache/.exec(
      buildReply(r3)[0]!,
    );
    assert.ok(m, buildReply(r3)[0]);
    assert.equal(Number(m[1]) + Number(m[2]), r3.statements, buildReply(r3)[0]);
    b2.dispose();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
