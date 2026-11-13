// Probe: load the extracts, close them, check, print bounds and centre-line landmarks, draw the dense base.
// Usage: node probe.ts <extract dir> <evidence dir>
import path from "node:path";
import { loadClosed, mirrorMap, validity, render, viewAt, sheet } from "./lib.ts";
import type { V3 } from "./lib.ts";

const [dir, ev] = process.argv.slice(2);
for (const name of ["mh-female-head", "mh-female-hand-left"]) {
  const d = loadClosed(path.join(dir, name + ".obj"));
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const p of d.P) for (let k = 0; k < 3; k++) ((lo[k] = Math.min(lo[k], p[k])), (hi[k] = Math.max(hi[k], p[k])));
  const v = validity(d.P, d.T);
  const mm = mirrorMap(d.P);
  console.log(name, { verts: d.P.length, base: d.base, tris: d.T.length / 3, caps: d.cap.size, valid: v.ok, msg: v.message, lo: lo.map((x) => +x.toFixed(4)), hi: hi.map((x) => +x.toFixed(4)), mirrorMissing: mm.missing, mirrorWorstMm: +(mm.worst * 1000).toFixed(2) });
  const c: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const fit = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) * 0.55;
  if (name.includes("head")) {
    // centre-line profile: z by y
    const cl = d.P.filter((p) => Math.abs(p[0]) < 0.0008).sort((a, b) => a[1] - b[1]);
    const rows: string[] = [];
    for (let y = lo[1]; y <= hi[1]; y += 0.01) {
      const band = cl.filter((p) => p[1] >= y && p[1] < y + 0.01);
      if (band.length) rows.push(`${y.toFixed(3)}: zmax ${Math.max(...band.map((p) => p[2])).toFixed(4)}`);
    }
    console.log(rows.join(" | "));
    const tiles = [0, 90].map((a) => render(d.P, d.T, viewAt(a), 640, c, fit, undefined, false, 0.01));
    await sheet(path.join(ev, "probe-head.png"), [tiles], 640, [["front: lines every 1 cm in x and y (bright at 5 cm: x=0, y=1.40,1.45,...)", "side from +x: lines in z (right = -z) and y"]], `dense head, centre ${c.map((x) => x.toFixed(3))}`);
  } else {
    const tiles = [0, 90, -90, 180].map((a) => render(d.P, d.T, viewAt(a), 360, c, fit, undefined, true));
    await sheet(path.join(ev, "probe-hand.png"), [tiles], 360, [["front +z", "+x", "-x", "back"]], `dense hand, centre ${c.map((x) => x.toFixed(3))}, half extent ${fit.toFixed(3)} m`);
  }
}
