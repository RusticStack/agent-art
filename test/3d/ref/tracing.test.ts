import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodePng, decode } from "../../../src/core3d/backends/picture.ts";
import { gradient } from "../../../src/core3d/ref/edges.ts";
import {
  buildRibbon,
  candidates,
  follow,
  type Pt,
} from "../../../src/core3d/ref/contour.ts";
import {
  fitPath,
  sampleSegments,
  residuals,
  type Segment,
} from "../../../src/core3d/ref/fit.ts";
import { drawCrop } from "../../../src/core3d/ref/draw.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import {
  rimPicture,
  rimDistance,
  paint,
  checker,
  sdPolygon,
  rng,
} from "./synthetic.ts";

const OUT = join(process.env.TRACE_TEST_OUT ?? tmpdir(), "trace-test");
mkdirSync(OUT, { recursive: true });

function trace(
  r: ReturnType<typeof rimPicture>,
  rough: Pt[],
  closed: boolean,
  pick: (cs: ReturnType<typeof candidates>) => number,
  radius = 8,
) {
  const R = buildRibbon(gradient(r), rough, closed, radius);
  const cs = candidates(R);
  const n = pick(cs);
  const f = follow(R, cs[n]);
  const segs = fitPath(f.pts, closed);
  return { cs, f, segs };
}

function worstTo(
  segs: Segment[],
  dist: (p: Pt) => number,
  skipEnds = 0,
): number {
  const pts = sampleSegments(segs, 0.5);
  let w = 0;
  for (let i = skipEnds; i < pts.length - skipEnds; i++)
    w = Math.max(w, dist(pts[i]));
  return w;
}

function jitter(pts: Pt[], amp: number, seed: number): Pt[] {
  const r = rng(seed);
  return pts.map(([x, y]) => [
    Math.round(x + (r() - 0.5) * 2 * amp),
    Math.round(y + (r() - 0.5) * 2 * amp),
  ]);
}

test("crop: zoomed crop with a margin for grid labels, in picture pixels", async () => {
  const pic = join(OUT, "rim.png");
  await encodePng(rimPicture(), pic);
  const out = join(OUT, "crop.png");
  const d = await drawCrop(pic, { x: 20, y: 20, w: 60, h: 40 }, 4, out);
  assert.equal(d.width, 60 * 4 + 46);
  assert.equal(d.height, 40 * 4 + 20);
  const r = await decode(out);
  assert.equal(r.width, d.width);
  // a crop pixel far from grid lines keeps the picture's own value (nearest scaling)
  const src = rimPicture();
  const sx = 23;
  const sy = 23;
  const ox = (sx - 20) * 4 + 46 + 1;
  const oy = (sy - 20) * 4 + 20 + 1;
  assert.ok(
    Math.abs(
      r.data[(oy * r.width + ox) * 3] - src.data[(sy * src.width + sx) * 3],
    ) <= 2,
  );
});

test("rim: three nested contours are found and each one is selectable to within 1 px", () => {
  const pic = rimPicture();
  // rough points on the middle contour, a little off
  const rough = jitter(
    [
      [40, 34],
      [100, 33],
      [160, 34],
      [166, 40],
      [166, 80],
      [166, 120],
      [160, 126],
      [100, 127],
      [40, 126],
      [34, 120],
      [34, 80],
      [34, 40],
    ],
    1.5,
    3,
  );
  const R = buildRibbon(gradient(pic), rough, true, 9);
  const cs = candidates(R);
  assert.ok(cs.length >= 3, `found ${cs.length} contours`);
  for (let k = 0; k < 3; k++) {
    let best = Infinity;
    for (let n = 0; n < cs.length; n++) {
      const segs = fitPath(follow(R, cs[n]).pts, true);
      best = Math.min(
        best,
        worstTo(segs, (p) => rimDistance(k, p)),
      );
    }
    assert.ok(best <= 1, `rim contour ${k}: worst ${best.toFixed(2)} px`);
  }
  // numbered from the left of travel: these points run clockwise, so the first is the outer contour
  const outer = fitPath(follow(R, cs[0]).pts, true);
  const inner = fitPath(follow(R, cs[cs.length - 1]).pts, true);
  assert.ok(worstTo(inner, (p) => rimDistance(2, p)) <= 1);
  assert.ok(worstTo(outer, (p) => rimDistance(0, p)) <= 1);
});

test("rim: the middle contour holds where its neighbours are much stronger, and corners become arcs", () => {
  const pic = rimPicture();
  const rough: Pt[] = [
    [38, 34],
    [162, 34],
    [166, 38],
    [166, 122],
    [162, 126],
    [38, 126],
    [34, 122],
    [34, 38],
  ];
  const { cs, segs } = trace(
    pic,
    rough,
    true,
    (c) => c.findIndex((x) => Math.abs(x.median) < 2),
    9,
  );
  assert.ok(cs.length >= 3);
  assert.ok(worstTo(segs, (p) => rimDistance(1, p)) <= 1);
  const arcs = segs.filter((s) => s.kind === "arc");
  assert.ok(arcs.length >= 4, `arcs ${arcs.length}`);
  for (const a of arcs)
    if (a.kind === "arc")
      assert.ok(
        Math.abs(a.radius - 10) <= 2.5,
        `arc radius ${a.radius.toFixed(1)}`,
      );
  assert.ok(segs.length <= 12, `${segs.length} segments`);
});

test("slanted quadrilateral: four lines with true corners", () => {
  const quad: Pt[] = [
    [30.3, 40.2],
    [150.6, 22.7],
    [170.4, 120.1],
    [45.8, 135.5],
  ];
  const pic = paint(
    200,
    160,
    (x, y) => (sdPolygon([x, y], quad) < 0 ? 190 : checker(x, y)),
    8,
    11,
  );
  const rough = jitter(quad, 3, 5);
  const { segs } = trace(pic, rough, true, (c) =>
    c.reduce(
      (b, x, i) => (Math.abs(x.median) < Math.abs(c[b].median) ? i : b),
      0,
    ),
  );
  assert.ok(worstTo(segs, (p) => Math.abs(sdPolygon(p, quad))) <= 1);
  const lines = segs.filter((s) => s.kind === "line");
  assert.equal(
    lines.length,
    4,
    `segments: ${segs.map((s) => s.kind).join(",")}`,
  );
  for (const q of quad) {
    const near = Math.min(
      ...segs.map((s) => Math.hypot(s.from[0] - q[0], s.from[1] - q[1])),
    );
    assert.ok(near <= 1, `corner ${q} off by ${near.toFixed(2)}`);
  }
});

test("cable: an open trace along one edge of a thin curved band", () => {
  const centre = (t: number): Pt => [
    20 + 160 * t,
    80 + 35 * Math.sin(t * Math.PI * 1.5),
  ];
  const pts: Pt[] = [];
  for (let i = 0; i <= 400; i++) pts.push(centre(i / 400));
  const dCentre = (p: Pt) =>
    Math.min(...pts.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])));
  const half = 3;
  const pic = paint(
    200,
    160,
    (x, y) => (dCentre([x, y]) < half ? 30 : checker(x, y) + 60),
    8,
    13,
  );
  // rough points along the upper edge (left of travel on screen)
  const rough: Pt[] = [];
  for (let i = 1; i <= 9; i++) {
    const t = i / 10;
    const a = centre(t);
    const b = centre(t + 0.001);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n: Pt = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
    rough.push([
      Math.round(a[0] + n[0] * half),
      Math.round(a[1] + n[1] * half),
    ]);
  }
  const { segs } = trace(
    pic,
    rough,
    false,
    (c) =>
      c.reduce(
        (b, x, i) => (Math.abs(x.median) < Math.abs(c[b].median) ? i : b),
        0,
      ),
    4,
  );
  assert.ok(
    worstTo(segs, (p) => Math.abs(dCentre(p) - half), 2) <= 1,
    "edge of the band",
  );
});

test("small mark: a 10 x 14 px L shape is outlined to within 1 px", () => {
  const L: Pt[] = [
    [90, 70],
    [94, 70],
    [94, 80],
    [100, 80],
    [100, 84],
    [90, 84],
  ];
  const pic = paint(
    200,
    160,
    (x, y) => (sdPolygon([x, y], L) < 0 ? 230 : 70),
    6,
    17,
  );
  const rough = L.map(([x, y]) => [x + 0.6, y - 0.4] as Pt);
  const { segs, f } = trace(
    pic,
    rough,
    true,
    (c) =>
      c.reduce(
        (b, x, i) => (Math.abs(x.median) < Math.abs(c[b].median) ? i : b),
        0,
      ),
    3,
  );
  assert.ok(
    worstTo(segs, (p) => Math.abs(sdPolygon(p, L))) <= 1,
    `worst ${worstTo(segs, (p) => Math.abs(sdPolygon(p, L))).toFixed(2)}`,
  );
  assert.ok(residuals(f.pts, segs).worst <= 1);
});

test("command: open, crop, start, choose, move, show, accept over several calls", async () => {
  const dir = join(OUT, "cli");
  if (existsSync(dir)) rmSync(dir, { recursive: true });
  mkdirSync(dir, { recursive: true });
  const pic = join(dir, "rim.png");
  await encodePng(rimPicture(), pic);
  const st = join(dir, "state.json");
  let r = await run(st, { op: "open", picture: pic });
  assert.equal(r.ok, true);
  r = await run(st, { op: "crop", rect: [20, 20, 100, 60], zoom: 4 });
  assert.ok(existsSync(String(r.picture)));
  r = await run(st, {
    op: "start",
    name: "rim",
    closed: true,
    radius: 9,
    points: [
      [38, 34],
      [162, 34],
      [166, 38],
      [166, 122],
      [162, 126],
      [38, 126],
      [34, 122],
      [34, 38],
    ],
  });
  assert.equal(r.ok, true);
  const list = r.contours as { n: number; offset_px: number }[];
  assert.ok(list.length >= 3);
  const mid = list.find((c) => Math.abs(c.offset_px) < 2) as { n: number };
  r = await run(st, { op: "choose", contour: mid.n });
  assert.equal(r.ok, true);
  assert.ok(existsSync(String(r.picture)));
  r = await run(st, { op: "move", point: 2, to: [165, 40] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.warning, undefined);
  r = await run(st, { op: "show", zoom: 8 });
  assert.ok(existsSync(String(r.picture)));
  r = await run(st, { op: "accept" });
  assert.equal(r.accepted, "rim");
  assert.match(String(r.next), /start/);
});
