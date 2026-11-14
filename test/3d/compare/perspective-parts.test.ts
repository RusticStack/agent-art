// Compare over a perspective picture part by part: a craft of named boxes rendered through a known
// camera, its parts masked from that render; a part moved by a known distance shows that gap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import {
  camBasis,
  groupRender,
  trianglesNamed,
} from "../../../src/core3d/ref/campairs.ts";
import { comparePerspectiveParts } from "../../../src/core3d/compare/perspective.ts";
import { craft } from "../ref/craft.ts";

const W = 640;
const H = 400;
const CAM: CamParams = {
  az: 40,
  el: 25,
  roll: 0,
  distance: 11,
  fov: 40,
  sx: 0,
  sy: 0,
};

test("perspective parts: on where the model matches, the moved pod off by its move in metres", () => {
  const truth = craft();
  const { centre } = meshCentre(truth.mesh);
  const { ids } = groupRender(truth.mesh, truth.part, CAM, centre, W, H);
  const maskOf = (name: string) => {
    const k = truth.names.indexOf(name);
    return Uint8Array.from(ids, (v) => (v === k ? 255 : 0));
  };
  const B = camBasis(CAM, centre, W, H);
  const names = ["canopy", "pod.left", "pod.right", "tail"];
  const run = (m: ReturnType<typeof craft>) =>
    comparePerspectiveParts(
      m.mesh,
      B,
      W,
      H,
      names.map((n) => ({
        name: n,
        mask: maskOf(n),
        tris: trianglesNamed(
          m.part,
          m.names.map((x) => `craft:${x}`),
          n,
        ),
      })),
    );
  const same = run(truth);
  for (const r of same.parts) {
    assert.ok(r.meanPx < 0.6, `${r.name} mean ${r.meanPx}`);
    assert.ok(r.overlap > 0.97, `${r.name} overlap ${r.overlap}`);
  }
  const moved = run(craft({ "pod.left": [0, 0.3, 0] }));
  const pod = moved.parts.find((r) => r.name === "pod.left")!;
  // a 0.3 m lift seen at an angle: the worst gap in metres at the pod's depth is near 0.3 m
  assert.ok(pod.worstM > 0.2 && pod.worstM < 0.36, `pod worst ${pod.worstM} m`);
  assert.ok(pod.meanPx > 3, `pod mean ${pod.meanPx}`);
  assert.ok(pod.depthM > 5 && pod.depthM < 16);
  for (const r of moved.parts.filter((x) => x.name !== "pod.left"))
    assert.ok(r.meanPx < 1, `${r.name} mean ${r.meanPx}`);
  assert.match(
    moved.lines[1],
    /^pod\.left: gap mean [\d.]+ px \(\d+ mm at [\d.]+ m\), worst/,
  );
});
