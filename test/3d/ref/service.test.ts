// The reference service on generated pictures: tracing anywhere in a picture, contour choice per
// stretch, bridges, the line-to-edge measure, round shapes, simplification, masks, and the
// reference set with its parts ledger on the asset document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, existsSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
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
  type Segment,
} from "../../../src/core3d/ref/fit.ts";
import {
  edgeNoise,
  lineToEdge,
  toleranceFor,
} from "../../../src/core3d/ref/measure.ts";
import { simplifySegments, toLoop } from "../../../src/core3d/ref/simplify.ts";
import { fitEllipseTo, shapeSegments } from "../../../src/core3d/ref/shapes.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { resolveSection } from "../../../src/core3d/kernel/exact/section.ts";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { validate } from "../../../src/core3d/doc/index.ts";
import {
  paint,
  checker,
  sdPolygon,
  sdRoundRect,
  rimPicture,
  rng,
} from "./synthetic.ts";

const ROOT = join(process.env.TRACE_TEST_OUT ?? tmpdir(), "trace-service-test");

function fresh(name: string): string {
  const d = join(ROOT, name);
  if (existsSync(d)) rmSync(d, { recursive: true });
  mkdirSync(d, { recursive: true });
  return d;
}

type Reply = Record<string, unknown>;

function trueWorst(
  segs: Segment[],
  dist: (p: Pt) => number,
): { worst: number; median: number } {
  const ds = sampleSegments(segs, 0.5)
    .map(dist)
    .sort((a, b) => a - b);
  return { worst: ds[ds.length - 1], median: ds[ds.length >> 1] };
}

test("start works when the outline is far from the picture origin, and on a long open line", async () => {
  const dir = fresh("far");
  const quad: Pt[] = [
    [420.4, 260.2],
    [560.6, 250.7],
    [570.4, 360.1],
    [430.8, 370.5],
  ];
  // a long silhouette edge along y = 120 from x 40 to x 560, with a step
  const sil = (x: number, y: number) => y > (x < 300 ? 120.3 : 126.6);
  const pic = join(dir, "far.png");
  await encodePng(
    paint(
      640,
      420,
      (x, y) =>
        sdPolygon([x, y], quad) < 0 ? 200 : sil(x, y) ? 150 : checker(x, y),
      6,
      3,
    ),
    pic,
  );
  const st = join(dir, "s.json");
  let r = await run(st, {
    op: "start",
    picture: pic,
    view: "left",
    name: "box",
    closed: true,
    points: quad.map(([x, y]) => [Math.round(x), Math.round(y)]),
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const n = (r.contours as { n: number; offset_px: number }[]).reduce((b, c) =>
    Math.abs(c.offset_px) < Math.abs(b.offset_px) ? c : b,
  ).n;
  r = await run(st, { op: "choose", contour: n });
  assert.equal(r.ok, true, JSON.stringify(r));
  r = await run(st, {
    op: "start",
    name: "silhouette",
    closed: false,
    points: [
      [40, 120],
      [180, 120],
      [298, 120],
      [302, 127],
      [450, 127],
      [560, 127],
    ],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  r = await run(st, { op: "choose", contour: 1 });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test("every refused call names what to change, never only help", async () => {
  const dir = fresh("errors");
  const pic = join(dir, "rim.png");
  await encodePng(rimPicture(), pic);
  const st = join(dir, "s.json");
  const bad: Reply[] = [
    { op: "choose", contour: 1 },
    {
      op: "start",
      picture: join(dir, "missing.png"),
      points: [
        [1, 1],
        [5, 5],
        [9, 1],
      ],
    },
    {
      op: "start",
      picture: pic,
      view: "sideways",
      points: [
        [1, 1],
        [5, 5],
        [9, 1],
      ],
    },
    { op: "start", picture: pic, view: "left", points: [[1, 1]] },
    {
      op: "start",
      picture: pic,
      view: "left",
      points: [
        [1, 1],
        [500, 5],
        [9, 1],
      ],
    },
    {
      op: "start",
      picture: pic,
      view: "left",
      points: [
        [1, 1],
        [1, 1],
        [9, 1],
      ],
    },
    { op: "choose", contour: 99 },
    { op: "scale", from: [1, 1], to: [1, 1], metres: 0.1 },
    { op: "mask", png: join(dir, "missing.png") },
    { op: "accept" },
    { op: "fly" },
  ];
  for (const c of bad) {
    const r = await run(st, c);
    assert.equal(r.ok, false, `${JSON.stringify(c)} -> ${JSON.stringify(r)}`);
    assert.ok(
      typeof r.next === "string" &&
        r.next.length > 10 &&
        !/^\{"op":"help"\}$/.test(r.next),
      `${JSON.stringify(c)}: next ${r.next}`,
    );
  }
});

test("contour per stretch: a stretch can take another contour, the jump is flagged; moving a point onto an edge changes its stretches", async () => {
  const dir = fresh("stretch");
  const pic = join(dir, "rim.png");
  await encodePng(rimPicture(), pic);
  const st = join(dir, "s.json");
  const points = [
    [38, 34],
    [100, 34],
    [162, 34],
    [166, 38],
    [166, 122],
    [162, 126],
    [38, 126],
    [34, 122],
    [34, 38],
  ];
  let r = await run(st, {
    op: "start",
    picture: pic,
    view: "front",
    name: "rim",
    closed: true,
    radius: 9,
    points,
  });
  const cs = r.contours as { n: number; offset_px: number }[];
  assert.ok(cs.length >= 3);
  const mid = cs.find((c) => Math.abs(c.offset_px) < 2) as { n: number };
  r = await run(st, { op: "choose", contour: mid.n });
  assert.equal(r.jumps, undefined, JSON.stringify(r.jumps));
  // the outer contour (number 1: these points run clockwise) on the stretch P0 to P2 only
  r = await run(st, { op: "choose", contour: 1, from: 0, to: 2 });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.contour), /1 on P0 to P2/);
  const jumps = r.jumps as { near: string }[];
  assert.ok(jumps && jumps.length >= 2, JSON.stringify(r.jumps));
  assert.ok(
    jumps.some((j) => j.near.startsWith("P2")) &&
      jumps.some((j) => j.near.endsWith("P0")),
    JSON.stringify(jumps),
  );
  // back to the middle contour everywhere, then move P1 onto the inner contour (4 px inside):
  r = await run(st, { op: "choose", contour: mid.n });
  r = await run(st, { op: "move", point: 1, to: [100, 38] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.contour), /on P0 to P2/, String(r.contour));
  assert.ok((r.jumps as unknown[]).length >= 2);
  const rough = r.rough_to_line_px as number[];
  assert.ok(rough[1] <= 1, `P1 is ${rough[1]} px from the line`);
});

test("a stretch with no edge is a bridge: listed and dashed, not drawn as an edge", async () => {
  const dir = fresh("bridge");
  // a plate whose right side fades into the background: no edge there
  const pic = join(dir, "plate.png");
  await encodePng(
    paint(
      200,
      160,
      (x, y) => {
        const inside = x > 40 && x < 160 && y > 40 && y < 120;
        if (!inside) return 90;
        return x > 140 ? 90 : 180;
      },
      3,
      5,
    ),
    pic,
  );
  const st = join(dir, "s.json");
  let r = await run(st, {
    op: "start",
    picture: pic,
    view: "front",
    name: "plate",
    closed: true,
    points: [
      [40, 40],
      [100, 40],
      [160, 40],
      [160, 120],
      [100, 120],
      [40, 120],
    ],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = (r.contours as { n: number; offset_px: number }[])[0];
  r = await run(st, { op: "choose", contour: c.n });
  assert.equal(r.ok, true, JSON.stringify(r));
  const br = r.bridged as { from: Pt; to: Pt }[];
  assert.ok(br && br.length >= 1, JSON.stringify(r));
  // the bridge lies on the right side, where there is no edge
  assert.ok(
    br.some((b) => b.from[0] > 135 && b.to[0] > 135),
    JSON.stringify(br),
  );
  assert.notEqual((r.line_to_edge_px as { no_edge: string }).no_edge, "0%");
});

type Case = {
  name: string;
  w: number;
  h: number;
  shade: (x: number, y: number) => number;
  noise: number;
  edge: (p: Pt) => number;
  rough: Pt[];
  radius: number;
};

const ellipse = { c: [100, 80] as Pt, a: 60, b: 28, th: 0.3 };
function ellipseDist(p: Pt): number {
  // distance to the ellipse by dense sampling
  let best = Infinity;
  for (let k = 0; k < 2000; k++) {
    const t = (k / 2000) * 2 * Math.PI;
    const x = ellipse.a * Math.cos(t);
    const y = ellipse.b * Math.sin(t);
    const q: Pt = [
      ellipse.c[0] + x * Math.cos(ellipse.th) - y * Math.sin(ellipse.th),
      ellipse.c[1] + x * Math.sin(ellipse.th) + y * Math.cos(ellipse.th),
    ];
    best = Math.min(best, Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  return best;
}
function inEllipse(x: number, y: number): boolean {
  const dx = x - ellipse.c[0];
  const dy = y - ellipse.c[1];
  const u = dx * Math.cos(ellipse.th) + dy * Math.sin(ellipse.th);
  const v = -dx * Math.sin(ellipse.th) + dy * Math.cos(ellipse.th);
  return (u / ellipse.a) ** 2 + (v / ellipse.b) ** 2 < 1;
}
const ellipseRough: Pt[] = Array.from({ length: 10 }, (_, k) => {
  const t = (k / 10) * 2 * Math.PI;
  const x = ellipse.a * Math.cos(t);
  const y = ellipse.b * Math.sin(t);
  return [
    Math.round(
      ellipse.c[0] + x * Math.cos(ellipse.th) - y * Math.sin(ellipse.th) + 1,
    ),
    Math.round(
      ellipse.c[1] + x * Math.sin(ellipse.th) + y * Math.cos(ellipse.th) - 1,
    ),
  ] as Pt;
});

const rr = { c: [100, 80] as Pt, hx: 60, hy: 40, r: 10 };
const rrRough: Pt[] = [
  [42, 40],
  [100, 39],
  [158, 41],
  [161, 80],
  [158, 119],
  [100, 121],
  [42, 119],
  [39, 80],
];
const tex = rng(11);
const texture = new Float32Array(200 * 160).map(() => tex());

const CASES: Case[] = [
  {
    name: "textured rim against a clean background",
    w: 200,
    h: 160,
    // a rough, grainy band 5 px wide along the edge, inside the plate
    shade: (x, y) => {
      const d = sdRoundRect([x, y], rr.c, rr.hx, rr.hy, rr.r);
      if (d >= 0) return 60;
      if (d > -5)
        return 150 + 70 * texture[Math.floor(y) * 200 + Math.floor(x)];
      return 170;
    },
    noise: 4,
    edge: (p) => Math.abs(sdRoundRect(p, rr.c, rr.hx, rr.hy, rr.r)),
    rough: rrRough,
    radius: 6,
  },
  {
    name: "dark on dark",
    w: 200,
    h: 160,
    shade: (x, y) =>
      sdRoundRect([x, y], rr.c, rr.hx, rr.hy, rr.r) < 0 ? 38 : 26,
    noise: 3,
    edge: (p) => Math.abs(sdRoundRect(p, rr.c, rr.hx, rr.hy, rr.r)),
    rough: rrRough,
    radius: 6,
  },
  {
    name: "perspective ellipse (a round opening seen at an angle)",
    w: 200,
    h: 160,
    shade: (x, y) => (inEllipse(x, y) ? 25 : checker(x, y) + 70),
    noise: 5,
    edge: ellipseDist,
    rough: ellipseRough,
    radius: 6,
  },
];

for (const C of CASES)
  test(`line to edge measure agrees with the known edge: ${C.name}`, () => {
    const r = paint(C.w, C.h, C.shade, C.noise, 9);
    const G = gradient(r);
    const R = buildRibbon(G, C.rough, true, C.radius);
    const cs = candidates(R);
    assert.ok(cs.length >= 1);
    const c = cs.reduce((b, x) =>
      Math.abs(x.median) < Math.abs(b.median) ? x : b,
    );
    const f = follow(R, c);
    const tol = toleranceFor(edgeNoise(f.pts, true));
    const segs = fitPath(f.pts, true, { tol });
    const truth = trueWorst(segs, C.edge);
    const m = lineToEdge(G, segs, 0.35 * c.strength);
    assert.ok(
      Math.abs(m.median - truth.median) <= 0.35,
      `median: measured ${m.median.toFixed(2)}, true ${truth.median.toFixed(2)}`,
    );
    assert.ok(
      Math.abs(m.worst - truth.worst) <= 0.8,
      `worst: measured ${m.worst.toFixed(2)}, true ${truth.worst.toFixed(2)}`,
    );
    assert.ok(
      truth.worst <= 2,
      `the trace itself: worst ${truth.worst.toFixed(2)} px from the edge`,
    );
  });

test("tolerance follows the edge's noise: a textured rim gets a looser fit than a clean edge", () => {
  const clean = paint(
    200,
    160,
    (x, y) => (sdRoundRect([x, y], rr.c, rr.hx, rr.hy, rr.r) < 0 ? 170 : 60),
    2,
    3,
  );
  // a worn rim: the edge itself wanders by about 1.5 px over a few pixels
  const rough = paint(
    200,
    160,
    (x, y) =>
      sdRoundRect([x, y], rr.c, rr.hx, rr.hy, rr.r) +
        1.2 * Math.sin(0.8 * x + 1.1 * y) +
        0.8 * (texture[Math.floor(y) * 200 + Math.floor(x)] - 0.5) <
      0
        ? 170
        : 60,
    2,
    3,
  );
  const tolOf = (pic: ReturnType<typeof paint>) => {
    const R = buildRibbon(gradient(pic), rrRough, true, 6);
    const cs = candidates(R);
    const c = cs.reduce((b, x) =>
      Math.abs(x.median) < Math.abs(b.median) ? x : b,
    );
    return toleranceFor(edgeNoise(follow(R, c).pts, true));
  };
  const a = tolOf(clean);
  const b = tolOf(rough);
  assert.ok(a <= 0.9, `clean ${a}`);
  assert.ok(b > a, `textured ${b} vs clean ${a}`);
});

test("round and regular shapes: a circle fitted when the points say so, a polygon on request", async () => {
  const dir = fresh("shapes");
  const pic = join(dir, "shapes.png");
  const oct = (x: number, y: number) => {
    // octagon, apothem 22, corners rounded 4, centre (300, 80)
    const n = 8;
    const sector = (2 * Math.PI) / n;
    const dx = x - 300;
    const dy = y - 80;
    let a = Math.atan2(dy, dx);
    a = (((a % sector) + sector * 1.5) % sector) - sector / 2;
    const r = Math.hypot(dx, dy);
    const qx = r * Math.cos(a);
    const qy = Math.abs(r * Math.sin(a));
    const ai = 22 - 4;
    const half = ai * Math.tan(Math.PI / n);
    return (qy > half ? Math.hypot(qx - ai, qy - half) : qx - ai) - 4;
  };
  await encodePng(
    paint(
      400,
      160,
      (x, y) =>
        Math.hypot(x - 60, y - 80) < 15.5 ? 210 : oct(x, y) < 0 ? 190 : 70,
      3,
      4,
    ),
    pic,
  );
  const st = join(dir, "s.json");
  const ring = (cx: number, cy: number, r: number, n: number): number[][] =>
    Array.from({ length: n }, (_, k) => [
      Math.round(cx + r * Math.cos((k / n) * 2 * Math.PI)),
      Math.round(cy + r * Math.sin((k / n) * 2 * Math.PI)),
    ]);
  let r = await run(st, {
    op: "start",
    picture: pic,
    view: "front",
    name: "fastener",
    closed: true,
    radius: 5,
    points: ring(60, 80, 16, 8),
  });
  const near = (rep: Reply) =>
    (rep.contours as { n: number; offset_px: number }[]).reduce((b, c) =>
      Math.abs(c.offset_px) < Math.abs(b.offset_px) ? c : b,
    ).n;
  r = await run(st, { op: "choose", contour: near(r) });
  assert.match(String(r.shape), /^circle r 15\.[3-7]/, JSON.stringify(r));
  r = await run(st, { op: "accept" });
  assert.equal(r.ok, true);
  r = await run(st, {
    op: "start",
    name: "octagon",
    closed: true,
    radius: 6,
    points: ring(300, 80, 23, 8),
  });
  r = await run(st, {
    op: "choose",
    contour: near(r),
    shape: "polygon",
    sides: 8,
  });
  assert.match(
    String(r.shape),
    /^8-sided, apothem 2[12](\.\d)? px, corners r [3-7](\.\d)? px/,
    String(r.shape),
  );
  r = await run(st, { op: "accept" });
  const doc = JSON.parse(readFileSync(String(r.document), "utf8")) as AssetDoc;
  const outs = (
    doc.references as unknown as {
      outlines: { name: string; made_by: string; shape?: string }[];
    }
  ).outlines;
  assert.deepEqual(
    outs.map((o) => [o.name, o.made_by, o.shape]),
    [
      ["fastener", "fit", "circle"],
      ["octagon", "fit", "polygon"],
    ],
  );
});

test("smallest feature: hooks under the size are removed before the outline becomes a section, and the kernel's simplify agrees", () => {
  // a 40 x 30 px plate with a 1 px hook on its top side
  const pts: Pt[] = [
    [0, 0],
    [18, 0],
    [19, -1],
    [20, 0],
    [40, 0],
    [40, 30],
    [0, 30],
  ];
  const segs: Segment[] = pts.map((p, k) => ({
    kind: "line",
    from: p,
    to: pts[(k + 1) % pts.length],
    first: 0,
    last: 0,
    median: 0,
    worst: 0,
  }));
  const s = simplifySegments(segs, true, 3);
  assert.equal(s.segs.length, 4, `${s.segs.length} segments`);
  assert.equal(s.removed, 3);
  const loop = toLoop(s.segs, true, 0.001, [20, 15], { simplify: 3 });
  const sec = resolveSection({ ...loop, plane: "left" });
  assert.equal(
    sec.loops[0].length,
    4,
    "the kernel's own simplify keeps what the tracer kept",
  );
  // without the tracer's pass, the kernel removes the same hook
  const raw = resolveSection({
    ...toLoop(segs, true, 0.001, [20, 15], { simplify: 3 }),
    plane: "left",
  });
  assert.equal(raw.loops[0].length, 4);
});

test("a mask's border is offered as one more contour where the picture shows no edge", async () => {
  const dir = fresh("mask");
  const pic = join(dir, "flat.png");
  // a part the same grey as its background: no edge to see
  await encodePng(
    paint(200, 160, () => 80, 2, 8),
    pic,
  );
  const st = join(dir, "s.json");
  const poly: Pt[] = [
    [50.5, 40.5],
    [150.5, 40.5],
    [150.5, 120.5],
    [50.5, 120.5],
  ];
  let r = await run(st, { op: "open", picture: pic, view: "front" });
  r = await run(st, { op: "mask", polygon: poly });
  assert.equal(r.ok, true, JSON.stringify(r));
  r = await run(st, {
    op: "start",
    name: "part",
    closed: true,
    points: [
      [52, 42],
      [148, 41],
      [149, 119],
      [51, 118],
    ],
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  const m = (r.contours as { n: number; from?: string }[]).find(
    (c) => c.from === "mask",
  );
  assert.ok(m, JSON.stringify(r.contours));
  r = await run(st, { op: "choose", contour: m.n });
  assert.equal(r.ok, true, JSON.stringify(r));
  r = await run(st, { op: "accept" });
  const doc = JSON.parse(readFileSync(String(r.document), "utf8")) as AssetDoc;
  const o = (
    doc.references as unknown as {
      outlines: { made_by: string; segments_px: number[][] }[];
    }
  ).outlines[0];
  assert.equal(o.made_by, "mask");
  for (const sgm of o.segments_px)
    for (let k = 0; k < 4; k += 2)
      assert.ok(
        Math.abs(sdPolygon([sgm[k], sgm[k + 1]], poly)) <= 1,
        `corner ${sgm.slice(k, k + 2)}`,
      );
});

test("three calls per outline; the reference set, scale, drawn sheets and the ledger on the document", async () => {
  const dir = fresh("doc");
  const pic = join(dir, "side.png");
  const sheet = join(dir, "sheet.png");
  await encodePng(rimPicture(), pic);
  await encodePng(
    paint(
      120,
      90,
      (x, y) => (x > 30 && x < 90 && y > 20 && y < 70 ? 220 : 40),
      2,
      2,
    ),
    sheet,
  );
  const st = join(dir, "s.json");
  const docFile = join(dir, "weapon.json");
  let calls = 0;
  const call = async (c: Reply) => {
    calls++;
    return run(st, c);
  };
  let r = await call({
    op: "start",
    picture: pic,
    view: "left",
    doc: docFile,
    name: "grip",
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
  r = await call({ op: "choose", contour: 1 });
  r = await call({ op: "accept" });
  assert.equal(calls, 3);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(String(r.ledger), /grip: seen, no scale yet/);
  // scale: the outer contour is 140 px wide; say it is 0.14 m
  r = await run(st, {
    op: "scale",
    from: [30, 30],
    to: [170, 30],
    metres: 0.14,
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.mm_per_px, 1);
  // a drawn sheet is a reference like any picture
  r = await run(st, { op: "open", picture: sheet, view: "top", kind: "drawn" });
  assert.equal(r.ok, true, JSON.stringify(r));
  r = await run(st, {
    op: "start",
    name: "deck",
    closed: true,
    points: [
      [31, 21],
      [89, 21],
      [89, 69],
      [31, 69],
    ],
  });
  r = await run(st, {
    op: "choose",
    contour: (r.contours as { n: number; offset_px: number }[]).reduce(
      (b, c) => (Math.abs(c.offset_px) < Math.abs(b.offset_px) ? c : b),
    ).n,
  });
  r = await run(st, { op: "accept" });
  assert.equal(r.ok, true, JSON.stringify(r));
  r = await run(st, { op: "list" });
  const lines = r.references as string[];
  assert.match(lines[0], /^side: left, photo, 200x160 px, 1 mm\/px/);
  assert.match(
    lines[1],
    /^ {2}grip: seen, closed, \d+ segments, 1[34]\d(\.\d+)? x (99|100)(\.\d+)? mm, by agent/,
  );
  assert.match(lines[2], /^sheet: top, drawn, 120x90 px, no scale/);
  assert.match(lines[3], /^ {2}deck: seen, closed/);
  const doc = JSON.parse(readFileSync(docFile, "utf8")) as AssetDoc;
  validate(doc);
  assert.equal(doc.ledger.left[0].outline, "grip");
  assert.ok(
    doc.ledger.left[0].size &&
      Math.abs(doc.ledger.left[0].size[0] - 0.14) < 0.004,
  );
  // the stored loop is a section the exact kernel resolves (metres, y up)
  const o = (
    doc.references as unknown as {
      outlines: { name: string; loop: Parameters<typeof resolveSection>[0] }[];
    }
  ).outlines[0];
  const sec = resolveSection({ ...o.loop, plane: "left" });
  assert.ok(sec.loops[0].length >= 4);
});

test("ellipse: a round opening seen at an angle is fitted as an ellipse from its followed edge", () => {
  const C = CASES[2];
  const G = gradient(paint(C.w, C.h, C.shade, C.noise, 9));
  const R = buildRibbon(G, C.rough, true, C.radius);
  const c = candidates(R).reduce((b, x) =>
    Math.abs(x.median) < Math.abs(b.median) ? x : b,
  );
  const e = fitEllipseTo(follow(R, c).pts);
  assert.ok(e, "no ellipse");
  assert.ok(
    Math.abs(e.axes[0] - ellipse.a) <= 0.6 &&
      Math.abs(e.axes[1] - ellipse.b) <= 0.6,
    `axes ${e.axes}`,
  );
  assert.ok(e.worst <= 1, `worst ${e.worst}`);
  const segs = shapeSegments(e);
  assert.equal(segs.length, 8);
  assert.ok(trueWorst(segs, ellipseDist).worst <= 0.8);
});
