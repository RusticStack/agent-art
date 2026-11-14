// Proof helper for P3.2f (not product code): one or more trace calls on a state file, replies printed.
//   node docs/plans/3d-replan/handover/P3.2f/call.ts <state.json> <calls.json | '{"op":...}'>
// A calls file holds one call or a list of calls, run in order; the run stops at the first refusal.
import fs from "node:fs";
import { run } from "../../../../../src/core3d/ref/trace.ts";

const [state, arg] = process.argv.slice(2);
const text = fs.existsSync(arg) ? fs.readFileSync(arg, "utf8") : arg;
const parsed = JSON.parse(text) as unknown;
const calls = (Array.isArray(parsed) ? parsed : [parsed]) as Record<string, unknown>[];
for (const c of calls) {
  const r = await run(state, c);
  console.log(`--- ${String(c.op)}\n${JSON.stringify(r, null, 1)}`);
  if (r.ok === false) process.exit(1);
}
