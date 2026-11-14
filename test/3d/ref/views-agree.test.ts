// Views that agree: a picture opened turned and mirrored, view facts (elevation, origin) stated
// and an elevation suggested from marked features, stations drawn across views with their
// disagreement in metres, and masks that stay with their picture when another one is opened.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decode, encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { turnPoint } from "../../../src/core3d/ref/turn.ts";
import {
  stationTable,
  suggestElevation,
} from "../../../src/core3d/ref/agree.ts";
import { addMask, refsOf } from "../../../src/core3d/ref/refset.ts";
import {
  orthoProjector,
  viewAngles,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import { craftReferences, MPP, ORIGIN } from "../soft/viewcraft.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "views-agree-"));

async function picture(file: string, w: number, h: number, dot: P2) {
  const data = new Uint8Array(w * h * 3).fill(20);
  const i = (dot[1] * w + dot[0]) * 3;
  data[i] = 255;
  await encodePng({ width: w, height: h, channels: 3, data }, file);
}

test("open with rotate and flip: the turned picture is the one traced, the turn is stored", async () => {
  const dir = tmp();
  const src = path.join(dir, "side.png");
  await picture(src, 40, 20, [5, 2]);
  const state = path.join(dir, "trace.json");
  const r = await run(state, {
    op: "open",
    picture: src,
    view: "top",
    rotate: 90,
    flip: true,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.size_px, [20, 40]);
  const doc = JSON.parse(
    fs.readFileSync(path.join(dir, "trace.asset.json"), "utf8"),
  );
  const pic = refsOf(doc).pictures[0];
  assert.deepEqual(pic.turned, { rotate: 90, flip: true });
  assert.equal(pic.name, "side");
  const turned = await decode(pic.file);
  const q = turnPoint([5.5, 2.5], 40, 20, 90, true).map(Math.floor);
  assert.equal(turned.data[(q[1] * turned.width + q[0]) * 3], 255);
  const bad = await run(state, {
    op: "open",
    picture: src,
    view: "top",
    rotate: "half",
  });
  assert.equal(bad.ok, false);
  assert.match(String(bad.error), /rotate half: give degrees clockwise/);
});

test("view facts on the open picture; elevation suggested from marked features", async () => {
  const dir = tmp();
  const src = path.join(dir, "front.png");
  await picture(src, 60, 40, [1, 1]);
  const state = path.join(dir, "trace.json");
  await run(state, { op: "open", picture: src, view: "front", elevation: 8 });
  let doc = JSON.parse(
    fs.readFileSync(path.join(dir, "trace.asset.json"), "utf8"),
  );
  assert.equal(refsOf(doc).pictures[0].elevation, 8);
  const r = await run(state, { op: "view", origin: [30, 20], elevation: 5 });
  assert.equal(r.ok, true, JSON.stringify(r));
  doc = JSON.parse(fs.readFileSync(path.join(dir, "trace.asset.json"), "utf8"));
  assert.deepEqual(refsOf(doc).pictures[0].origin_px, [30, 20]);
  assert.equal(refsOf(doc).pictures[0].elevation, 5);

  // a front view rendered 12 degrees from above, not stated: the suggestion finds 12
  const set = craftReferences(tmp(), {
    origin: true,
    elevation: 12,
    stateElevation: false,
  });
  const px = (view: string, p: [number, number, number], el = 0): P2 => {
    const [az, e] = viewAngles(view) as [number, number];
    return orthoProjector(az, e + el, MPP, ORIGIN[view], false).px(p);
  };
  const pts: Record<string, [number, number, number]> = {
    nose: [0, 0, 6],
    tail_top: [0, 0.7, -6],
    pod_front: [3.2, -0.2, 2.3],
    canopy: [0, 1.55, 1],
  };
  const marks: Record<string, Record<string, P2>> = {};
  for (const [k, p] of Object.entries(pts))
    marks[k] = {
      pic_front: px("front", p, 12),
      pic_top: px("top", p),
      pic_left: px("left", p),
    };
  const s = suggestElevation(set.refs, "pic_front", marks);
  assert.ok(Math.abs(s.elevation - 12) <= 0.2, JSON.stringify(s));
  assert.equal(s.used, 4);
});

test("station: the same feature in two views, their disagreement in metres per pair", () => {
  const set = craftReferences(tmp(), { origin: true });
  const px = (view: string, p: [number, number, number]): P2 => {
    const [az, e] = viewAngles(view) as [number, number];
    return orthoProjector(az, e, MPP, ORIGIN[view], false).px(p);
  };
  const { rows } = stationTable(set.refs, {
    canopy_front: {
      pic_top: px("top", [0, 0, 2.6]),
      pic_left: px("left", [0, 1.2, 2.6]),
    },
    pod_front: {
      pic_top: px("top", [3.2, 0, 2.3]),
      pic_left: px("left", [0, -0.2, 2.0]),
      pic_front: px("front", [3.25, -0.2, 0]),
    },
  });
  const zc = rows[0].pairs.find((p) => p.axis === "z");
  assert.ok(zc && zc.metres < 0.01, JSON.stringify(rows[0]));
  const zp = rows[1].pairs.find((p) => p.axis === "z")!;
  assert.ok(Math.abs(zp.metres - 0.3) < 0.01, JSON.stringify(rows[1]));
  const xp = rows[1].pairs.find((p) => p.axis === "x")!;
  assert.ok(Math.abs(xp.metres - 0.05) < 0.01);
  assert.equal(rows[1].pairs.length, 3); // top/left z, top/front x, left/front y
});

test("station op: one sheet with every view", async () => {
  const dir = tmp();
  const set = craftReferences(dir, { origin: true });
  for (const p of set.refs.pictures) await picture(p.file, 1600, 1500, [0, 0]);
  const state = path.join(dir, "st.json");
  fs.writeFileSync(state, JSON.stringify({}));
  await run(state, {
    op: "open",
    picture: set.refs.pictures[0].file,
    view: "top",
    doc: path.join(dir, "trace.asset.json"),
  });
  const r = await run(state, {
    op: "station",
    marks: { nose: { pic_top: [800, 1350], pic_left: [200, 750] } },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(fs.existsSync(String(r.picture)));
  assert.match(
    String((r.stations as string[])[0]),
    /nose: pic_top x .* z 6 .* \| apart pic_top\/pic_left z 0 m/,
  );
});

test("masks of a picture stay available after another picture was opened", async () => {
  const dir = tmp();
  const a = path.join(dir, "a.png");
  const b = path.join(dir, "b.png");
  await picture(a, 60, 40, [1, 1]);
  await picture(b, 60, 40, [1, 1]);
  const state = path.join(dir, "trace.json");
  await run(state, { op: "open", picture: a, view: "left" });
  // a mask made on picture a, as the cutout op stores it
  const m = new Uint8Array(60 * 40);
  for (let y = 10; y < 30; y++)
    for (let x = 10; x < 50; x++) m[y * 60 + x] = 255;
  const png = path.join(dir, "a-mask.png");
  await encodePng({ width: 60, height: 40, channels: 1, data: m }, png);
  const docFile = path.join(dir, "trace.asset.json");
  const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
  const d2 = addMask(doc, {
    name: "body",
    picture: "a",
    file: png,
    made_by: "model test",
    kind: "cutout",
    state: "candidate",
    area_px: 800,
    bounds_px: [10, 10, 40, 20],
  }).doc;
  fs.writeFileSync(docFile, JSON.stringify(d2));
  await run(state, { op: "open", picture: b, view: "top" });
  await run(state, { op: "open", picture: a, view: "left" });
  const r = await run(state, { op: "shape", name: "body", from_mask: "body" });
  assert.doesNotMatch(
    String(r.error ?? ""),
    /no mask "body"/,
    JSON.stringify(r),
  );
  assert.equal(r.ok, true, JSON.stringify(r));
});
