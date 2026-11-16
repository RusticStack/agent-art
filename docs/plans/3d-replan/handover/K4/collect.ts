// K4 collector (not product code): takes each slot's latest good round, copies its glb to
// final/kit/<name>.glb and its sheet to final/sheets/<family>/<name>.png, and writes the facts
// table the delivery list is built from.
//   node docs/plans/3d-replan/handover/K4/collect.ts <K4 dir> <round> [<round> ...] (latest last)
import fs from "node:fs";
import path from "node:path";
import { VILLAGE } from "./village.ts";
import { GLADE } from "./glade.ts";

const [root, ...rounds] = process.argv.slice(2);
if (!root || !rounds.length)
  throw new Error("usage: collect.ts <K4 dir> <round> ...");
const fin = path.join(root, "final");
const rows: string[] = [];
let total = 0;
for (const [family, names] of [
  ["village", Object.keys(VILLAGE)],
  ["glade", Object.keys(GLADE)],
] as const) {
  fs.mkdirSync(path.join(fin, "sheets", family), { recursive: true });
  for (const n of names) {
    let hit: { round: string; cols: string[] } | null = null;
    for (const r of rounds) {
      const f = path.join(root, r, "facts.tsv");
      if (!fs.existsSync(f)) continue;
      for (const line of fs.readFileSync(f, "utf8").split("\n")) {
        const c = line.split("\t");
        if (c[0] === n && c[1] !== "FAILED") hit = { round: r, cols: c };
      }
    }
    if (!hit) {
      rows.push(`${n}\t${family}\t-\tmissing`);
      continue;
    }
    const glb = path.join(root, hit.round, n, `${n}.glb`);
    fs.mkdirSync(path.join(fin, "kit"), { recursive: true });
    fs.copyFileSync(glb, path.join(fin, "kit", `${n}.glb`));
    fs.copyFileSync(
      path.join(root, hit.round, "sheets", `${n}.png`),
      path.join(fin, "sheets", family, `${n}.png`),
    );
    const bytes = fs.statSync(glb).size;
    total += bytes;
    rows.push(
      `${n}\t${family}\t${hit.round}\t${hit.cols[1]}\t${hit.cols[2]}\t${(bytes / 1e6).toFixed(2)}`,
    );
  }
}
fs.writeFileSync(
  path.join(fin, "facts.tsv"),
  rows.join("\n") + `\ntotal\t\t\t\t\t${(total / 1e6).toFixed(2)}\n`,
);
console.log(rows.join("\n"));
console.log(`total ${(total / 1e6).toFixed(2)} MB`);
