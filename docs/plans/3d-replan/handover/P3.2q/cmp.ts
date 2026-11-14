// Use helper for P3.2l (not product code): the trace `compare` op on a model, its reply saved
// whole, a short summary printed with each picture line's ends in picture px.
//   node docs/plans/3d-replan/handover/P3.2l/cmp.ts <state.json> <model.json> <out.json> [x,y,w,h] [n]
import fs from "node:fs";
import { run } from "../../../../../src/core3d/ref/trace.ts";

const [state, mesh, out, rect, nArg] = process.argv.slice(2);
const call: Record<string, unknown> = {
  op: "compare",
  mesh,
  sensitivity: 1,
  min_length: 25,
};
if (rect && rect !== "-") call.rect = rect.split(",").map(Number);
const r = (await run(state, call)) as Record<string, unknown>;
fs.writeFileSync(out, JSON.stringify(r, null, 1));
if (r.ok === false) {
  console.log(JSON.stringify(r).slice(0, 1500));
  process.exit(1);
}
const st = JSON.parse(fs.readFileSync(state, "utf8")) as {
  suggested: {
    edges: { n: number; a: number[]; b: number[] }[];
  };
};
const edges = new Map(st.suggested.edges.map((e) => [e.n, e]));
const px = (p: number[]) => `${Math.round(p[0])},${Math.round(p[1])}`;
const n = Number(nArg ?? 14);
const lines = (r.creases as string[]) ?? [];
let shown = 0;
let section = "";
for (const l of lines) {
  if (!l.startsWith("  ")) {
    section = l;
    console.log(l);
    shown = 0;
    continue;
  }
  if (shown++ >= n) continue;
  const m = /edge (\d+)/.exec(l);
  const e = m ? edges.get(Number(m[1])) : undefined;
  console.log(
    `${l}${e && section.startsWith("picture") ? ` [${px(e.a)} -> ${px(e.b)}]` : ""}`,
  );
}
for (const k of Object.keys(r))
  if (!["ok", "creases", "picture"].includes(k))
    console.log(`${k}: ${JSON.stringify(r[k]).slice(0, 400)}`);
console.log(`picture: ${String(r.picture)}`);
