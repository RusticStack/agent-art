// Times the mesh validity check on the 186 000-triangle field body (P1.3 proof case C).
// Not product code. Run from the worktree root: node docs/plans/3d-replan/handover/P1.2b/check-time.ts
import {
  MeshKernel,
  checkMesh,
  finalCheck,
  kernelWithCheck,
} from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { Primitive } from "../../../../../src/core3d/kernel/mesh/index.ts";

const CASE_C: Primitive[] = [
  { kind: "capsule", name: "body", a: [-3, 0, 0], b: [3, 0, 0.2], radius: 0.9 },
  { kind: "capsule", name: "wing", a: [0, -3.2, -0.1], b: [0, 3.2, -0.1], radius: 0.35 },
  { kind: "capsule", name: "pod", a: [1.2, 0, 0.6], b: [2.0, 0, 0.7], radius: 0.55 },
];
const k = await MeshKernel.load();
const ms = (f: () => unknown): [number, unknown] => {
  const t = performance.now();
  const r = f();
  return [performance.now() - t, r];
};
const args = { op: "hull", primitives: CASE_C, smoothness: 0.6, resolution: 0.04 };
const [tField, m] = ms(() => k.field(args)) as [number, { triangles: Uint32Array }];
console.log(`field with its check: ${tField.toFixed(0)} ms, ${m.triangles.length / 3} triangles`);
for (let i = 0; i < 2; i++) {
  const [tFull] = ms(() => checkMesh(m as never));
  const [tQuick] = ms(() => checkMesh(m as never, { skipSelfIntersection: true }));
  console.log(`check full ${tFull.toFixed(0)} ms, without self-intersection ${tQuick.toFixed(0)} ms`);
}
const quick = kernelWithCheck(k, { check: "auto" });
const [tq] = ms(() => quick.field(args));
const none = kernelWithCheck(k, { check: "none" });
const [tn, mn] = ms(() => none.field(args));
const [tf] = ms(() => finalCheck(mn as never));
console.log(
  `field with check auto (quick at this size): ${tq.toFixed(0)} ms; check none: ${tn.toFixed(0)} ms; final full check once: ${tf.toFixed(0)} ms`,
);
