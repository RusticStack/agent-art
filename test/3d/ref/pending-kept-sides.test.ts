// Tracing service: an outline not accepted yet is kept as pending (never dropped by the next
// shape), accepted or discarded by name; a stated box keeps chosen sides where stated while the
// others snap, in one call, and the reply says which.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { paint } from "./synthetic.ts";

async function boxPicture(dir: string): Promise<string> {
  const pic = join(dir, "box.png");
  // dark box x 60..140, y 40..120 on a light ground
  await encodePng(
    paint(200, 160, (x, y) =>
      x >= 60 && x < 140 && y >= 40 && y < 120 ? 50 : 210,
    ),
    pic,
  );
  return pic;
}

test("a new shape keeps an outline not accepted yet; accept or discard it by name", async () => {
  const dir = mkdtempSync(join(tmpdir(), "trace-pending-"));
  const pic = await boxPicture(dir);
  const state = join(dir, "s.json");
  const a = await run(state, {
    op: "shape",
    picture: pic,
    view: "left",
    name: "a",
    shape: "rect",
    centre: [100, 80],
    size: [80, 80],
  });
  assert.equal(a.ok, true, JSON.stringify(a));
  const b = await run(state, {
    op: "shape",
    name: "b",
    shape: "rect",
    centre: [100, 80],
    size: [82, 82],
  });
  assert.equal(b.ok, true, JSON.stringify(b));
  assert.match(
    String(b.pending),
    /^a not accepted yet \(kept\): \{"op":"accept","outline":"a"\}/,
  );
  const l1 = await run(state, { op: "list" });
  assert.deepEqual(
    (l1.pending as { name: string }[]).map((p) => p.name),
    ["a", "b"],
  );
  const acc = await run(state, { op: "accept", outline: "a" });
  assert.equal(acc.ok, true, JSON.stringify(acc));
  assert.equal(acc.accepted, "a");
  const gone = await run(state, { op: "discard", outline: "b" });
  assert.equal(gone.ok, true, JSON.stringify(gone));
  const l2 = await run(state, { op: "list" });
  assert.deepEqual(l2.pending, []);
  const bad = await run(state, { op: "discard", outline: "zzz" });
  assert.equal(bad.ok, false);
  assert.match(String(bad.error), /no pending outline "zzz"/);
  rmSync(dir, { recursive: true, force: true });
});

test("a stated box: the hidden side keeps its place while the seen sides snap, in one call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "trace-kept-"));
  const pic = await boxPicture(dir);
  const state = join(dir, "s.json");
  // stated 3 px outside every edge; side 2 (the right side) is said to be hidden: keep it
  const r = await run(state, {
    op: "shape",
    picture: pic,
    view: "left",
    name: "connector",
    shape: "rect",
    centre: [100, 80],
    size: [86, 86],
    snap: { "2": false },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(
    r.kept_as_stated,
    "S2 kept where stated (snap off); S1, S3, S4 snapped to edges where seen",
  );
  const sides = r.sides as { on?: string; moved_px?: number }[];
  assert.equal(sides[1].on, "stated");
  for (const k of [0, 2, 3])
    assert.ok(
      Math.abs(Math.abs(sides[k].moved_px ?? 0) - 3) <= 1,
      `side ${k + 1}: ${JSON.stringify(sides[k])}`,
    );
  const acc = await run(state, { op: "accept" });
  assert.equal(acc.ok, true, JSON.stringify(acc));
  rmSync(dir, { recursive: true, force: true });
});
