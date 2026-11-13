// Chamfer and fillet with a size per edge; a refusal names the limiting edge and the largest size that works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { FinishError, Part } from "../../../src/core3d/kernel/exact/part.ts";
import { PANEL, buildCaseA, rect } from "./exact-cases.ts";

const cad = await loadCad();

test("chamfer with a size per edge: each edge gets its own size", () => {
  const box = Part.extrude(cad, {
    id: "box",
    section: { ...rect(0, 0, 0.1, 0.06), plane: "front" },
    distance: 0.04,
  });
  const top = box
    .edges({ between: ["box:cap.end", "box:*"] })
    .items.map((e) => e.name)
    .sort();
  assert.equal(top.length, 4);
  const big = top[0];
  box.chamfer({
    id: "ch",
    edges: { between: ["box:cap.end", "box:*"] },
    distance: 0.002,
    sizes: { [big]: 0.008 },
  });
  assert.equal(box.unnamedCount, 0);
  const faces = box.faces({ op: "ch" }).items;
  assert.equal(faces.length, 4);
  const bigFace = faces.find((f) => f.name.includes(big));
  assert.ok(bigFace, faces.map((f) => f.name).join(", "));
  const others = faces.filter((f) => f !== bigFace).map((f) => f.area);
  assert.ok(
    others.every((a) => bigFace.area > a * 2),
    `${bigFace.area} vs ${others}`,
  );
  box.dispose();
});

test("fillet with a size per edge, and a refusal that names the limiting edge and the largest size", () => {
  const { part } = buildCaseA(cad);
  const rim = part
    .edges({ rimOf: "panel" })
    .items.map((e) => e.name)
    .sort();
  const limiting = rim[0];
  let err: FinishError | null = null;
  try {
    part.fillet({
      id: "rimF",
      edges: { rimOf: "panel" },
      radius: 0.0005,
      sizes: { [limiting]: 0.003 },
    });
  } catch (e) {
    err = e as FinishError;
  }
  assert.ok(err instanceof FinishError, String(err));
  assert.equal(err.tooShort.length, 1);
  assert.equal(err.tooShort[0].edge, limiting);
  assert.ok(
    err.message.includes(limiting) || err.place.includes(limiting),
    err.message,
  );
  assert.ok(
    err.largestWorking !== null &&
      err.largestWorking < PANEL.depth &&
      err.largestWorking > 0.0005,
    String(err.largestWorking),
  );
  assert.match(err.retry, /sizes: \{/);
  part.fillet({
    id: "rimF",
    edges: { rimOf: "panel" },
    radius: 0.0005,
    sizes: { [limiting]: err.largestWorking! },
  });
  assert.equal(part.unnamedCount, 0);
  assert.equal(part.faces({ op: "rimF" }).items.length, 4);
  part.dispose();
});

test("a size for an edge that is not selected is refused by name", () => {
  const box = Part.extrude(cad, {
    id: "box",
    section: { ...rect(0, 0, 0.1, 0.06), plane: "front" },
    distance: 0.04,
  });
  assert.throws(
    () =>
      box.chamfer({
        id: "ch",
        edges: { between: ["box:cap.end", "box:*"] },
        distance: 0.002,
        sizes: { "box:nothing|box:x": 0.001 },
      }),
    /box:nothing\|box:x/,
  );
  box.dispose();
});
