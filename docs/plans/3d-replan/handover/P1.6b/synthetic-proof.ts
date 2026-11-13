// Overlays of the shape op on the generated doubled-rim octagon (no private content).
//   node docs/plans/3d-replan/handover/P1.6b/synthetic-proof.ts <out folder>
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import {
  OCT,
  octagonPicture,
  regularCorners,
  rng,
} from "../../../../../test/3d/ref/synthetic.ts";

const out = resolve(process.argv[2] ?? "evidence/P1.6b");
mkdirSync(out, { recursive: true });
const pic = join(out, "octagon.png");
await encodePng(octagonPicture(), pic);
const r = rng(3);
const corners = regularCorners(OCT.c, 8, OCT.a).map(([x, y]) => [
  Math.round(x + (r() - 0.5) * 12),
  Math.round(y + (r() - 0.5) * 12),
]);
const state = join(out, "octagon.json");
const calls: Record<string, unknown>[] = [
  {
    op: "shape",
    picture: pic,
    view: "left",
    name: "hole",
    points: corners,
    corners: "fit",
    side: "inner",
  },
  { op: "accept" },
  {
    op: "shape",
    name: "rim",
    offset_of: "hole",
    width: "fit",
    side: "outer",
    search: 10,
  },
];
for (const c of calls) {
  const reply = await run(state, c);
  console.log(
    JSON.stringify({
      op: c.op,
      ok: reply.ok,
      fit: reply.fit,
      width: reply.width,
      picture: reply.picture,
    }),
  );
}
