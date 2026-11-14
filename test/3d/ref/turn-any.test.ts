// A picture turned by any angle: exact point maps both ways, the turn proposed from a line, and
// outlines, marks and the scale carried through a new turn and back.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng, size } from "../../../src/core3d/backends/picture.ts";
import {
  levelTurn,
  turnAny,
  turnedSize,
  unturnPoint,
} from "../../../src/core3d/ref/rotate.ts";
import { turnPoint } from "../../../src/core3d/ref/turn.ts";
import { run } from "../../../src/core3d/ref/trace.ts";

type P2 = [number, number];

test("points map both ways through any turn; quarter turns keep the exact maps", () => {
  for (const deg of [7.5, 90, 183.2, 270, 355])
    for (const flip of [false, true]) {
      const p: P2 = [123.4, 56.7];
      const q = turnAny(p, 400, 300, deg, flip);
      const back = unturnPoint(q, 400, 300, deg, flip);
      assert.ok(Math.hypot(back[0] - p[0], back[1] - p[1]) < 1e-9);
    }
  for (const deg of [90, 180, 270]) {
    const a = turnAny([10, 20], 400, 300, deg, true);
    const b = turnPoint([10, 20], 400, 300, deg, true);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9, `${deg}`);
  }
  assert.deepEqual(turnedSize(400, 300, 90), [300, 400]);
  // a 10 degree turn grows the canvas to hold the whole picture
  const [w, h] = turnedSize(400, 300, 10);
  assert.ok(w > 400 && h > 300);
});

test("the turn that levels a line, or stands it upright", () => {
  const t = levelTurn([0, 0], [100, 10]);
  assert.equal(t.to, "level");
  assert.ok(Math.abs(t.rotate + 5.71) < 0.01);
  const u = levelTurn([0, 0], [-8, 100]);
  assert.equal(u.to, "upright");
  assert.ok(Math.abs(u.rotate + 4.57) < 0.01, `${u.rotate}`);
});

/** A dark picture with a light bar tilted `tilt` degrees clockwise about (300, 200). */
async function tilted(file: string, tilt: number): Promise<void> {
  const W = 600;
  const H = 400;
  const data = new Uint8Array(W * H * 3).fill(40);
  const a = (tilt * Math.PI) / 180;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5 - 300;
      const dy = y + 0.5 - 200;
      const u = dx * Math.cos(a) + dy * Math.sin(a);
      const v = -dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(u) < 220 && Math.abs(v) < 40)
        data.fill(210, 3 * (y * W + x), 3 * (y * W + x) + 3);
    }
  await encodePng({ width: W, height: H, channels: 3, data }, file);
}

test("the trace CLI: level finds the tilt; a new turn carries outlines, marks and scale, and back", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-turn-"));
  try {
    const pic = path.join(dir, "tilted.png");
    await tilted(pic, 6);
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "left" });
    const lv = (await run(state, { op: "level" })) as Record<string, unknown>;
    assert.equal(lv.ok, true, JSON.stringify(lv));
    assert.ok(Math.abs(Number(lv.turn_deg) + 6) < 0.6, `turn ${lv.turn_deg}`);
    // the bar's corners on the tilted picture, an outline kept as stated, a mark, a scale
    const a = (6 * Math.PI) / 180;
    const corner = (u: number, v: number): P2 => [
      300 + u * Math.cos(a) - v * Math.sin(a),
      200 + u * Math.sin(a) + v * Math.cos(a),
    ];
    const pts = [
      corner(-220, -40),
      corner(220, -40),
      corner(220, 40),
      corner(-220, 40),
    ];
    await run(state, {
      op: "shape",
      name: "bar",
      points: pts,
      closed: true,
      snap: false,
    });
    await run(state, { op: "accept" });
    await run(state, { op: "points", points: { tip: corner(220, 0) } });
    await run(state, {
      op: "scale",
      from: corner(-220, 0),
      to: corner(220, 0),
      metres: 0.44,
    });
    const o = (await run(state, {
      op: "open",
      picture: pic,
      view: "left",
      rotate: -6,
    })) as Record<string, unknown>;
    assert.equal(o.ok, true, JSON.stringify(o));
    assert.match(
      String((o.carried as string[])[0]),
      /1 outline\(s\), 1 mark\(s\)/,
    );
    const s = JSON.parse(fs.readFileSync(state, "utf8"));
    const { width, height } = await size(s.picture);
    const doc = JSON.parse(
      fs.readFileSync(path.join(dir, "s.asset.json"), "utf8"),
    );
    const bar = doc.references.outlines.find(
      (x: { name: string }) => x.name === "bar",
    );
    // level now: the first side runs along x, 440 px long, about the turned picture's centre
    const [x0, y0, x1, y1] = bar.segments_px[0];
    assert.ok(
      Math.abs(y1 - y0) < 0.1 && Math.abs(x1 - x0 - 440) < 0.1,
      `${bar.segments_px[0]}`,
    );
    assert.ok(
      Math.abs((x0 + x1) / 2 - width / 2) < 0.1 &&
        Math.abs(y0 - (height / 2 - 40)) < 0.1,
    );
    assert.ok(Math.abs(s.points.tip[0] - (width / 2 + 220)) < 0.1);
    const pic0 = doc.references.pictures[0];
    assert.ok(Math.abs(pic0.scale.metres_per_px - 0.001) < 1e-9);
    // and back to the source
    await run(state, { op: "open", picture: pic, view: "left", rotate: 0 });
    const d2 = JSON.parse(
      fs.readFileSync(path.join(dir, "s.asset.json"), "utf8"),
    );
    const b2 = d2.references.outlines.find(
      (x: { name: string }) => x.name === "bar",
    );
    assert.ok(
      Math.hypot(
        b2.segments_px[0][0] - pts[0]![0],
        b2.segments_px[0][1] - pts[0]![1],
      ) < 0.05,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
