// Outlines stated as shapes and snapped per side, on generated pictures with known edges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gradient } from "../../../src/core3d/ref/edges.ts";
import type { Pt } from "../../../src/core3d/ref/contour.ts";
import { sampleSegments, type Segment } from "../../../src/core3d/ref/fit.ts";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import {
  fitStated,
  statedFromShape,
  type Stated,
  type Pref,
  type Step,
} from "../../../src/core3d/ref/stated.ts";
import {
  OCT,
  octagonPicture,
  octDistance,
  paint,
  regularCorners,
  rng,
  sdPolygon,
  sdRoundRect,
} from "./synthetic.ts";

function jitter(pts: Pt[], amp: number, seed: number): Pt[] {
  const r = rng(seed);
  return pts.map(([x, y]) => {
    const a = r() * 2 * Math.PI;
    const m = amp * (0.5 + 0.5 * r());
    return [Math.round(x + m * Math.cos(a)), Math.round(y + m * Math.sin(a))];
  });
}

function polygonSpec(
  corners: Pt[],
  pref: Pref,
  step: Step = "any",
  search = 12,
): Stated {
  return {
    closed: true,
    kind: "sides",
    sides: corners.map((p, i) => ({
      from: p,
      to: corners[(i + 1) % corners.length],
    })),
    corners: corners.map(() => "fit"),
    pref,
    step,
    search,
  };
}

function distances(segs: Segment[], dist: (p: Pt) => number) {
  const d = sampleSegments(segs, 0.5).map(dist);
  const s = d.slice().sort((a, b) => a - b);
  return { median: s[s.length >> 1], worst: s[s.length - 1] };
}

test("stated octagon with a doubled rim: inner and outer edge each recovered from corners 6 px off", () => {
  const G = gradient(octagonPicture());
  const outerOff = OCT.gaps[0] + OCT.gaps[1];
  for (const [k, pref, apothem] of [
    [0, "inner", OCT.a],
    [2, "outer", OCT.a + outerOff],
  ] as const) {
    const stated = jitter(regularCorners(OCT.c, 8, apothem), 6, 3 + k);
    const F = fitStated(G, polygonSpec(stated, pref));
    const d = distances(F.segments, (p) => octDistance(k, p));
    assert.ok(
      d.median <= 0.5 && d.worst <= 1,
      `edge ${k} (${pref}): median ${d.median.toFixed(2)} worst ${d.worst.toFixed(2)} px`,
    );
    assert.equal(F.sides.filter((s) => s.seen).length, 8);
    for (const s of F.sides)
      assert.ok(s.groups.length >= 2, "parallel edges found");
    for (const c of F.corners)
      // an octagon's corners turn only 45 degrees: the radius moves the line little, so it is
      // checked loosely here; the distance above is the real check
      assert.ok(
        Math.abs(c.radius - (OCT.r + (k ? outerOff : 0))) < 6,
        `corner r ${c.radius}`,
      );
  }
});

function rectSpec(
  corners: Pt[],
  step: Step = "any",
  corner: 0 | "fit" = 0,
): Stated {
  const S = polygonSpec(corners, "nearest", step, 8);
  S.corners = corners.map(() => corner);
  return S;
}

test("dark on dark: a rounded plate 10 levels above its background", () => {
  const c: Pt = [100, 80];
  const pic = paint(
    200,
    160,
    (x, y) => (sdRoundRect([x, y], c, 60, 40, 10) < 0 ? 40 : 30),
    3,
    5,
  );
  const G = gradient(pic);
  const stated = jitter(
    [
      [40, 40],
      [160, 40],
      [160, 120],
      [40, 120],
    ],
    4,
    9,
  );
  const F = fitStated(G, rectSpec(stated, "any", "fit"));
  const d = distances(F.segments, (p) =>
    Math.abs(sdRoundRect(p, c, 60, 40, 10)),
  );
  assert.ok(
    d.median <= 0.5 && d.worst <= 1,
    `median ${d.median.toFixed(2)} worst ${d.worst.toFixed(2)} px`,
  );
});

test("perspective opening with a lit bevel band: the hole's edge is taken, not the band's", () => {
  // an irregular eight-sided hole (a regular one seen at an angle), a 5 px lit band round it
  const hole: Pt[] = regularCorners([100, 90], 8, 50).map(([x, y]) => [
    100 + (x - 100) * 1.15 + (y - 90) * 0.2,
    90 + (y - 90) * 0.75,
  ]);
  const pic = paint(
    200,
    180,
    (x, y) => {
      const d = sdPolygon([x, y], hole);
      return d < 0 ? 25 : d < 5 ? 205 : 110;
    },
    4,
    3,
  );
  const G = gradient(pic);
  const S = polygonSpec(jitter(hole, 4, 2), "nearest", "dark_inside", 9);
  S.corners = S.corners.map(() => 0);
  const F = fitStated(G, S);
  F.corners.forEach((cn) => assert.equal(cn.radius, 0));
  const d = distances(F.segments, (p) => Math.abs(sdPolygon(p, hole)));
  assert.ok(
    d.median <= 0.5 && d.worst <= 1,
    `median ${d.median.toFixed(2)} worst ${d.worst.toFixed(2)} px`,
  );
});

test("slot and circle stated as whole shapes, roughly placed", () => {
  const sdSlot = (p: Pt) => {
    const a = 40;
    const r = 20;
    const qx = Math.max(Math.abs(p[0] - 100) - a, 0);
    return Math.hypot(qx, p[1] - 80) - r;
  };
  const sdCircle = (p: Pt) => Math.hypot(p[0] - 100, p[1] - 80) - 30;
  for (const [name, sd, shape] of [
    ["slot", sdSlot, { shape: "slot", centre: [103, 77], size: [124, 36] }],
    ["circle", sdCircle, { shape: "circle", centre: [96, 83], size: [66, 66] }],
  ] as const) {
    const pic = paint(200, 160, (x, y) => (sd([x, y]) < 0 ? 60 : 180), 5, 4);
    const S = statedFromShape(
      {
        ...shape,
        centre: [...shape.centre] as Pt,
        size: [...shape.size] as [number, number],
      },
      { pref: "nearest", step: "any", search: 8 },
    );
    const F = fitStated(gradient(pic), S);
    const d = distances(F.segments, (p) => Math.abs(sd(p)));
    assert.ok(
      d.median <= 0.5 && d.worst <= 1,
      `${name}: median ${d.median.toFixed(2)} worst ${d.worst.toFixed(2)} px`,
    );
  }
});

test("a side hidden by an occluder is reported not seen and kept where stated; its neighbours stay right", () => {
  const box: Pt[] = [
    [50, 40],
    [150, 40],
    [150, 140],
    [50, 140],
  ];
  // the occluder covers the right side completely; its own edges lie 15 px either side
  const pic = paint(
    200,
    180,
    (x, y) =>
      x > 135 && x < 165 ? 140 : sdPolygon([x, y], box) < 0 ? 60 : 190,
    3,
    8,
  );
  const stated: Pt[] = [
    [52, 42],
    [148, 38],
    [152, 143],
    [48, 138],
  ];
  const F = fitStated(gradient(pic), rectSpec(stated));
  assert.equal(F.sides[1].seen, false, "right side not seen");
  assert.ok(F.sides[1].why, "a reason is given");
  for (const k of [0, 2, 3]) assert.ok(F.sides[k].seen, `side ${k + 1} seen`);
  // the left side and the visible parts of top and bottom lie on the box
  const left = F.segments[F.segSide.indexOf(3)];
  const d = distances([left], (p) => Math.abs(p[0] - 50));
  assert.ok(d.worst <= 1, `left side worst ${d.worst.toFixed(2)} px`);
  const top = sampleSegments([F.segments[F.segSide.indexOf(0)]], 0.5).filter(
    (p) => p[0] < 130,
  );
  assert.ok(
    Math.max(...top.map((p) => Math.abs(p[1] - 40))) <= 1,
    "top side on its edge",
  );
});

test("the shape op: state, adjust one side, accept; a parallel outline grown by a fitted width", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stated-op-"));
  const pic = join(dir, "oct.png");
  await encodePng(octagonPicture(), pic);
  const state = join(dir, "s.json");
  const stated = jitter(regularCorners(OCT.c, 8, OCT.a), 3, 4);
  const r1 = await run(state, {
    op: "shape",
    picture: pic,
    view: "left",
    name: "hole",
    points: stated,
    corners: "fit",
    side: "inner",
  });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.match(String(r1.fit), /closed, 8 sides/);
  assert.equal((r1.sides as unknown[]).length, 8);
  assert.ok(existsSync(String(r1.picture)));
  // take the outermost edge on side 3 only, then go back
  const r2 = await run(state, {
    op: "adjust",
    sides: { "3": { side: "outer" } },
  });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  const s3 = (r2.sides as { took: number; edges: number }[])[2];
  assert.equal(s3.took, s3.edges);
  await run(state, { op: "adjust", sides: { "3": { side: "inner" } } });
  const r3 = await run(state, { op: "accept" });
  assert.equal(r3.ok, true, JSON.stringify(r3));
  const r4 = await run(state, {
    op: "shape",
    name: "rim",
    offset_of: "hole",
    width: "fit",
    side: "outer",
    search: 10,
  });
  assert.equal(r4.ok, true, JSON.stringify(r4));
  const w = (r4.width as { width_px: number }).width_px;
  assert.ok(Math.abs(w - 7) <= 0.5, `width ${w} px`);
  const bad = await run(state, { op: "adjust", sides: { "9": { edge: 1 } } });
  assert.equal(bad.ok, false);
  assert.match(String(bad.next), /sides/);
  rmSync(dir, { recursive: true, force: true });
});

test("stated octagon on a textured face: the rim is found, not the texture", () => {
  const tex = (x: number, y: number) =>
    150 +
    30 * Math.sin(x * 1.3) * Math.cos(y * 0.9) +
    ((Math.floor(x / 3) + Math.floor(y / 3)) % 2) * 18;
  const G = gradient(octagonPicture(tex, 12));
  const outerOff = OCT.gaps[0] + OCT.gaps[1];
  const stated = jitter(regularCorners(OCT.c, 8, OCT.a + outerOff), 5, 21);
  const F = fitStated(G, polygonSpec(stated, "outer", "dark_inside"));
  const d = distances(F.segments, (p) => octDistance(2, p));
  assert.ok(
    d.median <= 0.5 && d.worst <= 1.2,
    `median ${d.median.toFixed(2)} worst ${d.worst.toFixed(2)} px`,
  );
});
