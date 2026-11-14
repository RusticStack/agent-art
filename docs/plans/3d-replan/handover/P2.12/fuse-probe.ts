// Reads two shapes written with cad.toBytes (or BinTools), joins them and says which faces and
// edges of the result the validity check finds bad, with their surface or curve, size and place.
// Run: node docs/plans/3d-replan/handover/P2.12/fuse-probe.ts <a.bin> <b.bin> [fuse|cut|common]
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { ShapeRef } from "../../../../../src/core3d/backends/cad.ts";

const [fa, fb, op = "fuse"] = process.argv.slice(2);
const cad = await loadCad();
const a = cad.fromBytes(new Uint8Array(fs.readFileSync(fa!)));
const b = cad.fromBytes(new Uint8Array(fs.readFileSync(fb!)));
const p3 = (v: number[]) => `(${v.map((x) => x.toFixed(5)).join(", ")})`;
const say = (label: string, s: ShapeRef) => {
  const bb = cad.bounds(s, true);
  console.log(
    `${label}: valid ${cad.isValid(s)}, solids ${cad.solidCount(s)}, faces ${cad.faces(s).length}, volume ${(cad.volume(s) * 1e9).toFixed(1)} mm3, ${p3(bb.min)} to ${p3(bb.max)} m`,
  );
};
say("a", a);
say("b", b);
const t = performance.now();
const r =
  op === "cut"
    ? cad.cut(a, b)
    : op === "common"
      ? cad.common(a, b)
      : cad.fuse(a, b);
console.log(`${op} ${Math.round(performance.now() - t)} ms`);
say("result", r.shape);
const bad = cad.invalidParts(r.shape);
for (const f of bad.faces) {
  const i = cad.faceInfo(f);
  const bb = cad.bounds(f, true);
  console.log(
    `  bad face ${i.surface} area ${(i.area * 1e6).toFixed(3)} mm2 ${p3(bb.min)} to ${p3(bb.max)}`,
  );
}
for (const e of bad.edges) {
  const i = cad.edgeInfo(e);
  const bb = cad.bounds(e, true);
  console.log(
    `  bad edge ${JSON.stringify(i).slice(0, 160)} ${p3(bb.min)} to ${p3(bb.max)}`,
  );
}
// which faces of a and b touch the bad places
for (const [label, s] of [
  ["a", a],
  ["b", b],
] as const)
  for (const f of cad.faces(s)) {
    const near = [...bad.faces, ...bad.edges].some(
      (x) => cad.distance(f, x) < 1e-6,
    );
    if (!near) continue;
    const i = cad.faceInfo(f);
    const bb = cad.bounds(f, true);
    console.log(
      `  ${label} face near: ${i.surface} area ${(i.area * 1e6).toFixed(3)} mm2 normal ${i.normal ? p3(i.normal) : "-"} ${p3(bb.min)} to ${p3(bb.max)}`,
    );
  }
