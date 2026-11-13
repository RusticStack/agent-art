// Fixes from the tracing trial: call parsing, help text, whole-shape sizes, rounds, snap off, ink boxes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import {
  HELP,
  parseCall,
  roundsReply,
  run,
} from "../../../src/core3d/ref/trace.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "aa-fixes-"));

/** Grey 200 background; a dark rect 60..240 x 50..150; a dark disc r 30 at (300,100); "ink" strokes in a light box. */
async function picture(file: string) {
  const W = 400;
  const H = 260;
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      let v = 200;
      if (px > 60 && px < 240 && py > 50 && py < 150) v = 60;
      if (Math.hypot(px - 300, py - 100) < 30) v = 60;
      // a label: light box 100..220 x 190..240 (no edge of its own: same grey as the background),
      // ink strokes inside it at x 130..190, y 205..225
      if (px > 130 && px < 190 && py > 205 && py < 225 && x % 6 < 3) v = 40;
      data.set([v, v, v], (y * W + x) * 3);
    }
  await encodePng({ width: W, height: H, channels: 3, data }, file);
}

test("call parsing: backslashes in a Windows path say to write forward slashes or use @file", () => {
  const bad = parseCall(
    '{"op":"open","picture":"C:\\Users\\x\\pic.png"}'.replace(/\\\\/g, "\\"),
  );
  assert.equal(bad.reply?.ok, false);
  assert.match(
    String(bad.reply?.next),
    /forward slashes or pass the call as @file/,
  );
  const other = parseCall("{op:open}");
  assert.match(String(other.reply?.next), /@file/);
  assert.deepEqual(parseCall('{"op":"help"}').call, { op: "help" });
  assert.equal(parseCall("[1]").reply?.ok, false);
});

test("help: move takes the side's new start and end; size is the full width; radius and ink are named", () => {
  assert.match(HELP, /the side's new start and end/);
  assert.match(HELP, /"size" is the FULL width/);
  assert.match(HELP, /"radius" for a circle/);
  assert.match(HELP, /"ink":true/);
  assert.match(HELP, /"snap":false/);
  assert.match(HELP, /"op":"cutout"/);
  assert.match(HELP, /"op":"camera"/);
});

test("whole shapes: a circle by radius or by size gives the same fit, and the reply states the full width", async () => {
  const dir = tmp();
  const pic = path.join(dir, "p.png");
  await picture(pic);
  const state = path.join(dir, "s.json");
  await run(state, { op: "open", picture: pic, view: "left" });
  const a = await run(state, {
    op: "shape",
    name: "a",
    shape: "circle",
    centre: [302, 98],
    radius: 27,
  });
  assert.equal(a.ok, true, JSON.stringify(a));
  assert.match(String(a.shape), /size, the full width, (59\.\d|60(\.\d)?) px/);
  const b = await run(state, {
    op: "shape",
    name: "b",
    shape: "circle",
    centre: [302, 98],
    size: 54,
  });
  assert.equal(a.shape, b.shape);
});

test("rounds: radii are explained, and one larger than half the outline is set apart as doubtful", async () => {
  const dir = tmp();
  const pic = path.join(dir, "p.png");
  await picture(pic);
  const state = path.join(dir, "s.json");
  await run(state, { op: "open", picture: pic, view: "left" });
  const r = await run(state, {
    op: "shape",
    name: "box",
    points: [
      [60, 50],
      [150, 50],
      [240, 50],
      [240, 150],
      [60, 150],
    ],
    closed: true,
    corners: "fit",
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.rounds_note), /fitted corner radius in px/);
  const ok = (r.rounds_px ?? {}) as Record<string, number>;
  for (const v of Object.values(ok))
    assert.ok(v <= 50, `kept round ${v} is within half the outline`);
  const doubt = (r.rounds_doubtful_px ?? {}) as Record<string, number>;
  for (const v of Object.values(doubt)) assert.ok(v > 50);
  // the case seen in the trial: 345.8 px at one corner of a much smaller outline
  const q = roundsReply([2, 345.8, 0, 4.25], 120);
  assert.deepEqual(q.rounds_px, { P0: 2, P3: 4.3 });
  assert.deepEqual(q.rounds_doubtful_px, { P1: 345.8 });
  assert.match(String(q.rounds_note), /larger than half the outline \(60 px\)/);
});

test("snap off: an outline or one side kept where stated, reported as stated", async () => {
  const dir = tmp();
  const pic = path.join(dir, "p.png");
  await picture(pic);
  const state = path.join(dir, "s.json");
  await run(state, { op: "open", picture: pic, view: "left" });
  const pts = [
    [63, 53],
    [237, 53],
    [237, 147],
    [63, 147],
  ];
  let r = await run(state, {
    op: "shape",
    name: "kept",
    points: pts,
    closed: true,
    corners: 0,
    snap: false,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const sides = JSON.stringify(r.sides);
  assert.equal((sides.match(/stated/g) ?? []).length >= 4, true, sides);
  r = await run(state, {
    op: "shape",
    name: "one",
    points: pts,
    closed: true,
    corners: 0,
  });
  r = await run(state, { op: "adjust", sides: { "2": { snap: false } } });
  assert.equal(r.ok, true, JSON.stringify(r));
  const s2 = JSON.stringify(r.sides);
  assert.equal((s2.match(/stated/g) ?? []).length, 1, s2);
});

test("ink: a rect over a label with no edge fits the box to the print inside, margin reported", async () => {
  const dir = tmp();
  const pic = path.join(dir, "p.png");
  await picture(pic);
  const state = path.join(dir, "s.json");
  await run(state, { op: "open", picture: pic, view: "left" });
  const r = await run(state, {
    op: "shape",
    name: "label",
    shape: "rect",
    centre: [160, 215],
    size: [120, 50],
    ink: true,
    margin: 2,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ink = r.ink as {
    box: number[];
    margin_px: number;
    background_grey: number;
  };
  assert.equal(ink.margin_px, 2);
  assert.equal(ink.background_grey, 200);
  const [x0, y0, x1, y1] = ink.box;
  assert.ok(
    Math.abs(x0 - 130) <= 1 && Math.abs(y0 - 203) <= 1,
    JSON.stringify(ink.box),
  );
  assert.ok(
    Math.abs(x1 - 191) <= 2 && Math.abs(y1 - 227) <= 1,
    JSON.stringify(ink.box),
  );
  const bad = await run(state, {
    op: "shape",
    name: "x",
    shape: "circle",
    centre: [160, 215],
    size: 40,
    ink: true,
  });
  assert.equal(bad.ok, false);
});
