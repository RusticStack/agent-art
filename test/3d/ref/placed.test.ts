// An accepted outline at its traced place: metres in its view's plane from the stated origin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { placedOutline } from "../../../src/core3d/ref/placed.ts";
import { MPP, ORIGIN_PX, tracedBody } from "../hard/traced-body.ts";

test("outline in metres at its traced place, sides named as the overlay numbers them", () => {
  const refs = tracedBody();
  const h = placedOutline(refs, "housing", { origin_px: ORIGIN_PX });
  assert.equal(h.plane, "left");
  assert.equal(h.origin_from, "stated");
  // x 300..940 px, y 200..330 px; origin (600, 300); u right, v up
  assert.deepEqual(h.min, [(300 - 600) * MPP, -(330 - 300) * MPP]);
  assert.deepEqual(h.max, [(940 - 600) * MPP, -(200 - 300) * MPP]);
  assert.equal(h.loop.segments.length, 5);
  assert.equal(h.loop.segments[4]!.name, "side_5");
  assert.deepEqual(h.loop.start, [-0.075, 0.025]);
});

test("no origin: the picture centre, and the reply says so; unknown names list the nearest", () => {
  const refs = tracedBody();
  const h = placedOutline(refs, "rail");
  assert.equal(h.origin_from, "picture centre");
  assert.deepEqual(h.origin_px, [600, 350]);
  assert.throws(
    () => placedOutline(refs, "windw_1"),
    /No accepted outline is named "windw_1".*window_1/,
  );
});
