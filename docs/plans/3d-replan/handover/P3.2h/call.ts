// Use helper for P3.2h (not product code): trace calls from a file on a state, replies printed short.
//   node docs/plans/3d-replan/handover/P3.2h/call.ts <state.json> <calls.json> [keys,to,show]
// Long arrays are cut to their first items; with a key list only those reply keys are printed.
import fs from "node:fs";
import { run } from "../../../../../src/core3d/ref/trace.ts";

const [state, file, keys] = process.argv.slice(2);
const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Record<
  string,
  unknown
>[];
const want = keys ? keys.split(",") : null;

function cut(v: unknown, depth: number): unknown {
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x === "number"))
      return v.map((x) => Math.round(x * 1000) / 1000);
    const head = v.slice(0, 12).map((x) => cut(x, depth + 1));
    return v.length > 12 ? [...head, `... ${v.length} items`] : head;
  }
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = cut(x, depth + 1);
    return o;
  }
  if (typeof v === "number") return Math.round(v * 1000) / 1000;
  return v;
}

for (const c of calls) {
  const r = (await run(state, c)) as Record<string, unknown>;
  const shown = want
    ? Object.fromEntries(
        Object.entries(r).filter(([k]) => want.includes(k) || k === "ok"),
      )
    : r;
  console.log(`--- ${String(c.op)}\n${JSON.stringify(cut(shown, 0))}`);
  if (r.ok === false) {
    console.log(JSON.stringify(r));
    process.exit(1);
  }
}
