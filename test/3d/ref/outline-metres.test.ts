// Stored outlines in metres: listed by number in the view's axes (box, limit, simplify), restated
// by number in metres (move, insert, delete, replace a stretch) with the change in area and the
// largest move, the original kept and restored; and a section proposed from the part of a front
// outline inside a box, which leaves out a fin the span alone would take in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  listOutline,
  restateOutline,
  sectionByRegion,
} from "../../../src/core3d/ref/outline-metres.ts";
import { findOutline } from "../../../src/core3d/ref/views.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { designedSection, docOfMesh, extrude } from "../compare/formshapes.ts";
import { concat } from "../soft/viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "outline-metres-"));
const BOX = { n: 10, top: 0.6, belly: 0.5, side: 0.4 };
const AT = { xc: 3, w: 0.6, yb: -0.5, H: 1 };

/** A box pod (x 2.4 to 3.6, y -0.5 to 0.5) with a thin fin on its top (x 2.96 to 3.04, up to y 1.1). */
function podWithFin() {
  const pod = extrude(designedSection(BOX, AT), -2, 2, 4);
  const fin = extrude(
    [
      [2.96, 0.4],
      [3.04, 0.4],
      [3.04, 1.1],
      [2.96, 1.1],
    ],
    -1,
    1,
    1,
    { name: "fin" },
  );
  return concat([pod, fin]);
}

type Pts = [number, number, number][];

test("an outline's points in metres, by number, in a box and under a limit", () => {
  const doc = docOfMesh(tmp(), podWithFin());
  const all = listOutline(doc, {
    outline: "silhouette",
    picture: "pic_front",
    limit: 500,
  });
  assert.deepEqual(all.axes, ["x", "y"]);
  const pts = all.points as Pts;
  assert.equal(pts.length, all.points_total);
  const xs = pts.map((p) => p[1]);
  const ys = pts.map((p) => p[2]);
  assert.ok(Math.abs(Math.max(...xs) - 3.6) < 0.02, `x max ${Math.max(...xs)}`);
  assert.ok(Math.abs(Math.max(...ys) - 1.1) < 0.02, `y max ${Math.max(...ys)}`);
  assert.ok(Math.abs(Math.min(...ys) + 0.5) < 0.02, `y min ${Math.min(...ys)}`);
  // a box: only the fin's points
  const fin = listOutline(doc, {
    outline: "silhouette",
    picture: "pic_front",
    box: [2.9, 0.6, 3.1, 1.2],
  });
  const fp = fin.points as Pts;
  assert.ok(fp.length >= 2 && fp.length <= 6, JSON.stringify(fin));
  for (const p of fp) assert.ok(p[2] >= 0.6 && p[1] >= 2.9 && p[1] <= 3.1);
  // a limit raises the simplify tolerance and says so; numbers stay those of the whole list
  const few = listOutline(doc, {
    outline: "silhouette",
    picture: "pic_front",
    limit: 8,
  });
  assert.ok((few.points as Pts).length <= 8);
  assert.match(String(few.note), /simplified at .* m to show at most 8 points/);
  for (const p of few.points as Pts) assert.deepEqual(pts[p[0]], p);
});

test("restating by number in metres: change in area and largest move, original kept and restored", () => {
  let doc = docOfMesh(tmp(), podWithFin());
  const q = { outline: "silhouette", picture: "pic_front" };
  const pts = listOutline(doc, { ...q, limit: 500 }).points as Pts;
  const orig = findOutline(refsOf(doc), "silhouette", "pic_front").segments_px;
  // the fin's top right corner moved 0.1 m up
  const tr = pts.reduce((a, p) => (p[2] + p[1] > a[2] + a[1] ? p : a));
  let r = restateOutline(doc, {
    ...q,
    move: { [tr[0]]: [tr[1], tr[2] + 0.1] },
  });
  doc = r.doc;
  assert.ok(
    Math.abs(Number(r.reply.largest_move_m) - 0.1) < 0.01,
    JSON.stringify(r.reply),
  );
  const area = r.reply.area_m2 as { change: number };
  assert.ok(area.change > 0.001 && area.change < 0.01, JSON.stringify(r.reply));
  const again = listOutline(doc, { ...q, limit: 500 }).points as Pts;
  assert.ok(Math.abs(again[tr[0]][2] - (tr[2] + 0.1)) < 0.002);
  assert.match(String(r.reply.kept), /"restore":true/);
  // replace the fin's stretch by a straight line along the pod top: the fin goes away
  const fin = (
    listOutline(doc, { ...q, box: [2.9, 0.55, 3.1, 1.3], limit: 500 })
      .points as Pts
  ).map((p) => p[0]);
  // the fin's run of numbers on the closed outline (it may wrap past 0)
  const n = (listOutline(doc, { ...q, limit: 500 }).points as Pts).length;
  const set = new Set(fin);
  const start = fin.find((i) => !set.has((i - 1 + n) % n))!;
  const end = fin.find((i) => !set.has((i + 1) % n))!;
  const from = (start - 1 + n) % n;
  const to = (end + 1) % n;
  r = restateOutline(doc, { ...q, replace: { from, to, points: [] } });
  doc = r.doc;
  assert.ok(Number(r.reply.largest_move_m) > 0.5, JSON.stringify(r.reply));
  assert.ok(
    (r.reply.area_m2 as { change: number }).change < -0.04,
    JSON.stringify(r.reply),
  );
  // insert and delete
  r = restateOutline(doc, {
    ...q,
    insert: [{ after: 0, at: [3.0, 0.7] }],
    delete: [2],
  });
  assert.match(String(r.reply.changed), /1 deleted, 1 inserted/);
  doc = r.doc;
  // refusals name the fix
  assert.throws(
    () => restateOutline(doc, { ...q, move: { 9999: [0, 0] } }),
    /not a number 0 to \d+ of silhouette/,
  );
  // restore: the first stored version, exactly
  r = restateOutline(doc, { ...q, restore: true });
  assert.deepEqual(
    findOutline(refsOf(r.doc), "silhouette", "pic_front").segments_px,
    orig,
  );
  assert.throws(
    () => restateOutline(r.doc, { ...q, restore: true }),
    /never restated/,
  );
});

test("the trace runner's ops: outline_points, restate, section; a wrong number says the fix", async () => {
  const dir = tmp();
  const docFile = path.join(dir, "trace.asset.json");
  fs.writeFileSync(docFile, JSON.stringify(docOfMesh(dir, podWithFin())));
  const state = path.join(dir, "trace.json");
  fs.writeFileSync(state, JSON.stringify({ doc: docFile }));
  const q = { outline: "silhouette", picture: "pic_left" };
  const l = await run(state, { op: "outline_points", ...q });
  assert.deepEqual(l.axes, ["z", "y"], JSON.stringify(l));
  const p = (l.points as Pts)[0];
  const r = await run(state, {
    op: "restate",
    ...q,
    move: { [p[0]]: [p[1], p[2] + 0.05] },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const back = await run(state, { op: "outline_points", ...q });
  assert.ok(Math.abs((back.points as Pts)[0][2] - p[2] - 0.05) < 0.002);
  const bad = await run(state, { op: "restate", ...q, move: { 999: [0, 0] } });
  assert.equal(bad.ok, false);
  assert.match(String(bad.next), /outline_points/);
  const s = await run(state, {
    op: "section",
    outline: "silhouette",
    picture: "pic_front",
    box: [2.4, -0.6, 3.6, 0.55],
  });
  assert.equal(s.ok, true, JSON.stringify(s));
});

test("a section from the part of a front outline in a box leaves out the fin the span takes in", () => {
  const doc = docOfMesh(tmp(), podWithFin());
  const q = { outline: "silhouette", picture: "pic_front", name: "pod" };
  const bySpan = sectionByRegion(doc, { ...q, span: [2.4, 3.6] });
  const byBox = sectionByRegion(doc, { ...q, box: [2.4, -0.6, 3.6, 0.55] });
  const s = bySpan.match_m as { median: number; largest: number };
  const b = byBox.match_m as { median: number; largest: number };
  const msg = `${JSON.stringify(bySpan)}\n${JSON.stringify(byBox)}`;
  // the span takes the fin's top as the section's top; the box does not
  assert.match(String(bySpan.section), /^1\.2 x 1\.(59|6)\d* m/, msg);
  assert.match(String(byBox.section), /^1\.2 x 1(\.0\d*)? m/, msg);
  assert.ok(b.largest <= 0.06 && b.median <= 0.02, msg);
  const p = byBox.proposed as Record<string, number>;
  assert.ok(p.n >= 5, msg); // a hard box corner, as BOX's n 10
  assert.ok((bySpan.proposed as Record<string, number>).n < 3, msg);
  assert.match(
    String(byBox.used),
    /^\d+ of \d+ points of silhouette lie in the region \(numbers [\d, -]+\); \d+ of 25 places/,
    msg,
  );
  assert.match(
    String(byBox.next),
    /"sections":\[\{"name":"pod","span":\[2\.4,3\.6\]/,
  );
  assert.ok(s.largest > b.largest, msg);
});
