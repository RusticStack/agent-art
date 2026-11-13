// Fit solver on generated cases: a six-part block-out with wrong proportions is pulled onto
// outlines made from the true model in three views (left, top, front). Free numbers only move,
// statements stay, conflicts and bounds are stated, a part placed by relation moves with its
// neighbour.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, JsonObject } from "../../../src/core3d/doc/types.ts";
import { fit, numberPaths, getPath } from "../../../src/core3d/fit/index.ts";
import { ORIGIN, writeState } from "../compare/cases.ts";
import {
  gunDoc,
  gunEvaluator,
  gunMeshOf,
  partBoxes,
  PART_NAMES,
  TRUE,
  type Gun,
} from "./cases.ts";

const cad = await loadCad();
const meshOf = gunMeshOf(cad);
const VIEWS = ["left", "top", "front"];
const PLACE = Object.fromEntries(VIEWS.map((v) => [`pic_${v}`, ORIGIN]));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fit-"));

async function stateOf(g: Gun, name: string, views = VIEWS): Promise<string> {
  const rb = new Rebuilder(gunEvaluator(cad));
  const r = await rb.rebuild(gunDoc(g));
  assert.ok(r.ok, r.error?.message ?? "rebuild failed");
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const st = writeState(dir, partBoxes(meshOf(r), PART_NAMES), views);
  rb.dispose();
  return st;
}
const truthState = await stateOf(TRUE, "truth");

/** Sizes off by 10 to 30 percent, positions off. */
const WRONG: Gun = {
  body: { len: 0.26, w: 0.046, h: 0.06, z: 0 },
  barrel: [0.016, 0.02, 0.12],
  grip: [0.026, 0.05, 0.075],
  gripInset: 0.07,
  mag: [0.03, 0.04, 0.085],
  magGap: 0.05,
  stock: [0.03, 0.04, 0.18],
  sight: [0.012, 0.06, 0.025],
  sightInset: 0.12,
};

/** Largest miss of any number of `got` against `want`, relative (1 %) or 0.1 mm for small values. */
function worstMiss(
  got: AssetDoc,
  want: AssetDoc,
): { path: string; got: number; want: number } | null {
  for (const o of want.ops) {
    const g = got.ops.find((q) => q.id === o.id) as { params: JsonObject };
    for (const p of numberPaths(o.params)) {
      const w = getPath(o.params, p) as number;
      const v = getPath(g.params, p) as number;
      if (Math.abs(v - w) > Math.max(0.01 * Math.abs(w), 1e-4))
        return { path: `${o.id}.${p}`, got: v, want: w };
    }
  }
  return null;
}

const all = PART_NAMES.map((part) => ({ part }));

test("six parts with wrong proportions land on three traced views", async () => {
  const doc = gunDoc(WRONG);
  const copy = JSON.stringify(doc);
  const res = await fit(doc, {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: truthState,
    free: all,
    place: PLACE,
  });
  assert.equal(JSON.stringify(doc), copy, "input document unchanged");
  assert.deepEqual(
    res.doc.ops.map((o) => o.id),
    doc.ops.map((o) => o.id),
  );
  assert.equal(res.compareAfter.off, 0, res.lines.join("\n"));
  assert.equal(res.compareBefore.off, 18);
  assert.equal(worstMiss(res.doc, gunDoc(TRUE)), null);
  assert.match(res.lines[0], /^Fit: 0 of 18 parts off after, 18 before/);
  assert.ok(
    res.lines.includes("- grip.size.d 0.075 -> 0.090"),
    res.lines.join("\n"),
  );
  assert.ok(res.evaluations < 40, `${res.evaluations} rebuilds`);
  for (const v of res.after) assert.ok(v.error <= 0.002);
});

test("without a placement the origin is solved with the numbers", async () => {
  const res = await fit(gunDoc(WRONG), {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: truthState,
    free: all,
  });
  assert.equal(res.compareAfter.off, 0, res.lines.join("\n"));
  assert.ok(
    res.lines.some((l) => l.includes("Placement solved with the numbers")),
  );
});

test("only some numbers free: the rest stay and what remains off is named", async () => {
  const start: Gun = {
    ...TRUE,
    grip: [0.026, 0.05, 0.075],
    sight: [0.012, 0.06, 0.025],
  };
  const doc = gunDoc(start);
  const res = await fit(doc, {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: truthState,
    free: [{ part: "grip", what: ["size"] }],
    place: PLACE,
  });
  for (const o of doc.ops)
    if (o.id !== "grip")
      assert.deepEqual(
        res.doc.ops.find((q) => q.id === o.id)?.params,
        o.params,
        o.id,
      );
  assert.deepEqual(res.changes.map((c) => c.handle).sort(), [
    "grip.size.d",
    "grip.size.h",
    "grip.size.w",
  ]);
  const sight = res.notFitted.filter((f) => f.part === "sight");
  assert.ok(sight.length >= 2);
  for (const f of sight) assert.match(f.why, /number not free/);
  assert.ok(
    res.lines.some((l) => /^- sight \(left\): .*number not free/.test(l)),
    res.lines.join("\n"),
  );
});

test("views that disagree are named with both values; prefer picks one", async () => {
  // the front picture shows the grip 96 mm deep, the left picture 90 mm
  const other = await stateOf({ ...TRUE, grip: [0.03, 0.04, 0.096] }, "other", [
    "front",
  ]);
  const read = (st: string) => {
    const f = (JSON.parse(fs.readFileSync(st, "utf8")) as { doc: string }).doc;
    return { f, d: JSON.parse(fs.readFileSync(f, "utf8")) as AssetDoc };
  };
  const a = read(await stateOf(TRUE, "conflict"));
  const b = read(other);
  const refs = a.d.references as { outlines: { picture: string }[] };
  const front = (b.d.references as { outlines: { picture: string }[] })
    .outlines;
  refs.outlines = [
    ...refs.outlines.filter((o) => o.picture !== "pic_front"),
    ...front,
  ];
  fs.writeFileSync(a.f, JSON.stringify(a.d));
  const st = path.join(path.dirname(a.f), "trace.json");
  const start = gunDoc({ ...TRUE, grip: [0.03, 0.04, 0.08] });
  const free = [{ part: "grip" }];
  const mean = await fit(start, {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: st,
    free,
    place: PLACE,
  });
  assert.equal(mean.conflicts.length, 1, mean.lines.join("\n"));
  const c = mean.conflicts[0];
  assert.equal(c.part, "grip");
  assert.equal(c.axis, "y");
  assert.ok(
    Math.abs(c.values.left - 0.09) < 2e-4 &&
      Math.abs(c.values.front - 0.096) < 2e-4,
  );
  assert.ok(
    mean.lines.some((l) =>
      /^Views disagree: grip y size 90 mm in left, 96 mm in front; took the mean/.test(
        l,
      ),
    ),
    mean.lines.join("\n"),
  );
  const d = mean.changes.find((q) => q.handle === "grip.size.d");
  assert.ok(d && Math.abs(d.to - 0.093) < 3e-4, JSON.stringify(d));
  const pref = await fit(start, {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: st,
    free,
    place: PLACE,
    prefer: "left",
  });
  const dp = pref.changes.find((q) => q.handle === "grip.size.d");
  assert.ok(dp && Math.abs(dp.to - 0.09) < 3e-4, JSON.stringify(dp));
  assert.ok(pref.lines.some((l) => l.includes("took left (prefer)")));
  assert.ok(
    pref.notFitted.some(
      (f) =>
        f.part === "grip" && f.view === "front" && /views disagree/.test(f.why),
    ),
  );
});

test("a bound holds a number and the reply says what it wanted", async () => {
  const res = await fit(gunDoc({ ...TRUE, grip: [0.03, 0.04, 0.07] }), {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: truthState,
    free: [{ part: "grip", what: ["size"] }],
    bounds: { "grip.size.d": [null, 0.08] },
    place: PLACE,
  });
  const d = res.changes.find((c) => c.handle === "grip.size.d");
  assert.equal(d?.to, 0.08);
  const g = res.notFitted.find((f) => f.part === "grip");
  assert.ok(g, res.lines.join("\n"));
  assert.match(
    g.why,
    /bound reached: grip\.size\.d held at 0\.080, wanted about 0\.090/,
  );
});

test("a part placed by relation moves with the number it hangs on", async () => {
  // the grip sits 20 mm too far back; the magazine is placed 40 mm in front of the grip
  const start = gunDoc({ ...TRUE, gripInset: 0.07 });
  const res = await fit(start, {
    evaluator: gunEvaluator(cad),
    meshOf,
    state: truthState,
    free: [{ part: "grip", what: ["position"] }],
    place: PLACE,
  });
  assert.equal(
    res.compareBefore.parts.filter((p) => p.part === "mag" && p.state === "off")
      .length,
    2,
  );
  assert.equal(res.compareAfter.off, 0, res.lines.join("\n"));
  assert.deepEqual(
    res.changes.map((c) => c.handle),
    ["grip.inset_from.by"],
  );
  assert.ok(
    Math.abs(res.changes[0].to - 0.09) <= 0.0009,
    String(res.changes[0].to),
  );
  assert.deepEqual(
    res.doc.ops.find((o) => o.id === "mag")?.params,
    start.ops.find((o) => o.id === "mag")?.params,
  );
});

test("a shared number is one unknown and errors name the call that works", async () => {
  const doc = gunDoc(WRONG);
  await assert.rejects(
    fit(doc, {
      evaluator: gunEvaluator(cad),
      meshOf,
      state: truthState,
      free: [{ op: "grip", path: "size.7" }],
    }),
    /grip: no number at size\.7\. Numbers there: size\.0/,
  );
  await assert.rejects(
    fit(doc, {
      evaluator: gunEvaluator(cad),
      meshOf,
      state: truthState,
      free: [{ part: "grip" }],
      bounds: { "grip.size.q": [0, 1] },
    }),
    /bounds: no free number named grip\.size\.q\. Free numbers: grip\.size\.w/,
  );
  // stock and barrel depth tied as one number: both move together
  const res = await fit(
    gunDoc({
      ...TRUE,
      stock: [0.03, 0.05, 0.12],
      barrel: [0.016, 0.016, 0.12],
    }),
    {
      evaluator: gunEvaluator(cad),
      meshOf,
      state: truthState,
      free: [
        { op: "stock", path: ["size.2"], name: "length" },
        { op: "barrel", path: "size.2" },
      ],
      place: PLACE,
    },
  );
  assert.equal(res.compareAfter.off, 0, res.lines.join("\n"));
  const tied = await fit(
    gunDoc({ ...TRUE, body: { ...TRUE.body, w: 0.046 } }),
    {
      evaluator: gunEvaluator(cad),
      meshOf,
      state: truthState,
      free: [
        {
          op: "body",
          path: ["stations.0.section.rect.0", "stations.1.section.rect.0"],
          name: "body.width",
        },
      ],
      place: PLACE,
    },
  );
  assert.deepEqual(
    tied.changes.map((c) => c.handle),
    ["body.width"],
  );
  const st = tied.doc.ops[0].params.stations as JsonObject[];
  const widths = st.map((s) => ((s.section as JsonObject).rect as number[])[0]);
  assert.equal(widths[0], widths[1]);
  assert.ok(Math.abs(widths[0] - 0.04) <= 0.0004, String(widths[0]));
});
