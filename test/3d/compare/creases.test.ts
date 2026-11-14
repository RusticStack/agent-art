// Facet borders against the picture's lines: a faceted hull rendered flat through a known camera,
// its picture lines found by suggest. The same model lies on the picture's lines; a model with one
// chine moved and one chine missing is reported so: the moved crease has no picture line, and the
// picture lines of the true chines have no crease. The outline is measured against a traced one.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { lookOfBasis, projectB } from "../../../src/core3d/ref/symmetry.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { suggest } from "../../../src/core3d/ref/suggest.ts";
import { encodePng, renderCrop } from "../../../src/core3d/backends/picture.ts";
import type { Raster } from "../../../src/core3d/backends/picture.ts";
import {
  compareCreases,
  creaseSvg,
  type PictureLine,
} from "../../../src/core3d/compare/creases.ts";
import { hullMesh, renderFlat } from "../ref/hull.ts";

type V3 = [number, number, number];
const W = 1000;
const H = 600;
const B = camBasis(
  { az: 35, el: 22, roll: 0, distance: 10, fov: 35, sx: 0, sy: 0 },
  [0, 0, 0],
  W,
  H,
);

const truth = hullMesh();
const raster = {
  width: W,
  height: H,
  channels: 3,
  data: renderFlat(truth, B, W, H),
} as Raster;
const found = suggest(raster, undefined, { max: 200, kind: "facets" });
const lines: PictureLine[] = found.edges.map((e) => ({
  name: `edge ${e.n}`,
  a: e.a,
  b: e.b,
  ends: [e.from, e.to],
  contrast: e.contrast,
}));
// the traced outline: the true silhouette's ring through the camera (a convex hull of the corners)
function hull2(pts: [number, number][]): [number, number][] {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0)
      lo.pop();
    lo.push(q);
  }
  const up: [number, number][] = [];
  for (const q of p.slice().reverse()) {
    while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0)
      up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}
const outline = hull2(truth.ring.flat().map((X) => projectB(B, X)!));

async function sheet(name: string, c: ReturnType<typeof compareCreases>) {
  const dir = process.env.AA_EVIDENCE;
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  const pic = await encodePng(raster);
  await renderCrop(
    pic,
    { x: 0, y: 0, w: W, h: H },
    1,
    { left: 0, top: 44 },
    creaseSvg(c, W, H, 1, 44, name),
    path.join(dir, `${name}.png`),
    true,
  );
}

test("the true model's creases lie on the picture's lines; few picture lines have no crease", async () => {
  const c = compareCreases(truth, B, W, H, lines, { outline });
  await sheet("creases-true", c);
  const cr = c.pieces.filter((p) => p.kind === "crease");
  assert.ok(cr.length >= 6, `${cr.length} creases`);
  // by length: the long chines all lie on lines; short end-cap edges may be under min_length
  const all = cr.reduce((a, p) => a + p.lengthPx, 0);
  const on = cr.reduce((a, p) => a + p.lengthPx * p.covered, 0);
  assert.ok(on / all >= 0.85, c.reply.join("\n"));
  assert.ok(c.missing.length <= 2, c.reply.join("\n"));
  assert.ok(c.outline && c.outline.meanPx < 1.5, JSON.stringify(c.outline));
  assert.match(
    c.reply[0],
    /^creases: \d+ of \d+ visible creases lie on a picture line/,
  );
});

test("one chine moved and one missing: the moved crease has no line, the true chines' lines have no crease", async () => {
  // crown chine (corner 1) moved 0.12 m inward, upper chine (corner 2) left out
  const model = hullMesh({ move: { corner: 1, by: [-0.12, 0.02] }, drop: 2 });
  const c = compareCreases(model, B, W, H, lines, { outline });
  await sheet("creases-moved-missing", c);
  // the moved crown chine: an unmatched crease whose rear end is at the moved place
  const moved = c.pieces.find(
    (p) =>
      p.kind === "crease" &&
      !p.matched &&
      p.edge.some(
        (X) =>
          Math.abs(Math.abs(X[0]) - 0.23) < 0.02 &&
          Math.abs(X[1] - 0.47) < 0.02 &&
          X[2] === -3,
      ),
  );
  assert.ok(moved, c.reply.join("\n"));
  assert.match(c.reply.join("\n"), /model creases with no picture line/);
  // the picture lines of the true crown and upper chines have no crease
  const near = (X0: V3, X1: V3) => {
    const a = projectB(B, X0)!;
    const b = projectB(B, X1)!;
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    return c.missing.some((r) => {
      const q = [
        (r.line.a[0] + r.line.b[0]) / 2,
        (r.line.a[1] + r.line.b[1]) / 2,
      ];
      // a found edge may cover a part of the chine: its middle lies on the chine's line
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const L = Math.hypot(ex, ey);
      const off = Math.abs((q[0] - a[0]) * ey - (q[1] - a[1]) * ex) / L;
      return off < 3 && Math.hypot(q[0] - m[0], q[1] - m[1]) < L / 2 + 5;
    });
  };
  const side = (k: number) =>
    near([0.6 * k, 0.3, -3], [0.6 * 0.45 * k, 0.3 * 0.45, 3]);
  assert.ok(side(1) || side(-1), c.reply.join("\n"));
  const crown = (k: number) =>
    near([0.35 * k, 0.45, -3], [0.35 * 0.45 * k, 0.45 * 0.45, 3]);
  assert.ok(crown(1) || crown(-1), c.reply.join("\n"));
  assert.match(
    c.reply.join("\n"),
    /picture lines with no crease: \d+ of \d+ inside the model's silhouette, longest first\n {2}edge \d+: \d+ px, corner \d+ to corner \d+/,
  );
});

test("the trace op compare: creases and the outline through the picture's camera, with a sheet", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-creases-"));
  try {
    const pic = path.join(dir, "hull.png");
    fs.writeFileSync(pic, await encodePng(raster));
    const state = path.join(dir, "s.json");
    let r = await run(state, { op: "open", picture: pic, view: "perspective" });
    assert.equal(r.ok, true, JSON.stringify(r));
    // the picture's camera stored as a solve would store it
    const st = JSON.parse(fs.readFileSync(state, "utf8")) as { doc: string };
    const doc = JSON.parse(fs.readFileSync(st.doc, "utf8"));
    doc.references.pictures[0].camera = lookOfBasis(B, W, H, [0, 0, 0]);
    fs.writeFileSync(st.doc, JSON.stringify(doc));
    // the moved-and-missing model as a mesh file
    const model = hullMesh({ move: { corner: 1, by: [-0.12, 0.02] }, drop: 2 });
    const meshFile = path.join(dir, "model.json");
    fs.writeFileSync(
      meshFile,
      JSON.stringify({
        positions: Array.from(model.positions),
        indices: Array.from(model.indices),
      }),
    );
    // the outline as an accepted closed outline
    r = await run(state, {
      op: "shape",
      name: "silhouette",
      points: outline,
      closed: true,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, { op: "accept" });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, {
      op: "compare",
      mesh: meshFile,
      outline: "silhouette",
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const text = (r.creases as string[]).join("\n");
    assert.match(text, /model creases with no picture line/);
    assert.match(text, /picture lines with no crease: [1-9]\d* of/);
    assert.match(text, /outline: mean gap [\d.]+ px/);
    assert.ok(fs.existsSync(String(r.picture)), String(r.picture));
    // the candidate numbers in the reply are marks by number
    const m = /line (\d+): \d+ px, corner (\d+) to corner (\d+)/.exec(text);
    assert.ok(m, text);
    r = await run(state, {
      op: "points",
      points: { a: { corner: Number(m![2]) }, b: { corner: Number(m![3]) } },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("compare can be counted: fixed line numbers, a part's rectangle, ignored lines, the list file, the change", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-creases-"));
  try {
    const pic = path.join(dir, "hull.png");
    fs.writeFileSync(pic, await encodePng(raster));
    const state = path.join(dir, "s.json");
    let r = await run(state, { op: "open", picture: pic, view: "perspective" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const st = JSON.parse(fs.readFileSync(state, "utf8")) as { doc: string };
    const doc = JSON.parse(fs.readFileSync(st.doc, "utf8"));
    doc.references.pictures[0].camera = lookOfBasis(B, W, H, [0, 0, 0]);
    fs.writeFileSync(st.doc, JSON.stringify(doc));
    const write = (f: string, mm: ReturnType<typeof hullMesh>) =>
      fs.writeFileSync(
        f,
        JSON.stringify({
          positions: Array.from(mm.positions),
          indices: Array.from(mm.indices),
        }),
      );
    const bad = path.join(dir, "bad.json");
    const good = path.join(dir, "good.json");
    write(bad, hullMesh({ move: { corner: 1, by: [-0.12, 0.02] }, drop: 2 }));
    write(good, hullMesh());
    // first compare: the whole picture
    r = await run(state, { op: "compare", mesh: bad });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(
      String(r.change),
      /^first compare: picture lines with a crease \d+ of \d+/,
    );
    const t1 = (r.creases as string[]).join("\n");
    const first = /line (\d+): (\d+) px/.exec(t1);
    assert.ok(first, t1);
    // the same state, the same numbers: a second compare names the same line the same way
    r = await run(state, { op: "compare", mesh: bad });
    assert.match(
      (r.creases as string[]).join("\n"),
      new RegExp(`line ${first![1]}: ${first![2]} px`),
    );
    assert.match(
      String(r.change),
      /^since the last compare: .* (\d+) -> \1 of/,
    );
    // a line marked not a border keeps its number and is no longer counted
    r = await run(state, {
      op: "lines",
      ignore: { [first![1]]: "reflection" },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, { op: "compare", mesh: bad, file: true });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.doesNotMatch(
      (r.creases as string[]).join("\n"),
      new RegExp(`line ${first![1]}:`),
    );
    assert.match(String(r.ignored), /^1 lines marked not a border/);
    const list = JSON.parse(fs.readFileSync(String(r.list), "utf8"));
    assert.ok(Array.isArray(list.lines_with_no_crease));
    const px = list.lines_with_no_crease.map((x: { px: number }) => x.px);
    assert.deepEqual(
      px,
      [...px].sort((a: number, b: number) => b - a),
    );
    // a rectangle: the counts are its own, and a better model shows the change for that rectangle
    const rect = [0, 0, W / 2, H];
    r = await run(state, { op: "compare", mesh: bad, rect });
    assert.match(String(r.part), /^rect 0,0,500,600: counts/);
    const before = /picture lines with a crease (\d+) of (\d+)/.exec(
      String(r.change),
    )!;
    r = await run(state, { op: "compare", mesh: good, rect });
    const after = /-> (\d+) of \d+ -> (\d+)/.exec(String(r.change))!;
    assert.ok(after, String(r.change));
    assert.equal(after[2], before[2], "the same lines are judged");
    assert.ok(Number(after[1]) >= Number(before[1]), String(r.change));
    // the whole picture judges at least the lines of the half
    r = await run(state, { op: "compare", mesh: good });
    const whole = /-> \d+ of \d+ -> (\d+)/.exec(String(r.change))!;
    assert.ok(Number(whole[1]) >= Number(before[2]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the model's outline drawn: picture lines inside and outside it are counted", async () => {
  const c0 = compareCreases(truth, B, W, H, lines, { model_outline: true });
  // a model shrunk to 80 % about its middle leaves the picture's outer lines outside its outline
  const small = {
    ...truth,
    positions: Float64Array.from(truth.positions, (v) => v * 0.8),
  };
  const c1 = compareCreases(small, B, W, H, lines, { model_outline: true });
  await sheet("creases-model-outline", c1);
  const count = (c: typeof c0) => {
    const m =
      /model outline: (\d+) picture lines lie inside it, (\d+) outside, (\d+) cross it/.exec(
        c.reply.join("\n"),
      )!;
    return m.slice(1).map(Number);
  };
  const [in0, out0] = count(c0);
  const [in1, out1, cross1] = count(c1);
  assert.ok(in0 > in1, `${in0} vs ${in1}`);
  assert.ok(out1 + cross1 > out0, `${out1 + cross1} vs ${out0}`);
  assert.ok((c1.silhouette ?? []).length > 100);
  assert.match(creaseSvg(c1, W, H, 1, 44, "t"), /#36e0ff/);
});
