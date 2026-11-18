// P7.10 proof (development time): the smooth reference surface S beside the dense source head,
// clay, five views, both sexes; key and raking light. Usage: node smoothref.ts <work> <out png>
import fs from "node:fs";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile } from "../P7.1/render.ts";
import { renderTex } from "./render.ts";
const [work, out, light = "key"] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(`${work}/head-smooth.json`, "utf8"));
const VIEWS: [string, number, number][] = [["front", 0, 0], ["3/4", 35, 6], ["profile", 90, 0], ["back", 180, 0], ["top", 0, 70]];
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const sex of ["female", "male"]) for (const kind of ["dense", "S"]) {
  const P = d[`${kind}_${sex}`] as number[];
  const T = (kind === "S" ? d.subT : d.T) as number[];
  let cy = 0, cz = 0, n = 0;
  for (let i = 0; i < P.length; i += 3) if (P[i + 1] > 0) { cy += P[i + 1]; cz += P[i + 2]; n++; }
  const c: V3 = [0, cy / n + 0.03, cz / n];
  const tile = 420;
  rows.push(VIEWS.map(([, a, e]) => renderTex(P, T, null, null, viewAt(a, e), tile, tile, c, tile / 0.3, { lighting: light as "key" })));
  labels.push(VIEWS.map(([v]) => `${sex} ${kind === "S" ? "S (smooth reference)" : "source"} ${v}`));
}
await sheet(out, rows, labels, `P7.10 smooth reference S beside the source head (${light} light)`);
console.log(out);
