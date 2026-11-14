// The camera of a look picture from a finished model: a thin generated solid on a patterned
// backdrop through a hidden perspective camera, found from 6 point pairs with 15 px of noise, from
// a stated rough view alone, and a model whose shape differs named as such.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  camBasis,
  groupRenderBasis,
} from "../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../src/core3d/ref/camera.ts";
import {
  cameraFromLook,
  projectBasis,
  viewWords,
  type LookPair,
} from "../../../src/core3d/ref/lookcam.ts";
import { renderPicture, rng, thinSolid } from "./thin-solid.ts";

type V3 = [number, number, number];
const W = 960;
const H = 640;
const mesh = thinSolid();
const fm = { positions: mesh.positions, indices: mesh.triangles };
const { centre } = meshCentre(fm);
const TRUTH = camBasis(
  { az: 35, el: 52, roll: 4, distance: 0.55, fov: 38, sx: 0, sy: 0 },
  centre,
  W,
  H,
);
const picture = renderPicture(mesh, TRUTH, W, H);

const viewDir = (P: V3): V3 => {
  const d: V3 = [P[0] - centre[0], P[1] - centre[1], P[2] - centre[2]];
  const l = Math.hypot(...d);
  return d.map((v) => v / l) as V3;
};
const apart = (a: V3, b: V3) =>
  (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) /
  Math.PI;

function noisyPairs(seed: number, px = 15): LookPair[] {
  const r = rng(seed);
  const spec: [string, V3][] = [
    ["deck", [0, 1, 0]],
    ["deck", [1, 1, 0]],
    ["deck", [1, 1, 1]],
    ["deck", [0, 1, 1]],
    ["tower", [0.5, 1, 0.5]],
    ["crate", [1, 1, 0]],
  ];
  return spec.map(([name, at], i) => {
    // the point the pair names, projected through the hidden camera, moved 15 px
    const fake = cameraModelPoint(name, at);
    const p = projectBasis(TRUTH, fake)!;
    const a = r() * 2 * Math.PI;
    return {
      name: `${name}${i}`,
      model: { name, at },
      picture: [p[0] + px * Math.cos(a), p[1] + px * Math.sin(a)],
    };
  });
}

function cameraModelPoint(name: string, at: V3): V3 {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < mesh.region.length; t++) {
    if (!mesh.regions[mesh.region[t]].name.startsWith(`${name}:`)) continue;
    for (let c = 0; c < 3; c++) {
      const v = mesh.triangles[3 * t + c];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], mesh.positions[3 * v + k]);
        hi[k] = Math.max(hi[k], mesh.positions[3 * v + k]);
      }
    }
  }
  return [0, 1, 2].map((k) => lo[k] + at[k] * (hi[k] - lo[k])) as V3;
}

test("six pairs with 15 px of noise: within 3 px median outline gap and 2 degrees; both mirror cameras named", () => {
  const fit = cameraFromLook(mesh, picture, { pairs: noisyPairs(7) });
  const ang = apart(viewDir(fit.basis.P), viewDir(TRUTH.P));
  const fovTrue = (2 * Math.atan(H / 2 / TRUTH.F) * 180) / Math.PI;
  assert.ok(
    fit.errors.medianPx <= 3,
    `median outline gap ${fit.errors.medianPx} px\n${fit.text}`,
  );
  assert.ok(ang <= 2, `view ${ang.toFixed(2)} degrees off\n${fit.text}`);
  assert.ok(Math.abs(fit.fov - fovTrue) <= 2, `fov ${fit.fov} vs ${fovTrue}`);
  assert.ok(fit.mirror, "a thin model carries the mirror camera");
  assert.match(
    fit.text,
    /mirror cameras .* start: outline median .* mirror: outline median/,
  );
  assert.equal(fit.pairs.length, 6);
  assert.ok(fit.pairsAgree >= 5, fit.text);
  assert.ok(fit.errors.edgeAgree > 0.5, `edges ${fit.errors.edgeAgree}`);
  assert.match(fit.text, /^camera of the look picture: fov /);
  // the mask: found against the pattern
  let inter = 0;
  let uni = 0;
  const truthMask = new Uint8Array(W * H);
  const nt = mesh.triangles.length / 3;
  const ids = groupRenderBasis(fm, new Int32Array(nt), TRUTH, W, H).ids;
  for (let i = 0; i < W * H; i++) {
    truthMask[i] = ids[i] >= -1 ? 1 : 0;
    const m = fit.mask[i] >= 128 ? 1 : 0;
    if (m && truthMask[i]) inter++;
    if (m || truthMask[i]) uni++;
  }
  assert.ok(inter / uni > 0.9, `mask overlap ${(inter / uni).toFixed(3)}`);
});

test("no pairs: a stated rough view and the outline", () => {
  assert.deepEqual(
    viewWords("upper left front").map((v) => Math.round(v * 1000)),
    [577, 577, 577],
  );
  const fit = cameraFromLook(mesh, picture, { from: "upper left front" });
  const ang = apart(viewDir(fit.basis.P), viewDir(TRUTH.P));
  assert.ok(
    fit.errors.medianPx <= 3,
    `median ${fit.errors.medianPx}\n${fit.text}`,
  );
  assert.ok(ang <= 3, `view ${ang.toFixed(2)} degrees off\n${fit.text}`);
});

test("a model whose shape differs: the camera fits the rest and the place is named", () => {
  // the picture shows a fin 12 mm wider each side than the model
  const other = renderPicture(thinSolid({ fin: 0.012 }), TRUTH, W, H);
  const fit = cameraFromLook(mesh, other, { pairs: noisyPairs(7, 4) });
  const ang = apart(viewDir(fit.basis.P), viewDir(TRUTH.P));
  assert.ok(ang <= 3, `view ${ang.toFixed(2)} degrees off\n${fit.text}`);
  assert.ok(
    fit.shape.some((s) => s.body === "fin"),
    fit.text,
  );
  assert.match(fit.text, /shape differs from the picture .*fin at/);
});

test("refusals say what works", () => {
  assert.throws(() => cameraFromLook(mesh, picture, {}), /give "pairs"/);
  assert.throws(
    () =>
      cameraFromLook(mesh, picture, {
        pairs: [{ model: { name: "nope" }, picture: [1, 1] }],
      }),
    /no body, region or face "nope"/,
  );
  assert.throws(() => viewWords("sideways"), /unknown view word "sideways"/);
});
