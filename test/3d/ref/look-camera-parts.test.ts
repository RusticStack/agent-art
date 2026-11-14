// The look camera part by part: a generated solid whose one part (the tower) sits elsewhere in the
// picture than in the model. The reply gives each body's shift and names the tower as standing
// out; with ignore: ["tower"] the camera settles on the rest within 2 px. And a picture turned far
// round its view (roll 70 degrees) is found from the rough view alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../src/core3d/ref/camera.ts";
import {
  cameraFromLook,
  projectBasis,
  type LookPair,
} from "../../../src/core3d/ref/lookcam.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { renderPicture, rng, thinSolid } from "./thin-solid.ts";

type V3 = [number, number, number];
const W = 960;
const H = 640;
const mesh = thinSolid();
const { centre } = meshCentre({
  positions: mesh.positions,
  indices: mesh.triangles,
});
const TRUTH = camBasis(
  { az: 35, el: 52, roll: 4, distance: 0.55, fov: 38, sx: 0, sy: 0 },
  centre,
  W,
  H,
);
const MOVE: V3 = [0.012, 0, 0.01];

function moved(m: RegionMesh, body: string, d: V3): RegionMesh {
  const P = Float64Array.from(m.positions);
  const on = new Set<number>();
  for (let t = 0; t < m.region.length; t++)
    if (m.regions[m.region[t]].name.startsWith(`${body}:`))
      for (let c = 0; c < 3; c++) on.add(m.triangles[3 * t + c]);
  for (const v of on) for (let k = 0; k < 3; k++) P[3 * v + k] += d[k];
  return { ...m, positions: P };
}

const corners = (body: string, m: RegionMesh = mesh): V3[] => {
  const out: V3[] = [];
  for (let t = 0; t < m.region.length; t++) {
    if (!m.regions[m.region[t]].name.startsWith(`${body}:`)) continue;
    for (let c = 0; c < 3; c++) {
      const v = m.triangles[3 * t + c];
      out.push([
        m.positions[3 * v],
        m.positions[3 * v + 1],
        m.positions[3 * v + 2],
      ]);
    }
  }
  return out;
};

function pairsOn(seed: number, px: number): LookPair[] {
  const r = rng(seed);
  const spec: [string, V3][] = [
    ["deck", [0, 1, 0]],
    ["deck", [1, 1, 0]],
    ["deck", [1, 1, 1]],
    ["deck", [0, 1, 1]],
    ["crate", [1, 1, 0]],
    ["pipe", [1, 1, 1]],
  ];
  return spec.map(([name, at], i) => {
    const cs = corners(name);
    const lo = [0, 1, 2].map((k) => Math.min(...cs.map((c) => c[k])));
    const hi = [0, 1, 2].map((k) => Math.max(...cs.map((c) => c[k])));
    const X = [0, 1, 2].map((k) => lo[k] + at[k] * (hi[k] - lo[k])) as V3;
    const p = projectBasis(TRUTH, X)!;
    const a = r() * 2 * Math.PI;
    return {
      name: `${name}${i}`,
      model: { name, at },
      picture: [p[0] + px * Math.cos(a), p[1] + px * Math.sin(a)],
    };
  });
}

test("one part moved: its shift is named, and with ignore the camera settles on the rest within 2 px", () => {
  const picture = renderPicture(moved(mesh, "tower", MOVE), TRUTH, W, H);
  // the tower's true shift in the picture (its centre, model against picture)
  const tc = corners("tower");
  const c0 = [0, 1, 2].map(
    (k) => tc.reduce((s, c) => s + c[k], 0) / tc.length,
  ) as V3;
  const p0 = projectBasis(TRUTH, c0)!;
  const p1 = projectBasis(TRUTH, [
    c0[0] + MOVE[0],
    c0[1] + MOVE[1],
    c0[2] + MOVE[2],
  ])!;
  const want = [p1[0] - p0[0], p1[1] - p0[1]];

  const fit = cameraFromLook(mesh, picture, { pairs: pairsOn(5, 4) });
  console.log(fit.text);
  const tower = fit.parts.find((p) => p.body === "tower")!;
  assert.ok(tower, fit.text);
  assert.ok(tower.standsOut, `tower should stand out\n${fit.text}`);
  assert.match(fit.text, /^parts: .*STANDS OUT .*tower.*ignore: \["tower"\]/m);

  const fit2 = cameraFromLook(mesh, picture, {
    pairs: pairsOn(5, 4),
    ignore: ["tower"],
  });
  console.log(fit2.text);
  // the rest through the fitted camera against the hidden one
  const errs: number[] = [];
  for (const b of ["deck", "crate", "pipe", "fin"])
    for (const X of corners(b)) {
      const a = projectBasis(fit2.basis, X)!;
      const t = projectBasis(TRUTH, X)!;
      errs.push(Math.hypot(a[0] - t[0], a[1] - t[1]));
    }
  errs.sort((a, b) => a - b);
  const med = errs[errs.length >> 1];
  assert.ok(med <= 2, `rest off by ${med.toFixed(2)} px median\n${fit2.text}`);
  assert.ok(fit2.errors.medianPx <= 2, fit2.text);
  const t2 = fit2.parts.find((p) => p.body === "tower")!;
  assert.ok(t2.ignored && t2.standsOut, JSON.stringify(t2));
  assert.ok(
    Math.hypot(t2.shift[0] - want[0], t2.shift[1] - want[1]) <= 3,
    `tower shift ${t2.shift} against ${want.map((v) => v.toFixed(1))}`,
  );
  assert.match(fit2.text, /^left out of the fit: tower /m);
  assert.throws(
    () =>
      cameraFromLook(mesh, picture, { pairs: pairsOn(5, 4), ignore: ["nope"] }),
    /ignore: no body or region "nope"/,
  );
});

test("a picture turned 70 degrees round its view: found from the rough view alone", () => {
  const T2 = camBasis(
    { az: 35, el: 52, roll: 70, distance: 0.55, fov: 38, sx: 0, sy: 0 },
    centre,
    W,
    H,
  );
  const picture = renderPicture(mesh, T2, W, H);
  const fit = cameraFromLook(mesh, picture, { from: "upper left front" });
  console.log(fit.text);
  assert.ok(fit.errors.medianPx <= 3, fit.text);
  const errs: number[] = [];
  for (const b of ["deck", "tower", "crate"])
    for (const X of corners(b)) {
      const a = projectBasis(fit.basis, X)!;
      const t = projectBasis(T2, X)!;
      errs.push(Math.hypot(a[0] - t[0], a[1] - t[1]));
    }
  errs.sort((a, b) => a - b);
  assert.ok(errs[errs.length >> 1] <= 3, `median ${errs[errs.length >> 1]}`);
  assert.match(fit.text, /searched \d+ views over the whole roll/);
});
