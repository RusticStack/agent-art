// Proof script (not product code), item 8: one part of a tracing state through the facet graph,
// accepted and built as a facet body; the body is written for build-facetpod.ts.
//   node docs/plans/3d-replan/handover/P3.2n/part-facets.ts <state.json> <part> <out.json>
//     [facets call JSON] [close JSON] [pad px]
import fs from "node:fs";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";

const [state, part, outFile, callJson, closeJson, padArg] =
  process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(state, "utf8"));
const marks = Object.entries(st.points as Record<string, [number, number]>)
  .filter(([n]) => st.markPart?.[n] === part)
  .map(([, p]) => p);
const pad = Number(padArg ?? 20);
const xs = marks.map((p) => p[0]);
const ys = marks.map((p) => p[1]);
const rect = [
  Math.min(...xs) - pad,
  Math.min(...ys) - pad,
  Math.max(...xs) - Math.min(...xs) + 2 * pad,
  Math.max(...ys) - Math.min(...ys) + 2 * pad,
].map(Math.round);
console.log(`${marks.length} marks of ${part}; rect ${rect}`);
const extra = callJson ? JSON.parse(callJson) : {};
const g = await run(state, { op: "facets", part, rect, ...extra });
console.log(JSON.stringify(g, null, 1));
if (!g.ok || process.env.NO_ACCEPT) process.exit(0);
const a = await run(state, { op: "facets", part, accept: true });
console.log(JSON.stringify(a, null, 1).slice(0, 3000));
if (!a.ok) process.exit(1);
const body = JSON.parse(fs.readFileSync(String(a.file), "utf8")).facets[part];
const close = closeJson ? JSON.parse(closeJson) : "hull_of_open_border";
fs.writeFileSync(outFile, JSON.stringify({ ...body, close }, null, 1));
try {
  const b = buildFacets(part, { ...body, close });
  console.log(b.report.join("\n"));
} catch (e) {
  console.log("BUILD", (e as Error).message);
}
