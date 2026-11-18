// P7.13 probe: self-crossings of each drape piece of a style before the union.
// Usage: node probe-cross.ts <style> [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import {
  HAIR_STYLES,
  BEARDS,
  drapePiece,
  scalpGround,
  scalpFrame,
  capThickness,
} from "../../../../../src/core3d/human/hair/index.ts";
import type {
  DrapePart,
  CapPart,
} from "../../../../../src/core3d/human/hair/index.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";

const ALL = { ...HAIR_STYLES, ...BEARDS };
const [name = "swept_back", sex = "female"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const fr = scalpFrame(f, ALL[name].hairline ?? {});
const cap = ALL[name].parts.find((p) => p.part === "cap") as CapPart;
const g = scalpGround(fr, (u, v) => capThickness(cap, u, v));
ALL[name].parts.forEach((p, k) => {
  if (p.part !== "drape" || p.on === "jaw") return;
  const r = drapePiece(
    g,
    { ...(p as DrapePart), ...JSON.parse(process.env.OVER ?? "{}") },
    (a) => [a[0], a[1] as number],
    (q) => {
      const [u, v] = fr.uvOf(q);
      return capThickness(cap, u, v);
    },
    0.04,
    1,
  );
  const pc = r.pieces[Number(process.env.PIECE ?? 0)] ?? r.pieces[0];
  const all = r.pieces.map(
    (q) =>
      crossings(Float64Array.from(q.positions), Uint32Array.from(q.triangles))
        .count,
  );
  console.log(`strip crossings: ${all.join(",")}`);
  const c = crossings(
    Float64Array.from(pc.positions),
    Uint32Array.from(pc.triangles),
  );
  const nt = pc.triangles.length / 3;
  const S = r.guides[0].pts.length - 1;
  const sheet = 2 * (r.guides.length - 1) * S * 2;
  const kinds = [...c.triangles].map((t) =>
    t < sheet
      ? (t % 2 ? "inner" : "outer") + `@row${Math.floor((t >> 2) % S)}`
      : "wall",
  );
  console.log(
    `part ${k}: ${r.guides.length} columns, ${c.count} crossings, ${nt} tris: ${kinds.slice(0, 16).join(" ")}`,
  );
});
