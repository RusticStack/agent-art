// P3.2ae use run (not product code): closeupsCheck on a filled findings file.
//   node docs/plans/3d-replan/handover/P3.2ae/check.ts <findings.json>
import { closeupsCheck } from "../../../../../src/core3d/compare/closeups.ts";

const [file] = process.argv.slice(2);
if (!file) throw new Error("usage: check.ts <findings.json>");
const r = closeupsCheck(file) as { line?: string; lines?: string[] };
console.log(r.line ?? (r.lines ?? []).join("\n") ?? JSON.stringify(r));
