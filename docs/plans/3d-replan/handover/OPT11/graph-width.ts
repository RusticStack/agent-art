// OPT11 (measure, not product code): the statement graph width of a weapon build.
// Use: node docs/plans/3d-replan/handover/OPT11/graph-width.ts <recipe.json> [<store/build dir>]
// Edges: a statement's inputs, plus the earlier statements whose faces its params name (the
// same reads as the build key). Weights: each statement's `ms` from the newest store record of
// its id when a store is given, else 1. Prints the statements, levels, the widest level, the
// total and critical-path cost, total / critical (the upper bound of a parallel speed-up), and the
// makespan of a list schedule on 1, 2, 4, 8 and 16 workers.
import fs from "node:fs";
import path from "node:path";
import { readStore } from "../../../../../src/core3d/surface/store.ts";

type Op = { id: string; kind: string; inputs: string[]; params?: unknown };
const [recipeFile, storeDir] = process.argv.slice(2);
const ops = JSON.parse(fs.readFileSync(recipeFile!, "utf8")) as Op[];
const owner = (r: string) => (r.includes(":") ? r.slice(0, r.indexOf(":")) : r);
const ids = new Set(ops.map((o) => o.id));
const ms = new Map<string, { ms: number; t: number }>();
if (storeDir)
  for (const f of fs.readdirSync(storeDir)) {
    if (!f.endsWith(".meta.bin")) continue;
    const p = path.join(storeDir, f);
    const t = fs.statSync(p).mtimeMs;
    const m = readStore<{ id: string; ms: number }>(p);
    if (!m || !ids.has(m.id)) continue;
    const old = ms.get(m.id);
    if (!old || old.t < t) ms.set(m.id, { ms: m.ms, t });
  }
const deps = new Map<string, Set<string>>();
const seen: string[] = [];
for (const o of ops) {
  const d = new Set<string>();
  for (const r of o.inputs) if (ids.has(owner(r))) d.add(owner(r));
  const s = JSON.stringify(o.params ?? {});
  for (const e of seen)
    if (s.includes(`"${e}:`) || new RegExp(`"${e}\\.\\d+[.:]`).test(s)) d.add(e);
  deps.set(o.id, d);
  seen.push(o.id);
}
const w = (id: string) => (storeDir ? (ms.get(id)?.ms ?? 0) : 1);
const level = new Map<string, number>();
const finish = new Map<string, number>();
for (const o of ops) {
  let l = 0,
    f = 0;
  for (const d of deps.get(o.id)!) {
    l = Math.max(l, level.get(d)! + 1);
    f = Math.max(f, finish.get(d)!);
  }
  level.set(o.id, l);
  finish.set(o.id, f + w(o.id));
}
const byLevel = new Map<number, number>();
for (const l of level.values()) byLevel.set(l, (byLevel.get(l) ?? 0) + 1);
const total = ops.reduce((s, o) => s + w(o.id), 0);
const crit = Math.max(...finish.values());
// list schedule in statement order: a statement starts when its deps are done and a worker is free
const sched = (n: number) => {
  const free = new Array(n).fill(0);
  const done = new Map<string, number>();
  for (const o of ops) {
    let ready = 0;
    for (const d of deps.get(o.id)!) ready = Math.max(ready, done.get(d)!);
    free.sort((a, b) => a - b);
    const start = Math.max(ready, free[0]);
    free[0] = start + w(o.id);
    done.set(o.id, free[0]);
  }
  return Math.max(...free);
};
const top = [...ops].sort((a, b) => w(b.id) - w(a.id)).slice(0, 8);
console.log(
  JSON.stringify(
    {
      statements: ops.length,
      weighted: storeDir ? `${ms.size} of ${ops.length} have a stored ms` : "unit",
      levels: byLevel.size,
      widestLevel: Math.max(...byLevel.values()),
      perLevel: [...byLevel.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]),
      total: Math.round(total),
      critical: Math.round(crit),
      width: +(total / crit).toFixed(2),
      makespan: Object.fromEntries([1, 2, 4, 8, 16].map((n) => [n, Math.round(sched(n))])),
      heaviest: top.map((o) => `${o.id} ${o.kind} ${Math.round(w(o.id))}`),
    },
    null,
    1,
  ),
);
