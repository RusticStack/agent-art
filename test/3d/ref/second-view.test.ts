// A second picture in which one part stands elsewhere (a stock pulled out): its pairs are
// solved with the stated pose, a pose asked as "solve" is found and said, free groups that come
// out impossible are named with a pose as the likely cause, and the overlay draws the part posed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { overlaySvg, projectBasis } from "../../../src/core3d/ref/depth.ts";
import type { MeshEdges } from "../../../src/core3d/ref/depth.ts";
import {
  posedEdges,
  solveSecondView,
} from "../../../src/core3d/ref/second-view.ts";
import type { BodyPair } from "../../../src/core3d/ref/second-view.ts";

type V3 = [number, number, number];
const W = 1200;
const H = 800;
const truth = camBasis(
  { az: 38, el: 24, roll: 4, fov: 34, distance: 0.5, sx: 0, sy: 0 },
  [0, 0, 0.05],
  W,
  H,
);
// the receiver on the mid-plane; the stock behind it (toward +Z), pulled out 30 mm in the picture
const FIXED: [string, V3][] = [
  ["muzzle", [0, 0.025, -0.1]],
  ["front_low", [0, 0, -0.05]],
  ["front_high", [0, 0.05, -0.05]],
  ["top_rear", [0, 0.065, 0.1]],
  ["grip_toe", [0, -0.08, 0.06]],
  ["rear_low", [0, 0, 0.12]],
];
const STOCK: [string, V3][] = [
  ["pad_top", [0, 0.04, 0.3]],
  ["pad_low", [0, -0.05, 0.3]],
  ["rod_front", [0, 0.02, 0.18]],
  ["pad_side", [0.02, 0.0, 0.3]],
];
const SLID = 0.03;
let seed = 11;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return (seed / 2147483647 - 0.5) * 0.6;
};
const seen = (X: V3): [number, number] => {
  const p = projectBasis(truth, X)!;
  return [p[0] + rnd(), p[1] + rnd()];
};
const fixedPairs: BodyPair[] = FIXED.map(([name, X]) => ({
  name,
  model: X,
  picture: seen(X),
}));
const stockPairs: BodyPair[] = STOCK.map(([name, X]) => ({
  name,
  model: X,
  body: "stock",
  picture: seen([X[0], X[1], X[2] + SLID]),
}));

test("a pose asked as solve is found and said; the camera fits with it", () => {
  const v = solveSecondView([...fixedPairs, ...stockPairs], W, H, {
    fov: [20, 50],
    poses: [{ body: "stock", slide: ["z", "solve"] }],
  });
  const p = v.poses[0]!;
  assert.ok(Math.abs(p.value - SLID) < 0.002, `slide ${p.value}`);
  assert.ok(v.rmsPx < 1.5, v.lines.join("\n"));
  assert.match(
    v.lines.join("\n"),
    /pose found: "stock" stands 0\.03\d m further along \+Z in this picture/,
  );
});

test("a stated pose is used as given", () => {
  const v = solveSecondView([...fixedPairs, ...stockPairs], W, H, {
    fov: [20, 50],
    poses: [{ body: "stock", slide: ["z", SLID] }],
  });
  assert.ok(v.rmsPx < 1.5);
  assert.match(v.lines.join("\n"), /pose used: "stock"/);
});

test("free groups that come out impossible are named with a pose as the likely cause", () => {
  // the stock's near side as a free group: its x must absorb the 30 mm slide and goes wrong
  const freePairs: BodyPair[] = (
    [
      ["s_a", [0.02, 0.04, 0.3]],
      ["s_b", [0.02, -0.05, 0.3]],
      ["s_c", [0.02, 0.04, 0.22]],
      ["s_d", [0.02, -0.05, 0.22]],
    ] as [string, V3][]
  ).map(([name, X]) => ({
    name,
    model: X,
    free: "pad",
    body: "stock",
    picture: seen([X[0], X[1], X[2] + 0.06]),
  }));
  const v = solveSecondView([...fixedPairs, ...freePairs], W, H, {
    fov: [20, 50],
    box: { min: [-0.023, -0.1, -0.15], max: [0.023, 0.08, 0.32] },
  });
  assert.equal(v.impossible.length, 1, v.lines.join("\n"));
  const text = v.lines.join("\n");
  assert.match(text, /impossible: group "pad" x -?\d+\.\d mm/);
  assert.match(
    text,
    /pose: \[\{ "body": "stock", "slide": \["z", "solve"\] \}\]/,
  );
});

test("a pose without pairs on its body is refused; the overlay draws a posed body moved", () => {
  assert.throws(
    () =>
      solveSecondView(fixedPairs, W, H, {
        fov: [20, 50],
        poses: [{ body: "stock", slide: ["z", "solve"] }],
      }),
    /no pair has body: "stock"/,
  );
  // one edge per body: receiver at z 0, stock at z 0.25
  const E: MeshEdges = {
    pos: Float64Array.from([
      0, 0, 0, 0, 0.05, 0, 0.01, 0, 0, 0, 0, 0.25, 0, 0.05, 0.25, 0.01, 0, 0.25,
    ]),
    edges: Int32Array.from([0, 1, 0, 3, 4, 1]),
    bodies: ["receiver", "stock"],
    triBody: Int32Array.from([0, 1]),
    tri: Int32Array.from([0, 1, 2, 3, 4, 5]),
    normals: new Float32Array(12),
  };
  const P = posedEdges(
    E,
    [{ body: "stock", slide: ["z", 0.03] }],
    [{ body: "stock", kind: "slide", axis: "z", value: 0.03, solved: false }],
  );
  assert.equal(P.pos[11], 0.28);
  assert.equal(P.pos[2], 0);
  // a close look: only what lies in the rect is drawn, and the legend names only that
  const pr = projectBasis(truth, [0, 0.025, 0])!;
  const svg = overlaySvg(P, truth, W, H, {
    view: { x: pr[0] - 40, y: pr[1] - 60, w: 80, h: 120, zoom: 4 },
  });
  assert.match(svg, /width="320" height="480"/);
  assert.match(svg, />receiver</);
  assert.doesNotMatch(svg, />stock</);
});

test("the trace CLI: second_view with a pose solved, overlay of one body in a rect, measure", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-second-view-"));
  try {
    const pic = path.join(dir, "second.png");
    fs.writeFileSync(
      pic,
      await encodePng({
        width: W,
        height: H,
        channels: 3,
        data: new Uint8Array(W * H * 3).fill(90),
      }),
    );
    // two quads: the receiver on the mid-plane, the stock behind it
    const quad = (z0: number, z1: number, y0: number, y1: number) => [
      [0.01, y0, z0],
      [0.01, y1, z0],
      [0.01, y1, z1],
      [0.01, y0, z1],
    ];
    const pos = [
      ...quad(-0.1, 0.12, -0.02, 0.06),
      ...quad(0.18, 0.3, -0.05, 0.04),
    ].flat();
    const mesh = {
      positions: pos,
      triangles: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
      region: [0, 0, 1, 1],
      regions: [{ name: "receiver:side_left" }, { name: "stock:side_left" }],
      hardEdges: [],
    };
    const meshFile = path.join(dir, "m.json");
    fs.writeFileSync(meshFile, JSON.stringify(mesh));
    const state = path.join(dir, "s.json");
    await run(state, { op: "open", picture: pic, view: "perspective" });
    const r = await run(state, {
      op: "second_view",
      pairs: [...fixedPairs, ...stockPairs],
      fov: [20, 50],
      pose: { body: "stock", slide: ["z", "solve"] },
      mesh: meshFile,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match((r.lines as string[]).join("\n"), /pose found: "stock"/);
    assert.ok(fs.existsSync(String(r.picture)));
    const pr = projectBasis(truth, [0.01, 0.02, 0])!;
    const o = await run(state, {
      op: "overlay",
      mesh: meshFile,
      bodies: ["receiver"],
      rect: [Math.round(pr[0] - 100), Math.round(pr[1] - 100), 200, 200],
      zoom: 3,
    });
    assert.equal(o.ok, true, JSON.stringify(o));
    assert.deepEqual(o.size_px, [600, 600]);
    assert.deepEqual(o.drawn, ["receiver"]);
    const m = await run(state, {
      op: "measure",
      mesh: meshFile,
      bodies: ["stock"],
    });
    assert.equal(m.ok, true, JSON.stringify(m));
    const bad = await run(state, {
      op: "overlay",
      view: "other",
      mesh: meshFile,
    });
    assert.notEqual(bad.ok, true);
    assert.match(JSON.stringify(bad), /no second view \\"other\\"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
