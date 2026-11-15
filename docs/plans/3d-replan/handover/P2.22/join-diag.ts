// P2.22 diagnosis: which of a union's parts stop touching the others once each is finished alone.
// Reads the build's recipe (recipe.json written by build.ts), builds (disk cache: a folder, or - for none) the
// union's parts, finishes each part as the builder does (the edges where it meets the others left out),
// and prints the contact groups of the parts before and after their finish, with the gap and the
// edges whose finish took the contact away.
//   node docs/plans/3d-replan/handover/P2.22/join-diag.ts <recipe.json> <disk dir or -> <tracing state> [union id] [finish id]
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import {
  joinedEdges,
  runFinish,
} from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const [recipe, disk, tracing, uid = "gun", fid = "fin"] = process.argv.slice(2);
// the tracing state the traced outlines come from (private), and the side picture's origin
const refs = tracing
  ? {
      refs: JSON.parse(fs.readFileSync(tracing, "utf8")),
      origin_px: [778, 260] as [number, number],
    }
  : {};
const steps = JSON.parse(fs.readFileSync(recipe!, "utf8")) as {
  id: string;
  kind: string;
  stage: string;
  inputs: string[];
  params: unknown;
}[];
const cad = await loadCad();
const doc = addOps(
  createDoc({ name: "diag", solids: [{ name: "w", kind: "exact" }] }).doc,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage as never,
    params: s.params as JsonObject,
    inputs: s.inputs,
    names: [],
  })),
).doc;
const u = steps.find((s) => s.id === uid)!;
const f = steps.find((s) => s.id === fid)!;
const b = new HardBuilder(cad, {
  ...refs,
  ...(disk && disk !== "-" ? { disk } : {}),
});
const t0 = performance.now();
const r = await b.build(doc, { only: u.inputs });
console.log(
  `parts read or built: ${((performance.now() - t0) / 1000).toFixed(1)} s`,
);
const heads = u.inputs.map((id) => r.results.get(id) as Part);
const missing = u.inputs.filter((_, i) => !(heads[i] instanceof Part));
if (missing.length) {
  console.log(`not parts: ${missing.join(", ")}`);
  for (const l of buildReply(r).slice(0, 12)) console.log(l.slice(0, 400));
  console.log([...r.results.keys()].slice(0, 40).join(", "));
  process.exit(1);
}
const rules =
  (f.params as { rules?: { chamfer?: number; fillet?: number }[] }).rules ?? [];
const reach =
  2 * Math.max(0.0005, ...rules.map((x) => x.chamfer ?? x.fillet ?? 0));
const boxes = heads.map((p) => p.measure().bounds);
const near = (i: number, j: number, tol: number) =>
  [0, 1, 2].every(
    (k) =>
      boxes[i]!.min[k]! <= boxes[j]!.max[k]! + tol &&
      boxes[j]!.min[k]! <= boxes[i]!.max[k]! + tol,
  );
function groups(ps: Part[]): { groups: number[][]; gaps: Map<string, number> } {
  const up = ps.map((_, i) => i);
  const find = (i: number): number =>
    up[i] === i ? i : (up[i] = find(up[i]!));
  const gaps = new Map<string, number>();
  for (let i = 0; i < ps.length; i++)
    for (let j = i + 1; j < ps.length; j++) {
      if (!near(i, j, 1e-3)) continue;
      const sc = cad.scope();
      const d = sc.run(() => cad.distance(ps[i]!.shape, ps[j]!.shape));
      sc.free();
      gaps.set(`${i},${j}`, d);
      if (d <= 1e-6) up[find(i)] = find(j);
    }
  const by = new Map<number, number[]>();
  ps.forEach((_, i) => by.set(find(i), [...(by.get(find(i)) ?? []), i]));
  return { groups: [...by.values()].sort((a, x) => x.length - a.length), gaps };
}
const before = groups(heads);
console.log(
  `before the finish: ${before.groups.length} group(s): ${before.groups.map((g) => g.length).join(", ")}`,
);
const finished: Part[] = [];
const t1 = performance.now();
for (let i = 0; i < heads.length; i++) {
  const others = heads
    .map((_, j) => j)
    .filter((j) => j !== i && near(i, j, reach));
  const ex = joinedEdges(
    cad,
    heads[i]!,
    others.map((j) => heads[j]!),
    reach,
  );
  finished.push(
    runFinish(cad, fid, heads[i]!, f.params as never, { exclude: ex }),
  );
}
console.log(`part finishes: ${((performance.now() - t1) / 1000).toFixed(1)} s`);
const after = groups(finished);
console.log(
  `after the finish: ${after.groups.length} group(s): ${after.groups.map((g) => g.length).join(", ")}`,
);
for (const g of after.groups.slice(1)) {
  const names = g.map((i) => u.inputs[i]);
  console.log(`apart after the finish: ${names.join(", ")}`);
  for (const i of g)
    for (let j = 0; j < heads.length; j++) {
      if (g.includes(j)) continue;
      const k = i < j ? `${i},${j}` : `${j},${i}`;
      const d0 = before.gaps.get(k);
      const d1 = after.gaps.get(k);
      if (d0 !== undefined && d0 <= 1e-6)
        console.log(
          `  "${u.inputs[i]}" touched "${u.inputs[j]}" before (gap ${d0.toExponential(2)} m), after ${d1?.toExponential(2)} m`,
        );
    }
}

/** Which input ends in which solid of the one-call join: groups of input indices, largest first. */
function pieces(ps: Part[], opts?: { fuzzy?: number }): number[][] {
  const sc = cad.scope();
  try {
    return sc.run(() => {
      const res = cad.fuseMany(
        ps.map((p) => p.shape),
        opts,
      );
      const sol = cad.solids(res.shape);
      const vol = sol.map((s) => cad.volume(s));
      const by = new Map<number, number[]>();
      ps.forEach((p, i) => {
        const f = cad.faces(p.shape)[0]!;
        const pt = cad.faceInfo(f).point;
        let best = 0;
        let bd = Infinity;
        sol.forEach((s, k) => {
          const d = cad.distanceToPoint(s, pt);
          if (d < bd) {
            bd = d;
            best = k;
          }
        });
        by.set(best, [...(by.get(best) ?? []), i]);
      });
      console.log(
        `  ${sol.length} solid(s) (the whole: ${cad.volume(res.shape).toExponential(4)} m3): ${sol
          .map((s, k) => {
            const b = cad.bounds(s);
            return `${vol[k]!.toExponential(3)} m3, ${cad.faces(s).length} faces, from (${b.min.map((x) => x.toFixed(4)).join(", ")}) to (${b.max.map((x) => x.toFixed(4)).join(", ")})`;
          })
          .join("; ")}`,
      );
      return [...by.entries()]
        .sort((a, b) => vol[b[0]]! - vol[a[0]]!)
        .map((e) => e[1]);
    });
  } finally {
    sc.free();
  }
}
// the inputs: any not a closed positive solid, and those whose box holds the pieces' places
const bad = heads
  .map((p, i) => ({ i, m: p.measure() }))
  .filter((x) => !(x.m.volume > 0) || !x.m.closed || x.m.solids !== 1);
console.log(
  `inputs not one closed positive solid: ${bad.map((x) => `${u.inputs[x.i]} (volume ${x.m.volume.toExponential(3)}, ${x.m.solids} solids, ${x.m.closed ? "closed" : "open"})`).join("; ") || "none"}`,
);
const at = (q: number[]) =>
  heads
    .map((_, i) => i)
    .filter((i) =>
      [0, 1, 2].every(
        (k) =>
          boxes[i]!.min[k]! - 1e-4 <= q[k]! &&
          q[k]! <= boxes[i]!.max[k]! + 1e-4,
      ),
    )
    .map((i) => u.inputs[i]);
console.log(
  `inputs round (0.0035, -0.0134, 0.1948): ${at([0.0035, -0.0134, 0.1948]).join(", ")}`,
);
console.log(
  `inputs round (-0.0035, -0.0134, 0.1948): ${at([-0.0035, -0.0134, 0.1948]).join(", ")}`,
);
for (const fz of (process.env.FUZZY ?? "")
  .split(",")
  .filter(Boolean)
  .map(Number)) {
  const tf = performance.now();
  console.log(`one-call join of the parts as built, fuzzy ${fz} m:`);
  const pf = pieces(heads, { fuzzy: fz });
  console.log(
    `  ${pf.length} piece(s) (${((performance.now() - tf) / 1000).toFixed(1)} s)`,
  );
  const tg = performance.now();
  console.log(`one-call join of the finished parts, fuzzy ${fz} m:`);
  const pg = pieces(finished, { fuzzy: fz });
  console.log(
    `  ${pg.length} piece(s) (${((performance.now() - tg) / 1000).toFixed(1)} s)`,
  );
}
if (process.env.JOINMANY) {
  for (const [title, ps] of [
    ["as built", heads],
    ["finished", finished],
  ] as const) {
    const cs = ps.map((p) => p.copy());
    const tj = performance.now();
    try {
      cs[0]!.joinMany(cs.slice(1));
      const m = cs[0]!.measure();
      console.log(
        `Part.joinMany, ${title}: one part, volume ${m.volume.toExponential(6)} m3, ${m.faces} faces, ${m.closed ? "closed" : "open"} (${((performance.now() - tj) / 1000).toFixed(1)} s)`,
      );
    } catch (e) {
      console.log(
        `Part.joinMany, ${title}: refused: ${`${String((e as { code?: string }).code)}: ${(e as Error).message.replace(/("[^"]*", )+"[^"]*"/g, "...").slice(0, 300)}`} (${((performance.now() - tj) / 1000).toFixed(1)} s)`,
      );
    }
  }
}
for (const fz of (process.env.VALID ?? "")
  .split(",")
  .filter(Boolean)
  .map(Number)) {
  const sc = cad.scope();
  sc.run(() => {
    const tv = performance.now();
    if (process.env.CLEANIN) for (const p of finished) cad.clean(p.shape);
    const res = cad.fuseMany(
      finished.map((p) => p.shape),
      fz ? { fuzzy: fz } : undefined,
    );
    const n = cad.solidCount(res.shape);
    const v0 = cad.isValid(res.shape);
    cad.clean(res.shape);
    const v1 = cad.isValid(res.shape);
    const bad = cad.invalidParts(res.shape);
    const owner = (pt: number[]) =>
      finished
        .map((p, i) => ({ i, d: cad.distanceToPoint(p.shape, pt as never) }))
        .filter((x) => x.d < 2e-5)
        .map(
          (x) =>
            `${u.inputs[x.i]}${x.d > 1e-7 ? ` (${(x.d * 1000).toFixed(3)} mm)` : ""}`,
        )
        .join("+");
    for (const f of bad.faces.slice(0, 12)) {
      const fi = cad.faceInfo(f);
      console.log(
        `  invalid face at (${fi.point.map((x: number) => x.toFixed(5)).join(", ")}), area ${(fi.area * 1e6).toFixed(3)} mm2: on ${owner(fi.point)}`,
      );
    }
    for (const e of bad.edges.slice(0, 12)) {
      const b = cad.bounds(e);
      const mid = [0, 1, 2].map((k) => (b.min[k]! + b.max[k]!) / 2);
      console.log(
        `  invalid edge near (${mid.map((x) => x.toFixed(5)).join(", ")}): on ${owner(mid)}`,
      );
    }
    console.log(
      `  ${bad.faces.length} invalid face(s), ${bad.edges.length} invalid edge(s)`,
    );
    if (process.env.STEPS) {
      const ok = () => {
        cad.clean(res.shape);
        return cad.isValid(res.shape);
      };
      console.log(`  steps: after the join ${ok()}`);
      for (const p of finished)
        for (const s of p.sources()) cad.faceInfo(s.face);
      console.log(`  steps: after the inputs' face info ${ok()}`);
      for (const f of cad.faces(res.shape)) cad.faceInfo(f);
      console.log(`  steps: after the result's face info ${ok()}`);
      for (const f of cad.faces(res.shape))
        for (const e of cad.edges(f)) cad.edgeInfo(e);
      console.log(`  steps: after the result's edge info ${ok()}`);
    }
    if (process.env.MESHV) {
      cad.mesh(res.shape, 0.0001, 0.3);
      const v2 = cad.isValid(res.shape);
      cad.clean(res.shape);
      console.log(
        `  after a mesh of the result: valid ${v2}, after clean ${cad.isValid(res.shape)}`,
      );
    }
    console.log(
      `finished, fuzzy ${fz}: ${n} solid(s), volume ${cad.volume(res.shape).toExponential(6)} m3, valid ${v0}, after clean ${v1} (${((performance.now() - tv) / 1000).toFixed(1)} s)`,
    );
  });
  sc.free();
}
const t2 = performance.now();
console.log("one-call join of the parts as built:");
const p0 = pieces(heads);
console.log(
  `  ${p0.length} piece(s); apart: ${
    p0
      .slice(1)
      .map((g) => g.map((i) => u.inputs[i]).join("+"))
      .join("; ") || "none"
  } (${((performance.now() - t2) / 1000).toFixed(1)} s)`,
);
const t3 = performance.now();
console.log("one-call join of the finished parts:");
const p1 = pieces(finished);
console.log(
  `  ${p1.length} piece(s); apart: ${
    p1
      .slice(1)
      .map((g) => g.map((i) => u.inputs[i]).join("+"))
      .join("; ") || "none"
  } (${((performance.now() - t3) / 1000).toFixed(1)} s)`,
);
