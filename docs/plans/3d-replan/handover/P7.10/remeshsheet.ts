// P7.10 proof (development time): the remeshed head, flat clay (soft fill), wire, raking light,
// five views, both sexes. Usage: node remeshsheet.ts <dir with remesh-<sex>.json or base-<sex>.json> <out png> [base]
import fs from "node:fs";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile } from "../P7.1/render.ts";
import { renderTex } from "./render.ts";
const [dir, out, kind = "remesh"] = process.argv.slice(2);
const VIEWS: [string, number, number][] = [["front", 0, 0], ["3/4", 35, 6], ["profile", 90, 0], ["back", 180, 0], ["top", 0, 70]];
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const sex of ["female", "male"]) {
  let P: number[], T: number[];
  if (kind === "base") {
    const f = JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`, "utf8")).frozen;
    const b = (s: string, A: any) => { const x = Buffer.from(s, "base64"); return Array.from(new A(x.buffer, x.byteOffset, x.byteLength / A.BYTES_PER_ELEMENT)); };
    P = typeof f.positions === "string" ? b(f.positions, Float64Array) as number[] : f.positions;
    T = typeof f.triangles === "string" ? b(f.triangles, Uint32Array) as number[] : f.triangles;
  } else {
    const d = JSON.parse(fs.readFileSync(`${dir}/remesh-${sex}.json`, "utf8"));
    P = d.positions; T = d.triangles;
  }
  let top = -Infinity; for (let i = 1; i < P.length; i += 3) top = Math.max(top, P[i]);
  const c: V3 = [0, top - 0.115, 0.01];
  const tile = 400;
  for (const [mode, wire] of [["soft", false], ["soft", true], ["raking", false]] as [string, boolean][]) {
    rows.push(VIEWS.map(([, a, e]) => renderTex(P, T, null, null, viewAt(a, e), tile, tile, c, tile / 0.3, { lighting: mode as "soft", wire })));
    labels.push(VIEWS.map(([v]) => `${sex} ${mode}${wire ? " wire" : ""} ${v}`));
  }
}
await sheet(out, rows, labels, `P7.10 remeshed head (${kind})`);
console.log(out);
