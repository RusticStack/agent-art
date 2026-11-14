// Does a second library instance free its memory once dropped? Opens a sibling, grows its
// memory with many booleans, drops it, collects garbage, and prints the process memory.
// Run: node --expose-gc docs/plans/3d-replan/handover/P2.12/sibling-probe.ts [rounds]
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { Cad } from "../../../../../src/core3d/backends/cad.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const gb = (b: number) => `${(b / 2 ** 30).toFixed(2)} GB`;
const mem = (l: string) => {
  (globalThis as { gc?: () => void }).gc?.();
  const m = process.memoryUsage();
  console.log(
    `${l}: rss ${gb(m.rss)}, array buffers ${gb(m.arrayBuffers)}, external ${gb(m.external)}`,
  );
};
const grow = (c: Cad) => {
  const a = Part.extrude(c, {
    id: "a",
    section: { circle: { center: [0, 0], radius: 0.02 }, plane: "front" },
    distance: 0.05,
  });
  for (let i = 0; i < 60; i++) {
    const t = Part.extrude(c, {
      id: `t${i}`,
      section: {
        circle: {
          center: [0.015 * Math.cos(i), 0.015 * Math.sin(i)],
          radius: 0.002,
        },
        plane: "front",
        at: 0.01 + (0.03 * i) / 60,
      },
      distance: 0.002,
    });
    a.cut(t);
  }
  return a;
};
const cad = await loadCad();
mem("start");
const keep = grow(cad);
mem(`main instance grown (library ${gb(cad.memoryBytes())})`);
const rounds = Number(process.argv[2] ?? 3);
for (let r = 0; r < rounds; r++) {
  let sib: Cad | null = await cad.sibling();
  let p: Part | null = Part.unpack(sib, keep.pack());
  for (let k = 0; k < 4; k++) grow(sib);
  const back = Part.unpack(cad, p.pack());
  mem(
    `round ${r}: sibling library ${gb(sib.memoryBytes())}, part back with ${back.names().length} names`,
  );
  back.dispose();
  p = null;
  sib = null;
  await new Promise((res) => setTimeout(res, 50));
  mem(`round ${r}: sibling dropped`);
}
// the main instance still works (replicad points back at it)
const again = grow(cad);
console.log(`main instance after: closed ${again.measure().closed}`);
