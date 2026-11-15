// scratch: a fuzzy join across a 1.5 mm gap leaves a valid solid with a 3 mm loose vertex; where a
// part that touches it makes the next one-call join fall apart or turn invalid
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const box = (
  id: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  d: number,
) =>
  Part.extrude(cad, {
    id,
    section: {
      plane: "front",
      start: [x0, y0],
      segments: [
        { to: [x1, y0] },
        { to: [x1, y1] },
        { to: [x0, y1] },
        { to: [x0, y0] },
      ],
    },
    distance: d,
  } as never);
const gap = 0.0015;
const a = box("a", 0, 0, 0.02, 0.01, 0.01);
const b = box("b", 0.02 + gap, 0.002, 0.03, 0.008, 0.01);
const sc = cad.scope();
const loose = sc.run(
  () => cad.fuseMany([a.shape, b.shape], { fuzzy: gap * 1.2 }).shape,
);
console.log(
  JSON.stringify(cad.tolerance(loose)),
  cad.isValid(loose),
  cad.volume(loose),
);
for (const x of [0.012, 0.016, 0.019, 0.0205, 0.022, 0.025])
  for (const y of [0.01, -0.002]) {
    const c = box("c", x - 0.002, y, x + 0.002, y + 0.002, 0.012);
    const s2 = cad.scope();
    s2.run(() => {
      const r = cad.fuseMany([loose, c.shape]);
      const r3 = cad.fuseMany([loose, c.shape], { fuzzy: 1e-7 });
      const exp = cad.volume(loose) + cad.volume(c.shape);
      console.log(
        `c at ${x} ${y}: plain ${cad.solidCount(r.shape)} valid ${cad.isValid(r.shape)} vol ${(cad.volume(r.shape) / exp).toFixed(4)}; fuzzy ${cad.solidCount(r3.shape)} valid ${cad.isValid(r3.shape)} vol ${(cad.volume(r3.shape) / exp).toFixed(4)}; distance ${cad.distance(loose, c.shape).toExponential(2)}`,
      );
    });
    s2.free();
  }
