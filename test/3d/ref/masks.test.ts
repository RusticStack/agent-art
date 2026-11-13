// Masks proposed by picture models (a stand-in here, no weights), their border as stated sides.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import {
  MODELS,
  loadRuntime,
  missingFiles,
  pictureModels,
  standIn,
  type ModelRaster,
} from "../../../src/core3d/backends/segment.ts";
import {
  maskLoops,
  sidesDeviation,
  simplifyLoop,
  type ByteMask,
} from "../../../src/core3d/ref/maskborder.ts";
import {
  closePictureModels,
  run,
  usePictureModels,
} from "../../../src/core3d/ref/trace.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "aa-masks-"));

/** Rounded rectangle (x0, y0, x1, y1, radius) as a coverage test. */
function inRoundRect(
  x: number,
  y: number,
  [x0, y0, x1, y1]: number[],
  r: number,
): boolean {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return Math.hypot(x - cx, y - cy) <= r;
}

function maskOf(
  w: number,
  h: number,
  inside: (x: number, y: number) => boolean,
): ByteMask {
  const a = new Uint8Array(w * h);
  // 4 x 4 samples per pixel: soft border, as a matting model gives
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let j = 0; j < 4; j++)
        for (let i = 0; i < 4; i++)
          if (inside(x + (i + 0.5) / 4, y + (j + 0.5) / 4)) n++;
      a[y * w + x] = Math.round((255 * n) / 16);
    }
  return { width: w, height: h, a };
}

test("picture models: missing model files name the setup command, nothing is downloaded", async () => {
  const home = tmp();
  assert.equal(missingFiles(MODELS.cutout, path.join(home, "x")).length, 3);
  const M = pictureModels({ home });
  const r: ModelRaster = {
    width: 8,
    height: 8,
    channels: 3,
    data: new Uint8Array(192),
  };
  await assert.rejects(M.cutout(r), /agent-art setup 3d/);
  await assert.rejects(
    M.part("k", r, { points: [[2, 2, 1]] }),
    /agent-art setup 3d/,
  );
  await M.close();
  assert.deepEqual(fs.readdirSync(home), []);
});

test("picture models: a missing runtime package names the setup command", async () => {
  const absent = async (name: string) => {
    const e = new Error(`Cannot find package '${name}'`) as Error & {
      code: string;
    };
    e.code = "ERR_MODULE_NOT_FOUND";
    throw e;
  };
  await assert.rejects(loadRuntime(absent), (e: Error) => {
    assert.match(e.message, /@huggingface\/transformers\) is not installed/);
    assert.match(e.message, /agent-art setup 3d/);
    return true;
  });
  // the default loader either finds the package or fails the same way
  const ok = await loadRuntime().then(
    () => "present",
    (e: Error) => e.message,
  );
  assert.ok(ok === "present" || /agent-art setup 3d/.test(ok), ok);
});

test("mask border: outer loop and hole, sub-pixel, areas right", () => {
  const m = maskOf(
    200,
    150,
    (x, y) =>
      inRoundRect(x, y, [20, 20, 180, 130], 0) &&
      !inRoundRect(x, y, [60, 50, 120, 100], 0),
  );
  const loops = maskLoops(m);
  assert.equal(loops.length, 2);
  assert.equal(loops[0].hole, false);
  assert.equal(loops[1].hole, true);
  assert.ok(Math.abs(loops[0].area - 160 * 110) < 30, `outer ${loops[0].area}`);
  assert.ok(Math.abs(loops[1].area - 60 * 50) < 20, `hole ${loops[1].area}`);
  const [bx, by, bw, bh] = loops[0].bounds;
  assert.ok(Math.abs(bx - 20) < 0.3 && Math.abs(by - 20) < 0.3, `${bx},${by}`);
  assert.ok(
    Math.abs(bw - 160) < 0.5 && Math.abs(bh - 110) < 0.5,
    `${bw},${bh}`,
  );
});

test("mask border to sides: a rounded rectangle becomes 4 lines and 4 arcs within the tolerance", () => {
  const m = maskOf(240, 180, (x, y) =>
    inRoundRect(x, y, [30, 30, 210, 150], 22),
  );
  const loop = maskLoops(m)[0];
  const sides = simplifyLoop(loop.pts, 1);
  const arcs = sides.filter((s) => s.through).length;
  assert.equal(sides.length, 8, JSON.stringify(sides));
  assert.equal(arcs, 4);
  assert.ok(sidesDeviation(loop.pts, sides) <= 1.05);
  // a sharp four-cornered shape (one slanted side) keeps its four corners
  const tri = maskOf(
    200,
    200,
    (x, y) => y > 20 && y < 180 && x > 20 + (y - 20) * 0.5 && x < 180,
  );
  const ts = simplifyLoop(maskLoops(tri)[0].pts, 1);
  assert.equal(ts.length, 4, JSON.stringify(ts));
  assert.ok(ts.every((s) => !s.through));
});

/** Grey picture: background 60, the shape 140, except its right part, which is as dark as the background. */
async function darkOnDark(file: string, W: number, H: number) {
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const inside = inRoundRect(x + 0.5, y + 0.5, [40, 40, 260, 160], 0);
      const v = inside ? (x > 200 ? 62 : 140) : 60;
      data.set([v, v, v], (y * W + x) * 3);
    }
  await encodePng({ width: W, height: H, channels: 3, data }, file);
}

test("ops cutout and from_mask: dark on dark side stays on the mask, the rest snaps to edges; accepted as made by the mask", async () => {
  const dir = tmp();
  const pic = path.join(dir, "pic.png");
  await darkOnDark(pic, 300, 200);
  const truth = maskOf(300, 200, (x, y) =>
    inRoundRect(x, y, [40, 40, 260, 160], 0),
  );
  const fake = standIn({ cut: () => truth.a });
  usePictureModels(fake);
  const state = path.join(dir, "s.json");
  try {
    let r = await run(state, { op: "open", picture: pic, view: "left" });
    assert.equal(r.ok, true);
    r = await run(state, { op: "cutout", name: "body" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.made_by, "model stand-in");
    assert.equal(r.state, "candidate");
    assert.ok(fs.existsSync(String(r.picture)));
    // nothing accepted yet: the mask is a candidate only
    const doc0 = JSON.parse(
      fs.readFileSync(path.join(dir, "s.asset.json"), "utf8"),
    );
    assert.equal(doc0.references.outlines.length, 0);
    assert.equal(doc0.references.masks[0].state, "candidate");
    r = await run(state, { op: "shape", name: "body", from_mask: "body" });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(
      String(r.sides),
      /^4: 3 on a picture edge, 1 on the mask border/,
    );
    assert.equal(r.on_mask, "2");
    r = await run(state, { op: "accept" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const doc = JSON.parse(
      fs.readFileSync(path.join(dir, "s.asset.json"), "utf8"),
    );
    const o = doc.references.outlines[0];
    assert.equal(o.made_by, "mask");
    assert.match(o.source, /mask body outer \(model stand-in\)/);
    const [bx, by, bw, bh] = o.bounds_px;
    assert.ok(Math.abs(bx - 40) < 1 && Math.abs(by - 40) < 1, `${bx},${by}`);
    assert.ok(Math.abs(bw - 220) < 1 && Math.abs(bh - 120) < 1, `${bw},${bh}`);
    // a side put back on the mask border on purpose
    r = await run(state, { op: "shape", name: "again", from_mask: "body" });
    r = await run(state, { op: "adjust", sides: { "1": { snap: false } } });
    assert.match(String(r.on_mask), /1/);
  } finally {
    await closePictureModels();
    usePictureModels(null);
  }
  assert.ok(fake.calls.includes("close"));
});

test("op part: box and points reach the model in the crop's pixels; holes offered by name; refusals say the call", async () => {
  const dir = tmp();
  const pic = path.join(dir, "pic.png");
  await darkOnDark(pic, 300, 200);
  const seen: { box?: number[]; points?: number[][]; w: number }[] = [];
  const fake = standIn({
    part: (r, p) => {
      seen.push({ box: p.box, points: p.points, w: r.width });
      // a ring: square with a hole, in the crop's own pixels
      const a = new Uint8Array(r.width * r.height);
      for (let y = 0; y < r.height; y++)
        for (let x = 0; x < r.width; x++) {
          const out = Math.max(
            Math.abs(x - r.width / 2),
            Math.abs(y - r.height / 2),
          );
          if (out < 30 && out > 12) a[y * r.width + x] = 255;
        }
      return a;
    },
  });
  usePictureModels(fake);
  const state = path.join(dir, "s.json");
  try {
    await run(state, { op: "open", picture: pic, view: "left" });
    let r = await run(state, { op: "part", name: "ring" });
    assert.equal(r.ok, false);
    assert.match(String(r.next), /"box"/);
    r = await run(state, {
      op: "part",
      name: "ring",
      box: [100, 60, 160, 120],
      outside: [[95, 55]],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const s = seen[0];
    assert.ok(s.w < 300, "encoded from a crop round the box");
    assert.ok(s.box && s.box[0] < 100, "box moved into the crop's pixels");
    assert.equal(s.points?.[0][2], 0, "outside point labelled 0");
    assert.deepEqual(
      (r.loops as string[]).map((x) => x.split(" ")[0]),
      ["outer", "hole1"],
    );
    r = await run(state, { op: "shape", name: "ring", from_mask: "ring" });
    assert.equal(r.ok, true);
    assert.match(String(r.next), /"loop":"hole1"/);
    r = await run(state, {
      op: "shape",
      name: "hole",
      from_mask: "ring",
      loop: "hole1",
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, { op: "shape", name: "x", from_mask: "nope" });
    assert.equal(r.ok, false);
    assert.match(String(r.next), /"op":"cutout"/);
  } finally {
    await closePictureModels();
    usePictureModels(null);
  }
});

const REAL = process.env.AGENT_ART_MODEL_TEST;
test(
  "picture models, real weights (opt in: AGENT_ART_MODEL_TEST=1 with AGENT_ART_HOME holding the set-up models)",
  { skip: !REAL },
  async () => {
    const M = pictureModels();
    const W = 320;
    const H = 240;
    const data = new Uint8Array(W * H * 3).fill(30);
    for (let y = 70; y < 170; y++)
      for (let x = 90; x < 230; x++) data.set([220, 180, 40], (y * W + x) * 3);
    const r: ModelRaster = { width: W, height: H, channels: 3, data };
    try {
      const c = await M.cutout(r);
      let inside = 0;
      for (let y = 80; y < 160; y++)
        for (let x = 100; x < 220; x++) if (c.alpha[y * W + x] > 127) inside++;
      assert.ok(inside > 0.9 * 80 * 120, `cut-out covers ${inside}`);
      const p = await M.part("t", r, { points: [[160, 120, 1]] });
      assert.ok(p.mask[120 * W + 160] === 255 && p.mask[10 * W + 10] === 0);
      assert.ok(p.encodeMs > 0);
      const p2 = await M.part("t", r, { box: [90, 70, 230, 170] });
      assert.equal(p2.encodeMs, 0, "encoder reused for the same picture");
    } finally {
      await M.close();
    }
  },
);
