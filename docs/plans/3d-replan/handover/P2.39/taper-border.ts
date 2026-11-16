// P2.39 item 3: a tapered (linear swell, 26 to 17.6 mm) bordered frame with an opening, meshed
// at three rules. Prints faces, triangles per rule and the faces holding most of them.
//   node docs/plans/3d-replan/handover/P2.39/taper-border.ts [which] [dx] [blend]
// which: loop (a looped frame, the opening a traced polyline, default) | loopflat (no swell) |
//        plate (a plate with a rounded opening as a hole) | plateflat
// ROUND=1: a round border in 4 facets.
// dx: metres the whole frame is moved along u (default 0.6: far from the origin, as a frame on a
//     whole weapon is); blend: linear (default) or smooth (three stations)
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { buildProfile } from "../../../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../../../src/core3d/hard/profile.ts";
import type { LoopSpec } from "../../../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();
const which = process.argv[2] ?? "loop";
const DX = Number(process.argv[3] ?? 0.6);
const blend = process.argv[4] ?? "linear";
type V2 = [number, number];
// the frame runs slanted (an arm 10 degrees down), so its edges cross the swell's cuts
const sl = Math.tan((10 * Math.PI) / 180);
const at = (u: number, v: number): V2 => [DX + u, v - sl * u];
const poly = (pts: V2[]): LoopSpec =>
  ({
    start: pts[0]!,
    segments: pts.slice(1).map((p) => ({ to: p })),
    close: true,
  }) as LoopSpec;
// outer outline: a traced polyline (a point every 5 mm on the long sides, rounded ends)
const outer: V2[] = [];
for (let u = 0; u <= 0.4; u += 0.005) outer.push(at(u, 0));
for (let k = 1; k < 30; k++) {
  const a = -Math.PI / 2 + (Math.PI * k) / 30;
  outer.push(at(0.4 + 0.05 * Math.cos(a), 0.05 + 0.05 * Math.sin(a)));
}
for (let u = 0.4; u >= 0; u -= 0.005) outer.push(at(u, 0.1));
for (let k = 1; k < 30; k++) {
  const a = Math.PI / 2 + (Math.PI * k) / 30;
  outer.push(at(0.05 * Math.cos(a), 0.05 + 0.05 * Math.sin(a)));
}
// the opening: a slot sampled every 3 degrees round its ends, a point every 5 mm along
const slot: V2[] = [];
for (let u = 0.02; u <= 0.38; u += 0.005) slot.push(at(u, 0.025));
for (let k = 1; k < 60; k++) {
  const a = -Math.PI / 2 + (Math.PI * k) / 60;
  slot.push(at(0.38 + 0.025 * Math.cos(a), 0.05 + 0.025 * Math.sin(a)));
}
for (let u = 0.38; u >= 0.02; u -= 0.005) slot.push(at(u, 0.075));
for (let k = 1; k < 60; k++) {
  const a = Math.PI / 2 + (Math.PI * k) / 60;
  slot.push(at(0.02 + 0.025 * Math.cos(a), 0.05 + 0.025 * Math.sin(a)));
}
const swell = {
  stations:
    blend === "smooth"
      ? [
          { at: DX, width: 0.026 },
          { at: DX + 0.2, width: 0.023 },
          { at: DX + 0.415, width: 0.0176 },
        ]
      : [
          { at: DX, width: 0.026 },
          { at: DX + 0.415, width: 0.0176 },
        ],
  blend,
};
const border = process.env.ROUND
  ? { width: 0.003, drop: 0.002, profile: "round", facets: 4 }
  : { width: 0.003, drop: 0.001 };
const specs: Record<string, ProfileSpec> = {
  loop: {
    outline: poly(outer),
    width: 0.026,
    swell,
    loop: { inner: poly(slot), section: { border } },
  } as unknown as ProfileSpec,
  plate: {
    outline: poly(outer),
    holes: [poly(slot)],
    width: 0.026,
    swell,
    border,
  } as unknown as ProfileSpec,
};
specs.loopflat = { ...specs.loop!, swell: undefined } as ProfileSpec;
specs.plateflat = { ...specs.plate!, swell: undefined } as ProfileSpec;
const t0 = performance.now();
const p = buildProfile(cad, "frame", specs[which]!);
const ms = performance.now() - t0;
console.log(
  `${which} (${blend}, dx ${DX} m): ${p.faces({}).items.length} faces, built in ${(ms / 1000).toFixed(1)} s`,
);
for (const [t, a] of [
  [0.0006, 0.7],
  [0.0012, 1],
  [0.003, 1.5],
]) {
  const m = p.mesh(t!, a!);
  const per = new Map<string, number>();
  const names = p.names();
  for (const f of m.faceOfTriangle) {
    const n = names[f] ?? "?";
    per.set(n, (per.get(n) ?? 0) + 1);
  }
  const top = [...per]
    .sort((x, y) => y[1] - x[1])
    .slice(0, 4)
    .map(([n, c]) => `${n} ${c}`);
  console.log(
    `  ${t! * 1000} mm, ${a} rad: ${m.triangles.length / 3} triangles; most: ${top.join(", ")}`,
  );
}
