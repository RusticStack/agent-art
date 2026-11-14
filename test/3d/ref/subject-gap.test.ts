// The side sheet's gap through a perspective picture's camera, measured inside the subject only:
// the subject is the union of the picture's traced outlines, so a turned picture's dark corners
// never count. The model on the picture gives a gap of a few pixels; moved 20 mm, it grows.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AssetDoc } from "../../../src/core3d/doc/index.ts";
import { subjectGap } from "../../../src/core3d/ref/persp-sheet.ts";
import {
  BODIES,
  CAMERAS,
  H0,
  W0,
  boxesMesh,
  nearCorners,
  reader,
} from "./perspective-scene.ts";

const B = CAMERAS.high_front!;
const rd = reader(B, 3);
const names = ["receiver", "magazine", "stock"];
const bodies = BODIES.filter((b) => names.includes(b.name));
const doc = {
  references: {
    pictures: [
      {
        name: "L",
        file: "L.png",
        view: "perspective",
        mirrored: false,
        kind: "photo",
        size_px: [W0, H0],
        perspective: {
          stands_for: "left",
          basis: B,
          on: { default: "centre", outlines: {} },
        },
      },
    ],
    outlines: bodies.map((b) => {
      const c = nearCorners(b).map(rd);
      return {
        name: b.name,
        picture: "L",
        closed: true,
        made_by: "agent",
        segments_px: c.map((p, k) => [...p, ...c[(k + 1) % 4]!]),
      };
    }),
  },
} as unknown as AssetDoc;
const meshOf = (dz: number) => {
  const m = boxesMesh(
    bodies.map((b) => ({
      ...b,
      z: [b.z[0] + dz, b.z[1] + dz] as [number, number],
    })),
  );
  return { positions: m.positions, indices: m.triangles };
};

test("the gap inside the traced subject: small on the picture, larger when the model is moved", () => {
  const on = subjectGap(doc, "L", meshOf(0))!;
  assert.equal(on.outlines, 3);
  assert.ok(on.gapPx < 4, `on the picture: ${on.gapPx}`);
  const off = subjectGap(doc, "L", meshOf(0.02))!;
  assert.ok(off.gapPx > 10, `moved: ${off.gapPx}`);
});
