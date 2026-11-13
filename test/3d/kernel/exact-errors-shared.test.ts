// One error type for the kernel and its callers: stable string codes (the earlier codes kept as
// they were), callers' own `<kind>.<cause>` codes, and the nearest names for an unknown name.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ERROR_CODES,
  KernelError,
  isKernelError,
  nearestNames,
  unknownName,
} from "../../../src/core3d/kernel/exact/errors.ts";

test("the codes are a stable list: every earlier code is still there", () => {
  const earlier = [
    "section.open",
    "section.crossing",
    "section.zero",
    "section.corner",
    "section.offset",
    "section.hole",
    "section.plane",
    "section.simplify",
    "extrude.zero",
    "extrude.draft",
    "revolve.axis",
    "loft.sections",
    "sweep.path",
    "shell.thick",
    "shell.open",
    "boolean.failed",
    "boolean.empty",
    "boolean.miss",
    "boolean.pieces",
    "finish.size",
    "finish.none",
    "query.empty",
    "query.name",
    "memory",
    "library",
  ];
  for (const c of earlier) assert.ok(ERROR_CODES.includes(c as never), c);
  for (const c of [
    "rename.clash",
    "rename.empty",
    "transform.matrix",
    "mirror.plane",
  ])
    assert.ok(ERROR_CODES.includes(c as never), c);
  assert.equal(new Set(ERROR_CODES).size, ERROR_CODES.length);
});

test("a caller raises its own code on the same type, and tells codes apart", () => {
  const e = new KernelError(
    "form.touch",
    "The half does not touch the plane.",
    "x 0.01 to 0.1 m",
    "extend the half to x = 0",
  );
  assert.equal(
    e.message,
    "The half does not touch the plane. Where: x 0.01 to 0.1 m. Fix: extend the half to x = 0",
  );
  const asUnknown: unknown = e;
  assert.ok(isKernelError(asUnknown));
  assert.ok(isKernelError(asUnknown, "form.touch"));
  assert.ok(!isKernelError(asUnknown, "query.name"));
  assert.ok(!isKernelError(new Error("x")));
});

test("an unknown name lists the nearest existing names", () => {
  const names = [
    "body:cap.start",
    "body:cap.end",
    "body:side.0",
    "body:side.1",
    "slot:wall.0",
  ];
  assert.deepEqual(nearestNames("body:cap.edn", names), [
    "body:cap.end",
    "body:cap.start",
    "body:side.0",
  ]);
  assert.deepEqual(nearestNames("slot:wal.0", names, 1), ["slot:wall.0"]);
  const e = unknownName("face", "body:cap.edn", names);
  assert.equal(e.code, "query.name");
  assert.match(e.message, /^No face is named "body:cap.edn"\./);
  assert.match(e.place, /nearest names: "body:cap.end"/);
  assert.ok(e.retry.length > 0);
  assert.match(unknownName("part", "x", []).place, /there is no part yet/);
});
