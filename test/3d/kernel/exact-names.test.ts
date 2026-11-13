// Case A: an exact part (drawn section with an arc, extruded, 40 cuts, chamfer by query).
// Every face must carry the id of the operation that made it and its role.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { buildCaseA } from "./cases.ts";

const cad = await loadCad();

const roleOk = (n: string) =>
  /^body:(side\.\d+|cap\.start|cap\.end)$/.test(n) ||
  /^(slot|hole|vent)\d+:(wall\.\d+|floor)$/.test(n) ||
  /^panel:(wall\.\d+|floor)$/.test(n) ||
  /^\w+:(chamfer|fillet)\[[^|]+\|[^\]]+\]$/.test(n);

test("case A: after extrude and 40 cuts every face has an operation id and a role", (t) => {
  const t0 = performance.now();
  const { part, cuts } = buildCaseA(cad);
  const ms = performance.now() - t0;
  assert.equal(cuts, 40);
  assert.ok(cad.isValid(part.shape));
  assert.equal(part.unnamedCount, 0);
  for (const n of part.names()) assert.ok(roleOk(n), `bad name ${n}`);
  const names = part.names();
  // the drawn section: 10 segments, segment 7 is the arc -> a curved side face
  for (let s = 0; s < 10; s++)
    assert.ok(names.includes(`body:side.${s}`), `side ${s}`);
  const arc = part.faces.find((f) => f.name?.role === "side.7")!;
  assert.equal(cad.faceInfo(arc.face).surface, "CYLINDRE");
  // each cut kind left its own faces
  assert.equal(names.filter((n) => /^slot\d+:wall/.test(n)).length, 48);
  assert.equal(names.filter((n) => /^hole\d+:floor$/.test(n)).length, 16);
  assert.equal(names.filter((n) => /^vent\d+:floor$/.test(n)).length, 11);
  assert.ok(names.includes("panel:floor"));
  t.diagnostic(
    `case A cuts: ${ms.toFixed(0)} ms, ${part.faces.length} faces, unnamed 0, by history ${part.log.at(-1)!.byHistory}`,
  );
});

test("case A: chamfer chosen by a query on names; chamfer faces are named by their two faces", (t) => {
  const { part } = buildCaseA(cad);
  const selected = part.edges({ between: ["body:cap.end", "body:side.*"] });
  assert.equal(selected.length, 10);
  const t0 = performance.now();
  const reply = part.chamfer({
    id: "rim",
    edges: { between: ["body:cap.end", "body:side.*"] },
    distance: 0.0008,
  });
  const ms = performance.now() - t0;
  assert.deepEqual(reply, { ok: true, edges: 10 });
  assert.equal(part.unnamedCount, 0);
  const chamfers = part.names().filter((n) => n.startsWith("rim:chamfer["));
  assert.equal(chamfers.length, 10);
  assert.ok(chamfers.includes("rim:chamfer[body:cap.end|body:side.7]"));
  for (const n of part.names()) assert.ok(roleOk(n), `bad name ${n}`);
  assert.equal(part.log.at(-1)!.byGeometry, 0);
  t.diagnostic(
    `chamfer 10 edges: ${ms.toFixed(0)} ms, ${part.faces.length} faces, unnamed 0`,
  );
});

test("case A: fillet tried the same way keeps every name", (t) => {
  const { part } = buildCaseA(cad);
  const t0 = performance.now();
  const reply = part.fillet({
    id: "round",
    edges: { between: ["body:cap.start", "body:side.*"] },
    radius: 0.001,
  });
  assert.equal(reply.ok, true);
  assert.equal(part.unnamedCount, 0);
  assert.equal(
    part.names().filter((n) => n.startsWith("round:fillet[")).length,
    10,
  );
  t.diagnostic(
    `fillet 10 edges: ${(performance.now() - t0).toFixed(0)} ms, ${part.faces.length} faces, by geometry ${part.log.at(-1)!.byGeometry}`,
  );
});

test("limit: a face split in two by a cut keeps the same name on both pieces (names are not unique per face)", () => {
  const { part } = buildCaseA(cad);
  // a slot from below through the bottom face and all of Z: the bottom face falls in two pieces
  part.cut({
    id: "split",
    outline: {
      start: [0.155, -0.01],
      segments: [
        { to: [0.157, -0.01] },
        { to: [0.157, 0.015] },
        { to: [0.155, 0.015] },
        { to: [0.155, -0.01] },
      ],
    },
    frame: { origin: [0, 0, -0.01], xDir: [1, 0, 0], normal: [0, 0, 1] },
    depth: 0.06,
  });
  assert.equal(part.unnamedCount, 0);
  // stated limit: both pieces are "body:side.0". A later package that needs one id per face
  // must add a piece index (ordered by position along the face) on top of the name.
  assert.equal(part.names().filter((n) => n === "body:side.0").length, 2);
});

test("case A: naming by geometry alone gives the same name to every face as the history", (t) => {
  const h = buildCaseA(cad, 0, "history").part;
  const g = buildCaseA(cad, 0, "geometry").part;
  h.chamfer({
    id: "rim",
    edges: { between: ["body:cap.end", "body:side.*"] },
    distance: 0.0008,
  });
  g.chamfer({
    id: "rim",
    edges: { between: ["body:cap.end", "body:side.*"] },
    distance: 0.0008,
  });
  assert.equal(g.unnamedCount, 0);
  assert.equal(g.faces.length, h.faces.length);
  // match faces of the two runs by a point on each face
  const hp = h.faces.map((f) => ({
    p: cad.faceInfo(f.face).point,
    n: h.names()[h.faces.indexOf(f)],
  }));
  let differ = 0;
  g.faces.forEach((f, i) => {
    const p = cad.faceInfo(f.face).point;
    const twin = hp.find(
      (x) => cad.distanceToPoint(h.faces[hp.indexOf(x)].face, p) < 1e-6,
    );
    if (!twin || twin.n !== g.names()[i]) differ++;
  });
  assert.equal(differ, 0);
  t.diagnostic(
    `geometry naming: ${g.faces.length} faces, all equal to history; geometry pass ${g.log
      .map((l) => l.ms)
      .reduce((a, b) => a + b, 0)
      .toFixed(0)} ms in total`,
  );
});
