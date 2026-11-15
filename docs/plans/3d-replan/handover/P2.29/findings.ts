// P2.29 use run (not product code): fill a `closeups` findings file from a JSON of what was seen on
// each opened sheet ({ "<sheet id>": { shape, edges, missing, extra, surface, kinds? } }), then
// run closeupsCheck on it.
//   node docs/plans/3d-replan/handover/P2.29/findings.ts <findings.json> <seen.json>
import fs from "node:fs";
import { closeupsCheck } from "../../../../../src/core3d/compare/closeups.ts";

const [file, seenFile] = process.argv.slice(2);
if (!seenFile)
  throw new Error("usage: findings.ts <findings.json> <seen.json>");
const f = JSON.parse(fs.readFileSync(file!, "utf8"));
const seen = JSON.parse(fs.readFileSync(seenFile!, "utf8")) as Record<
  string,
  Record<string, unknown>
>;
for (const s of f.sheets as { sheet: string; [k: string]: unknown }[]) {
  // keys: the sheet's id ("tile r0c0") or an extra box's name ("foregrip")
  const got =
    seen[s.sheet] ??
    Object.entries(seen).find(
      ([k]) => s.sheet.startsWith(`${k} `) || s.sheet.startsWith(`extra ${k} `),
    )?.[1];
  if (got) Object.assign(s, got);
}
fs.writeFileSync(file!, JSON.stringify(f, null, 1));
const r = closeupsCheck(file!);
console.log(r.lines.join("\n"));
