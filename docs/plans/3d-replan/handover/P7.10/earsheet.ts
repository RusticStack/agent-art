import fs from "node:fs";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { V3, Tile } from "../P7.1/render.ts";
import { renderTex } from "./render.ts";
const [work, rem, out] = process.argv.slice(2);
const d = JSON.parse(fs.readFileSync(`${work}/head-smooth.json`, "utf8"));
const P = d.dense_female as number[], T = d.T as number[], L = d.label as string[];
const r = JSON.parse(fs.readFileSync(`${rem}/remesh-female.json`, "utf8"));
const c: V3 = [0.075, 1.545, 0.04];
const tile = 500;
const thr = Number(process.env.PINNA ?? 4.5);
const n = P.length / 3; const sum = new Float64Array(n), cnt = new Float64Array(n);
for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) { const a = T[t+k], b = T[t+(k+1)%3]; const l = Math.hypot(P[a*3]-P[b*3], P[a*3+1]-P[b*3+1], P[a*3+2]-P[b*3+2]) * 1000; sum[a] += l; cnt[a]++; sum[b] += l; cnt[b]++; }
import("node:fs");
const { vertexRings } = await import("../../../../../src/core3d/soft/remesh/smooth.ts");
const Rg = vertexRings(T, n);
const Q = Float64Array.from(P);
for (let it = 0; it < 800; it++) for (let v = 0; v < n; v++) if (/ear/.test(L[v])) for (let k = 0; k < 3; k++) { let s = 0; for (const u of Rg[v]) s += Q[u*3+k]; Q[v*3+k] = s / Rg[v].length; }
const disp = (v: number) => Math.hypot(P[v*3]-Q[v*3], P[v*3+1]-Q[v*3+1], P[v*3+2]-Q[v*3+2]) * 1000;
const skin = new Uint8Array(n);
const st: number[] = [];
for (let v = 0; v < n; v++) if (/ear/.test(L[v]) && Rg[v].some((u) => !/ear/.test(L[u]))) (skin[v] = 1, st.push(v));
while (st.length) { const v = st.pop()!; for (const u of Rg[v]) if (!skin[u] && /ear/.test(L[u]) && ((disp(u) < Number(process.env.DISP ?? 4) && sum[u] / cnt[u] > thr) || sum[u] / cnt[u] > Number(process.env.COARSE ?? 6))) (skin[u] = 1, st.push(u)); }
const pin = (v: number) => /ear/.test(L[v]) && !skin[v];
const col = (f: number): V3 | null => [0, 1, 2].every((k) => pin(T[f * 3 + k])) ? [0.85, 0.5, 0.4] : [0, 1, 2].every((k) => /ear/.test(L[T[f * 3 + k]])) ? [0.6, 0.75, 0.9] : null;
const rl = r.label as string[];
const col2 = (f: number): V3 | null => [0, 1, 2].every((k) => /ear/.test(rl[r.triangles[f * 3 + k]])) ? [0.85, 0.6, 0.5] : null;
const views: [string, number, number][] = [["side", 90, 0], ["back 3/4", 140, 0], ["front 3/4", 40, 0], ["top", 90, 60]];
const rows: Tile[][] = [
  views.map(([, a, e]) => renderTex(P, T, null, null, viewAt(a, e), tile, tile, c, tile / 0.12, { faceColour: col, wire: true, lighting: "soft" })),
  views.map(([, a, e]) => renderTex(r.positions, r.triangles, null, null, viewAt(a, e), tile, tile, c, tile / 0.12, { faceColour: col2, wire: true, lighting: "soft" })),
];
await sheet(out, rows, [views.map(([v]) => `source ear ${v}`), views.map(([v]) => `remeshed head ${v}`)], "P7.10 ear: source ear label (orange: the pinna kept, blue: skin remeshed with the head) and the remeshed head");
