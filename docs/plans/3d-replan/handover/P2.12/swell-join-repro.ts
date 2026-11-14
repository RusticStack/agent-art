// A smooth-swelled frame (a bar with a grip, an opening, round across edges) joined in a chain
// with boxes and through-rods that touch or cross its sides, as the frame chain of a build does:
// a block on top with the same width (sides in line with the frame's), a block on the grip's
// front, a block welded over a gap, a block flush with a side, one crossing a side, rods. Each
// join is checked and the worst tolerance printed: the public reproduction of the frame fault.
// Run: node docs/plans/3d-replan/handover/P2.12/swell-join-repro.ts [stations 2..6] [across] [profile module]
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { ProfileSpec } from "../../../../../src/core3d/hard/profile.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();
const n = Number(process.argv[2] ?? 6);
const across = JSON.parse(process.argv[3] ?? '{"round":0.004}');
const mod = process.argv[4] ?? "../../../../../src/core3d/hard/profile.ts";
const { buildProfile } = await import(mod);

// sides a little off square and a small corner arc, as traced outlines are: where such a side
// meets a curved swelled side, the library can only approximate their edge
const FRAME = {
  start: [0.0016, 0.03],
  segments: [
    { to: [0.2, 0.0312] },
    { to: [0.2, 0] },
    { to: [0.05, 0] },
    { to: [0.04, -0.01], through: [0.04293, -0.00293] },
    { to: [0.042, -0.08] },
    { to: [0.006, -0.08] },
    { to: [0.003, -0.076] },
    { to: [0, 0.0284] },
    { to: [0.0016, 0.03], through: [0.00047, 0.02953] },
  ],
  close: true,
} as LoopSpec;
// FRAME=b: a front leaning 2 degrees into a 45 degree corner arc of about 1.3 mm, a top that
// rises 0.6 degrees
if (process.env.FRAME === "b")
  Object.assign(FRAME, {
    start: [0.0058, 0.0302],
    segments: [
      { to: [0.2, 0.0323] },
      { to: [0.2, 0] },
      { to: [0.05, 0] },
      { to: [0.04, -0.01], through: [0.04293, -0.00293] },
      { to: [0.042, -0.08] },
      { to: [0.006, -0.08] },
      { to: [0.002, -0.0302] },
      { to: [0.0045, 0.0289] },
      { to: [0.0058, 0.0302], through: [0.0049, 0.0297] },
    ],
  });
const OPENING = {
  start: [0.125, 0.008],
  segments: [
    { to: [0.145, 0.008] },
    { to: [0.145, 0.022] },
    { to: [0.125, 0.022] },
  ],
  close: true,
} as LoopSpec;
// full width over the grip and the front, then narrower, then wider: the frame's pattern
const ALL = [
  { at: 0.08, width: 0.03 },
  { at: 0.1, width: 0.03 },
  { at: 0.12, width: 0.018 },
  { at: 0.15, width: 0.018 },
  { at: 0.17, width: 0.026 },
  { at: 0.19, width: 0.026 },
];
const st = ALL.slice(0, n);

const rect = (x0: number, x1: number, u0: number, u1: number): LoopSpec =>
  ({
    start: [x0, u0],
    segments: [{ to: [x1, u0] }, { to: [x1, u1] }, { to: [x0, u1] }],
    close: true,
  }) as LoopSpec;
/** A box x0..x1 across, u0..u1 along the bar, y0..y1 up (world z = -u). */
const box = (
  id: string,
  x: [number, number],
  u: [number, number],
  y: [number, number],
) =>
  Part.extrude(cad, {
    id,
    section: { ...rect(x[0], x[1], u[0], u[1]), plane: "top", at: y[0] },
    distance: y[1] - y[0],
  });
/** A rod across the bar at (u, v), radius r, from x0 to x1. */
const rod = (
  id: string,
  u: number,
  v: number,
  r: number,
  x: [number, number],
) =>
  Part.extrude(cad, {
    id,
    section: { circle: { center: [u, v], radius: r }, plane: "left", at: x[0] },
    distance: x[1] - x[0],
  });

const t0 = performance.now();
const body: Part = buildProfile(cad, "frame", {
  outline: FRAME,
  plane: "left",
  width: 0.03,
  across,
  swell: st,
  holes: [OPENING],
} as ProfileSpec);
const tol = (p: Part) => {
  const t = cad.tolerance(p.shape);
  return `tolerance ${(t.vertex * 1000).toExponential(2)} mm at (${t.at.map((x) => x.toFixed(4)).join(", ")})`;
};
console.log(
  `swell ${n} stations, across ${JSON.stringify(across)}: closed ${body.measure().closed}, ${tol(body)}, ${Math.round(performance.now() - t0)} ms`,
);
for (const l of refLines(body)) console.log(`  ${l}`);

const tools: [string, () => Part][] = [
  // a block on top with the frame's full width: its sides run on in line with the frame's
  [
    "top_same",
    () => box("top_same", [-0.015, 0.015], [-0.01, 0.07], [0.03, 0.05]),
  ],
  // a block on the grip's front face, narrower than the frame
  [
    "grip_front",
    () => box("grip_front", [-0.0125, 0.0125], [-0.03, 0], [-0.04, -0.01]),
  ],
  // flush with the side where it is the full width, overlapping the body
  [
    "flush_side",
    () => box("flush_side", [0.005, 0.015], [0.01, 0.03], [-0.05, -0.03]),
  ],
  // crossing the side where it narrows
  [
    "cross_side",
    () => box("cross_side", [0.004, 0.02], [0.105, 0.115], [0.01, 0.02]),
  ],
  // through-rods at the full width and where it is narrow
  ["rod_full", () => rod("rod_full", 0.02, -0.06, 0.002, [-0.02, 0.02])],
  ["rod_narrow", () => rod("rod_narrow", 0.135, 0.026, 0.0015, [-0.02, 0.02])],
  // a rod that ends flush on the side at the full width
  ["rod_flush", () => rod("rod_flush", 0.02, -0.04, 0.002, [-0.015, 0.015])],
];
let failed = 0;
for (const [name, make] of tools) {
  const t = make();
  try {
    body.join(t);
    console.log(`join ${name}: ok, closed ${body.measure().closed}`);
  } catch (e) {
    failed++;
    console.log(`join ${name}: ${(e as Error).message}`);
  }
}
// a block over a 0.5 mm gap in front of the grip, welded to it as a union's weld does
const gap = box("gap_block", [-0.01, 0.01], [-0.04, -0.0005], [-0.075, -0.05]);
try {
  const r = gap.weldInto(body, 0.0008, 0.0008, "weld");
  body.join(gap);
  console.log(
    `weld over the gap: ${r.length} face(s), ok, closed ${body.measure().closed}`,
  );
} catch (e) {
  failed++;
  console.log(`weld over the gap: ${(e as Error).message}`);
}
console.log(`${tol(body)}; failed ${failed}`);
