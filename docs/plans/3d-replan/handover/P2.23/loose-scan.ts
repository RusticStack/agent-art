// P2.23 scan for a generated reproduction: a grip-like body (rounded across, swelling), a
// shallow panel pocket on its side and a rounded boss on the panel's floor that runs into the
// panel's wall (allow_overlap), finished with a 0.6 mm chamfer on the outer edges as the weapon
// is. Prints, per place of the boss, the largest vertex tolerance the finish left.
//   node docs/plans/3d-replan/handover/P2.23/loose-scan.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { HardBuilder } from "../../../../../src/core3d/hard/build.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { docOf } from "../../../../../test/3d/hard/through-helpers.ts";

const cad = await loadCad();
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const rect = (u0: number, u1: number, v0: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const steps = (dy: number, dz: number, turn: number, swell: boolean) => [
  {
    id: "grip",
    kind: "profile",
    params: {
      outline: rect(0, 0.06, -0.12, 0),
      plane: "left",
      width: 0.032,
      across: { round: 0.007 },
      ...(swell
        ? {
            swell: [
              { at: 0, width: 0.031 },
              { at: 0.02, width: 0.036 },
              { at: 0.04, width: 0.035 },
              { at: 0.06, width: 0.028 },
            ],
          }
        : {}),
    },
  },
  {
    id: "panel",
    kind: "pocket",
    params: {
      face: "left",
      outline: { rounded: [0.015, 0.043, 0.004] },
      at: at(0.016, -0.06, -0.03),
      turn: 20,
      depth: 0.0009,
    },
  },
  {
    id: "sel",
    kind: "boss",
    params: {
      face: "panel:floor.left",
      outline: { rounded: [0.0131, 0.0066, 0.0023] },
      at: at(0.016, -0.06 + dy, -0.03 + dz),
      turn,
      height: 0.0016,
      allow_overlap: true,
    },
  },
  ...(process.env.STACK
    ? [
        {
          id: "rec",
          kind: "pocket",
          params: {
            face: "sel:top.left",
            outline: { rounded: [0.0095, 0.0034, 0.0012] },
            turn,
            depth: 0.0012,
          },
        },
        {
          id: "sw",
          kind: "boss",
          params: {
            face: "rec:floor.left",
            outline: { rect: [0.004, 0.003] },
            turn,
            at: at(0.016, -0.06 + dy + 0.001, -0.03 + dz - 0.0012),
            height: 0.0014,
            allow_overlap: true,
          },
        },
      ]
    : []),
  {
    id: "fin",
    kind: "finish",
    params: { clamp: true, rules: [{ chamfer: 0.0006, edges: "outer" }] },
  },
];
const dys = (process.env.DY ?? "0,0.008,0.012,0.016,0.018")
  .split(",")
  .map(Number);
const dzs = (process.env.DZ ?? "0,0.004,-0.004").split(",").map(Number);
const turns = (process.env.TURN ?? "40,-40").split(",").map(Number);
for (const swell of [true, false])
  for (const turn of turns)
    for (const dy of dys)
      for (const dz of dzs) {
        const b = new HardBuilder(cad);
        const r = await b.build(docOf(steps(dy, dz, turn, swell)));
        const p = r.results.get("fin");
        const ref = r.refusals.map((x) => `${x.id} ${x.class}`).join(", ");
        if (p instanceof Part) {
          const t = cad.tolerance(p.shape);
          console.log(
            `swell ${swell} turn ${turn} dy ${dy} dz ${dz}: vertex ${(t.vertex * 1000).toFixed(4)} mm at (${t.at.map((v) => v.toFixed(4)).join(", ")}), edge ${(t.edge * 1000).toFixed(4)} mm${ref ? `; ${ref}` : ""}`,
          );
        } else
          console.log(
            `swell ${swell} turn ${turn} dy ${dy} dz ${dz}: no part; ${ref}`,
          );
        b.dispose();
      }
