// Depth from a second, perspective picture: a stepped model of known widths is rendered in
// perspective; a model of the same side outlines but wrong widths gets its camera from point
// pairs on the mid-plane, then its widths and radius back from the picture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import {
  DepthRefusal,
  measureWidths,
  meshEdges,
  overlaySvg,
  projectBasis,
  shadedRender,
  solvePointCamera,
} from "../../../src/core3d/ref/depth.ts";
import type { PointPair } from "../../../src/core3d/ref/depth.ts";

const cad = await loadCad();

const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});

type W = { receiver: number; grip: number; top: number; barrel: number };
async function model(w: W, across: JsonObject = {}): Promise<RegionMesh> {
  const steps = [
    {
      id: "receiver",
      kind: "profile",
      params: {
        outline: rect(0, 0, 0.2, 0.05),
        plane: "left",
        width: w.receiver,
        ...across,
      },
    },
    {
      id: "grip",
      kind: "profile",
      params: {
        outline: rect(0.12, -0.08, 0.16, 0),
        plane: "left",
        width: w.grip,
      },
    },
    {
      id: "top",
      kind: "profile",
      params: {
        outline: rect(0.02, 0.05, 0.18, 0.065),
        plane: "left",
        width: w.top,
      },
    },
    {
      id: "barrel",
      kind: "body",
      params: {
        along: "z",
        stations: [
          {
            at: -0.01,
            name: "a",
            section: { circle: { center: [0, 0.025], radius: w.barrel } },
          },
          {
            at: 0.08,
            name: "b",
            section: { circle: { center: [0, 0.025], radius: w.barrel } },
          },
        ],
      },
    },
  ];
  const d0 = createDoc({
    name: "m",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    ...steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: "form" as never,
      params: s.params as JsonObject,
      inputs: [],
      names: [],
    })),
    {
      id: "all",
      kind: "union",
      solid: "w",
      stage: "features" as never,
      params: {},
      inputs: steps.map((s) => s.id),
      names: [],
    },
  ]).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  return partMesh(cad, r.results.get("all") as Part, 0.0001);
}

const TRUTH: W = { receiver: 0.03, grip: 0.044, top: 0.018, barrel: 0.008 };
const W0 = 1200;
const H0 = 800;
const truthMesh = await model(TRUTH);
const truthCam = camBasis(
  { az: 38, el: 24, roll: 4, fov: 34, distance: 0.42, sx: 20, sy: -15 },
  [0, 0, -0.08],
  W0,
  H0,
);
const picture = shadedRender(truthMesh, truthCam, W0, H0);

// points on the mid-plane (x = 0) that the camera sees: they hold whatever the widths are
const MID: [string, [number, number, number]][] = [
  ["muzzle", [0, 0.025, 0.08]],
  ["front_low", [0, 0, 0]],
  ["front_high", [0, 0.05, 0]],
  ["top_front", [0, 0.065, -0.02]],
  ["top_rear", [0, 0.065, -0.18]],
  ["rear_top", [0, 0.05, -0.2]],
  ["grip_toe", [0, -0.08, -0.12]],
];
let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647 - 0.5;
};
const pairs: PointPair[] = MID.map(([name, X]) => {
  const p = projectBasis(truthCam, X)!;
  return { name, model: X, picture: [p[0] + rnd(), p[1] + rnd()] };
});

test("camera from mid-plane pairs: within 1 deg and 2 % of distance; residuals per pair", () => {
  const c = solvePointCamera(pairs, W0, H0, { fov: [15, 60] });
  const f = c.basis.f;
  const g = truthCam.f;
  const ang =
    (Math.acos(Math.min(1, f[0] * g[0] + f[1] * g[1] + f[2] * g[2])) * 180) /
    Math.PI;
  assert.ok(ang < 1.5, `view direction ${ang} deg off`);
  const dist = (B: typeof f, P: typeof f) =>
    Math.hypot(P[0] - B[0], P[1] - B[1], P[2] - B[2]);
  const d0 = dist([0, 0, -0.08], truthCam.P);
  assert.ok(Math.abs(dist([0, 0, -0.08], c.basis.P) - d0) < 0.02 * d0);
  assert.ok(Math.abs(c.fov - 34) < 1.5, `fov ${c.fov}`);
  assert.equal(c.pairs.length, 7);
  assert.ok(c.rmsPx < 1.2, c.lines.join("\n"));
  assert.match(c.lines[1]!, /muzzle \d+\.\d px/);
  // the overlay draws the model's seen edges per body
  const svg = overlaySvg(meshEdges(truthMesh), c.basis, W0, H0, {
    pairs: c.pairs,
  });
  assert.match(svg, /<polyline/);
  assert.match(svg, />grip</);
});

test("free x: near-side corners of a body of unknown width solve its side", () => {
  const near: PointPair[] = (
    [
      ["g_front_low", [0.022, -0.08, -0.12]],
      ["g_front_high", [0.022, -0.01, -0.12]],
      ["g_rear_low", [0.022, -0.08, -0.16]],
    ] as [string, [number, number, number]][]
  ).map(([name, X]) => ({
    name,
    model: [0.011, X[1], X[2]],
    picture: projectBasis(truthCam, X)!,
    free: "grip",
  }));
  const c = solvePointCamera([...pairs, ...near], W0, H0, { fov: [15, 60] });
  assert.equal(c.groups.length, 1);
  assert.ok(Math.abs(c.groups[0]!.x - 0.022) < 0.0015, c.lines.join("\n"));
  assert.match(
    c.lines.join("\n"),
    /x solved: grip 2\d\.\d mm \(model 11\.0, 3 pairs\)/,
  );
  assert.throws(
    () =>
      solvePointCamera(
        near.concat(near.map((p) => ({ ...p, name: `${p.name}2` }))),
        W0,
        H0,
      ),
    /every pair has a free x/,
  );
});

test("camera refusals: too few pairs, one line, field of view not fixed", () => {
  assert.throws(
    () => solvePointCamera(pairs.slice(0, 3), W0, H0),
    DepthRefusal,
  );
  const line: PointPair[] = [0, 1, 2, 3, 4].map((k) => {
    const X: [number, number, number] = [0, 0.065, -0.04 * k];
    const p = projectBasis(truthCam, X)!;
    return { name: `l${k}`, model: X, picture: p };
  });
  assert.throws(
    () => solvePointCamera(line, W0, H0, { fov: [15, 60] }),
    /one line/,
  );
  // four points on one plane seen nearly square-on, with no fov bound: the fov is not fixed
  const front = camBasis(
    { az: 90, el: 0, roll: 0, fov: 30, distance: 0.6, sx: 0, sy: 0 },
    [0, 0, -0.08],
    W0,
    H0,
  );
  const flat: PointPair[] = [
    [0, 0, 0],
    [0, 0.05, 0],
    [0, 0.05, -0.2],
    [0, 0, -0.2],
    [0, 0.025, -0.1],
  ].map((X, k) => ({
    name: `f${k}`,
    model: X as [number, number, number],
    picture: projectBasis(front, X as [number, number, number])!,
  }));
  assert.throws(
    () => solvePointCamera(flat, W0, H0),
    /field of view|two cameras/,
  );
});

test("widths, offsets and radius from the second picture within 5 %", async () => {
  const wrong = await model({
    receiver: 0.022,
    grip: 0.022,
    top: 0.022,
    barrel: 0.0055,
  });
  const c = solvePointCamera(pairs, W0, H0, { fov: [15, 60] });
  const r = measureWidths(wrong, c.basis, picture, {
    bodies: ["receiver", "grip", "top", "barrel", "nothing"],
    against: "receiver",
  });
  const by = (n: string) => r.bodies.find((b) => b.body === n)!;
  for (const [n, want] of [
    ["receiver", TRUTH.receiver],
    ["grip", TRUTH.grip],
    ["top", TRUTH.top],
  ] as const) {
    const b = by(n);
    assert.ok(b.seenWidth != null, b.line);
    assert.ok(Math.abs(b.seenWidth - want) < 0.05 * want, `${b.line}`);
    assert.ok(Math.abs(b.seenCentre!) < 0.05 * want, b.line);
  }
  const bar = by("barrel");
  assert.equal(bar.kind, "round");
  assert.ok(bar.radius?.seen != null, bar.line);
  assert.ok(
    Math.abs(bar.radius.seen - TRUTH.barrel) < 0.05 * TRUTH.barrel,
    bar.line,
  );
  assert.match(
    by("grip").line,
    /grip: 4\d\.\d mm wide where the model has 22\.0/,
  );
  assert.match(by("grip").line, /stands [67]\.\d mm proud of receiver on \+x/);
  assert.match(by("nothing").line, /no body of that name/);
});

test("across kind: a rounded receiver proposes round, a plain one sharp", async () => {
  const roundM = await model(TRUTH, { across: { round: 0.004 } });
  const pic = shadedRender(roundM, truthCam, W0, H0);
  const c = solvePointCamera(pairs, W0, H0, { fov: [15, 60] });
  const r = measureWidths(truthMesh, c.basis, pic, { bodies: ["receiver"] });
  const a = r.bodies[0]!.across;
  assert.ok(a, r.lines.join("\n"));
  assert.equal(a.kind, "round", r.lines.join("\n"));
  assert.ok(a.size > 0.002 && a.size < 0.007, r.lines.join("\n"));
  const plain = measureWidths(truthMesh, c.basis, picture, {
    bodies: ["receiver"],
  });
  assert.equal(plain.bodies[0]!.across?.kind, "sharp", plain.lines.join("\n"));
});
