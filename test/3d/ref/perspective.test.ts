// Tracing in a perspective picture: the camera from what the picture gives (origin, a length,
// lines along two axes), outlines carried onto their side planes, against the flat-view
// assumption (one scale, one origin) on the same readings.
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { shadedRender } from "../../../src/core3d/ref/depth.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import assert from "node:assert/strict";
import {
  carrySegments,
  solveOffset,
  solvePerspective,
  type Statements,
  type V2,
  type V3,
} from "../../../src/core3d/ref/perspective.ts";
import { placedOutline } from "../../../src/core3d/ref/placed.ts";
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import {
  BODIES,
  CAMERAS,
  boxesMesh,
  H0,
  W0,
  leftUV,
  nearCorners,
  reader,
  type BoxBody,
} from "./perspective-scene.ts";

const byName = (n: string) => BODIES.find((b) => b.name === n)!;

/** What an agent states on the picture: readings of visible corners and edges. */
function statements(B: Basis): Statements {
  const rd = reader(B);
  const rc = byName("receiver");
  const edge = (b: BoxBody, y: number, z: [number, number]): [V2, V2] => [
    rd([b.hw, y, z[0]]),
    rd([b.hw, y, z[1]]),
  ];
  const up = (b: BoxBody, z: number): [V2, V2] => [
    rd([b.hw, b.y[0], z]),
    rd([b.hw, b.y[1], z]),
  ];
  return {
    stands_for: "left",
    origin: rd([rc.hw, 0, 0]),
    origin_on: { offset: rc.hw },
    length: {
      from: rd([rc.hw, 0, 0]),
      to: rd([rc.hw, 0, 0.45]),
      metres: 0.45,
      on: { offset: rc.hw },
    },
    along: [
      {
        axis: "z",
        lines: [
          "receiver",
          "stock",
          "barrel",
          "handle",
          "rail",
          "shroud",
        ].flatMap((n) => {
          const b = byName(n);
          return [edge(b, b.y[1], b.z), edge(b, b.y[0], b.z)];
        }),
      },
      {
        axis: "y",
        lines: [
          "receiver",
          "magazine",
          "butt",
          "muzzle",
          "grip",
          "stock",
        ].flatMap((n) => {
          const b = byName(n);
          return [up(b, b.z[0]), up(b, b.z[1])];
        }),
      },
    ],
    // one corner seen on the near and the far side (the top or the bottom face shows)
    twins: ["receiver", "stock", "butt"].flatMap((n) => {
      const b = byName(n);
      const y = B.P[1] > 0 ? b.y[1] : b.y[0];
      return b.z.map((z) => ({
        near: rd([b.hw, y, z]),
        far: rd([-b.hw, y, z]),
      }));
    }),
  };
}

/** A body's near side as the agent traces it (corners read), as picture segments. */
function traced(B: Basis, b: BoxBody): number[][] {
  const rd = reader(B, 11 + b.name.length);
  const c = nearCorners(b).map(rd);
  return c.map((p, k) => [...p, ...c[(k + 1) % 4]!]);
}

function worstMm(got: V2[], b: BoxBody): number {
  const truth = nearCorners(b).map(leftUV);
  return Math.max(
    ...got.map(
      (g, k) => Math.hypot(g[0] - truth[k]![0], g[1] - truth[k]![1]) * 1000,
    ),
  );
}

for (const [cam, B] of Object.entries(CAMERAS))
  test(`perspective picture (${cam}): body outlines within 5 mm, the flat view over 10 times that`, () => {
    const st = statements(B);
    const c = solvePerspective(st, W0, H0);
    assert.ok(c.rmsPx < 1.5, c.lines.join("\n"));
    const persp: number[] = [];
    const flat: number[] = [];
    const L = st.length!;
    const m = 0.45 / Math.hypot(L.to[0] - L.from[0], L.to[1] - L.from[1]);
    for (const b of BODIES) {
      const segs = traced(B, b);
      const { loop } = carrySegments(c.basis, "left", b.hw, segs, true);
      const got: V2[] = [
        loop.start,
        ...loop.segments.slice(0, 3).map((s) => s.to),
      ];
      persp.push(worstMm(got, b));
      // flat: one scale from the length, the origin pixel, no perspective
      const f = segs.map((s): V2 => [
        (s[0]! - st.origin[0]) * m,
        -(s[1]! - st.origin[1]) * m,
      ]);
      flat.push(worstMm(f, b));
    }
    const pw = Math.max(...persp);
    const fw = Math.max(...flat);
    console.log(
      `${cam}: ${c.lines[0]}; ${c.lines[1]}\n  carried worst ${pw.toFixed(2)} mm (median ${persp.sort((a, b) => a - b)[6]!.toFixed(2)}), flat worst ${fw.toFixed(1)} mm (median ${flat.sort((a, b) => a - b)[6]!.toFixed(1)})`,
    );
    assert.ok(pw < 5, `carried outlines off by ${pw.toFixed(2)} mm`);
    assert.ok(
      fw > 50,
      `the flat assumption is off by only ${fw.toFixed(1)} mm`,
    );
  });

test("a side plane's offset solved from twins (near and far top corners)", () => {
  const B = CAMERAS.high_front!;
  const c = solvePerspective(statements(B), W0, H0);
  const rd = reader(B, 3);
  const rc = byName("receiver");
  const twins = [0.05, 0.25, 0.4].map((z) => ({
    near: rd([rc.hw, rc.y[1], z] as V3),
    far: rd([-rc.hw, rc.y[1], z] as V3),
  }));
  const a = solveOffset(c.basis, "left", twins);
  assert.ok(Math.abs(a - rc.hw) < 0.004, `offset ${a}`);
});

test("refused without a size or with lines along one axis only; a stated fov is kept", () => {
  const B = CAMERAS.high_front!;
  const st = statements(B);
  assert.throws(
    () => solvePerspective({ ...st, length: undefined }, W0, H0),
    /nothing fixes the size/,
  );
  assert.throws(
    () =>
      solvePerspective({ ...st, along: [st.along![0]!], twins: [] }, W0, H0),
    /turn of the camera is not fixed/,
  );
  const c = solvePerspective({ ...st, fov: 55 }, W0, H0);
  assert.ok(Math.abs(c.fov - 55) < 1e-6);
  assert.ok(c.lines.some((l) => /fov stated/.test(l)));
});

test("an accepted outline of a perspective picture is placed in metres like a flat view's", () => {
  const B = CAMERAS.high_front!;
  const st = statements(B);
  const c = solvePerspective(st, W0, H0);
  const mag = byName("magazine");
  const segs = traced(B, mag);
  const refs = {
    pictures: [
      {
        name: "pic",
        file: "pic.png",
        view: "perspective",
        mirrored: false,
        kind: "photo" as const,
        size_px: [W0, H0] as [number, number],
        perspective: {
          stands_for: "left",
          statements: st,
          basis: c.basis,
          fov: c.fov,
          rms_px: c.rmsPx,
          fov_fixed: c.fovFixed,
          fov_fits: c.fovFits,
          on: { default: "centre", outlines: { mag: { offset: mag.hw } } },
        } as never,
      },
    ],
    outlines: [
      {
        name: "mag",
        picture: "pic",
        closed: true,
        made_by: "agent" as const,
        simplify_px: 2,
        segments_px: segs,
        bounds_px: [0, 0, 100, 100] as [number, number, number, number],
      },
    ],
  };
  const po = placedOutline(refs, "mag");
  assert.equal(po.plane, "left");
  assert.equal(po.offset, mag.hw);
  // box of the magazine's near side: u from -z1 to -z0, v from y0 to y1
  assert.ok(Math.abs(po.min[0] + mag.z[1]) < 0.003, `${po.min}`);
  assert.ok(Math.abs(po.max[1] - mag.y[1]) < 0.003, `${po.max}`);
  assert.equal(po.loop.segments[3]!.name, "side_4");
});

test("the trace CLI: perspective camera, a traced outline on its side plane, placed by ref", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-perspective-"));
  try {
    const B = CAMERAS.low_rear!;
    const pic = path.join(dir, "pic.png");
    await encodePng(shadedRender(boxesMesh(), B, W0, H0), pic);
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "perspective" });
    const st = statements(B);
    const r = (await run(state, { op: "perspective", ...st })) as Record<
      string,
      unknown
    >;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(fs.existsSync(String(r.picture)));
    const mag = byName("magazine");
    const rd = reader(B, 5);
    const pts = nearCorners(mag).map(rd);
    const s = (await run(state, {
      op: "shape",
      name: "mag",
      points: pts,
      closed: true,
      snap: false,
    })) as Record<string, unknown>;
    assert.equal(s.ok, true, JSON.stringify(s));
    assert.equal(
      ((await run(state, { op: "accept" })) as Record<string, unknown>).ok,
      true,
    );
    const o = (await run(state, {
      op: "perspective",
      on: { mag: { offset: mag.hw } },
    })) as Record<string, unknown>;
    assert.match(
      String((o.outlines as Record<string, string>).mag),
      / mm in the left plane, on the side plane 20 mm out$/,
    );
    const doc = JSON.parse(
      fs.readFileSync(path.join(dir, "s.asset.json"), "utf8"),
    );
    const po = placedOutline(doc, "mag");
    assert.ok(
      Math.abs(po.size[0] - 0.1) < 0.003 && Math.abs(po.size[1] - 0.18) < 0.003,
      `${po.size}`,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
