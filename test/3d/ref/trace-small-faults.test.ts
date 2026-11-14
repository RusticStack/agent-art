// Small faults of the trace runner: `suggest` takes a mask outline stored in the document and, with
// only "outline", proposes its corners alone (few and numbered, no picture edges); a state path that
// holds an asset document is refused instead of overwritten.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { addOutline, segsFromPx } from "../../../src/core3d/ref/refset.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";

const W = 300;
const H = 200;
const POLY: [number, number][] = [
  [60, 100],
  [110, 40],
  [220, 45],
  [250, 110],
  [190, 165],
  [80, 160],
];
const inside = (x: number, y: number) => {
  let c = false;
  for (let i = 0, j = POLY.length - 1; i < POLY.length; j = i++) {
    const [xi, yi] = POLY[i];
    const [xj, yj] = POLY[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      c = !c;
  }
  return c;
};

test("suggest takes a mask outline from the document; only outline gives its corners alone", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-sugg-"));
  try {
    const data = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        // panel lines inside the part: picture edges that only-outline must leave out
        const v = inside(x + 0.5, y + 0.5) ? (x % 40 < 2 ? 60 : 200) : 30;
        data.fill(v, (y * W + x) * 3, (y * W + x) * 3 + 3);
      }
    const pic = path.join(dir, "part.png");
    fs.writeFileSync(
      pic,
      await encodePng({ width: W, height: H, channels: 3, data }),
    );
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "top" });
    const st = JSON.parse(fs.readFileSync(state, "utf8"));
    const docFile = st.doc as string;
    let doc = fs.existsSync(docFile)
      ? JSON.parse(fs.readFileSync(docFile, "utf8"))
      : createDoc({ name: "t" }).doc;
    const segs = POLY.map((p, i) => {
      const q = POLY[(i + 1) % POLY.length];
      return [p[0], p[1], q[0], q[1]];
    });
    doc = addOutline(doc, {
      name: "part_mask",
      picture: st.pictureName,
      closed: true,
      made_by: "mask",
      simplify_px: 1,
      segments: segsFromPx(segs),
    }).result.doc;
    fs.writeFileSync(docFile, JSON.stringify(doc));
    const all = await run(state, {
      op: "suggest",
      rect: [0, 0, W, H],
      outline: "part_mask",
    });
    assert.equal(all.ok, true, JSON.stringify(all));
    const only = await run(state, {
      op: "suggest",
      rect: [0, 0, W, H],
      outline: "part_mask",
      only: "outline",
    });
    assert.equal(only.ok, true, JSON.stringify(only));
    const n = only.corners as number;
    assert.ok(n >= 5 && n <= 8, `${n} corners from the mask outline`);
    assert.ok(n < (all.corners as number), `${n} vs ${all.corners}`);
    assert.equal(only.edges, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a state path that holds an asset document is refused, the document kept", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-state-"));
  try {
    const file = path.join(dir, "craft.asset.json");
    const doc = createDoc({ name: "craft" }).doc;
    fs.writeFileSync(file, JSON.stringify(doc));
    const before = fs.readFileSync(file, "utf8");
    const r = await run(file, { op: "list" });
    assert.equal(r.ok, false);
    assert.match(String(r.error), /holds an asset document/);
    assert.match(String(r.fix), /"op":"open","doc"/);
    assert.equal(fs.readFileSync(file, "utf8"), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
