// P2.23 diagnosis: why the finished parts of a union join in one call when they are built in this
// process and not when they are read from the disk cache. Builds (or reads) the union's parts, finishes
// each as the builder does, and compares three forms of the finished parts:
//   fresh  as finished here (compacted, as the builder keeps them)
//   bytes  each one written to the library's bytes and read back (the disk cache's form)
//   store  the builder's own finished parts read from the disk folder (latest record per part)
// Per part it prints what differs (stats: type, meshed faces, tolerances); then the builder's join
// (copies, measure, Part.joinMany) on each form; then, with BISECT=<form>, the smallest set of parts
// whose join fails (delta debugging over the contact-connected subsets).
//   node docs/plans/3d-replan/handover/P2.23/join-bisect.ts <recipe.json> <disk dir> <tracing state> [union id] [finish id]
// FORMS=fresh,bytes,store (default all); BISECT=bytes; LOW=1 also runs the bare library join variants.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import type { Cad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../../../src/core3d/hard/build.ts";
import {
  joinedEdges,
  runFinish,
} from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import type { PackedPart } from "../../../../../src/core3d/kernel/exact/part.ts";
import { readStore } from "../../../../../src/core3d/surface/store.ts";

const [recipe, disk, tracing, uid = "gun", fid = "fin"] = process.argv.slice(2);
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
const FORMS = (process.env.FORMS ?? "fresh,bytes,store").split(",");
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
const ids = u.inputs;
// the parts are built here (HEADS_DISK=1: read from the disk folder where it holds them)
const b = new HardBuilder(cad, {
  ...refs,
  ...(process.env.HEADS_DISK && disk && disk !== "-" ? { disk } : {}),
});
const secs = (t: number) => `${((performance.now() - t) / 1000).toFixed(1)} s`;
let t0 = performance.now();
const r = await b.build(doc, { only: ids });
const heads = ids.map((id) => r.results.get(id) as Part);
console.log(`parts read or built: ${secs(t0)}`);
const missing = ids.filter((_, i) => !(heads[i] instanceof Part));
if (missing.length) {
  console.log(`not parts: ${missing.join(", ")}`);
  for (const x of r.refusals)
    console.log(`  ${x.class} ${x.id}: ${x.cause.slice(0, 200)}`);
  console.log(
    `  results: ${[...r.results.keys()].filter((k) => missing.some((m) => k.startsWith(m.slice(0, 5)))).join(", ")}`,
  );
  process.exit(1);
}

// ---- finished parts, fresh (as the builder: joined edges left out, then compacted) ----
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
t0 = performance.now();
const fresh: Part[] = heads.map((h, i) => {
  const others = heads
    .map((_, j) => j)
    .filter((j) => j !== i && near(i, j, reach));
  const ex = joinedEdges(
    cad,
    h,
    others.map((j) => heads[j]!),
    reach,
  );
  const p = runFinish(cad, fid, h, f.params as never, { exclude: ex });
  const c = p.compact();
  p.dispose();
  return c;
});
console.log(`part finishes: ${secs(t0)}`);

// ---- the other forms ----
const forms = new Map<string, Part[]>();
forms.set("fresh", fresh);
if (FORMS.includes("bytes"))
  forms.set(
    "bytes",
    fresh.map((p) => Part.unpack(cad, p.pack())),
  );
if (FORMS.includes("store") && disk && disk !== "-") {
  // the builder's finished parts on disk: records of kind "finish" with no statement id, the
  // newest per part id
  const best = new Map<string, { t: number; file: string }>();
  for (const name of fs.readdirSync(disk)) {
    if (!name.endsWith(".meta.bin")) continue;
    const m = readStore<{ kind: string; id: string; part: boolean }>(
      path.join(disk, name),
    );
    if (!m || m.kind !== "finish" || m.id !== "" || !m.part) continue;
    const pf = path.join(disk, name.replace(".meta.bin", ".part.bin"));
    const pk = readStore<PackedPart>(pf);
    if (!pk) continue;
    const t = fs.statSync(pf).mtimeMs;
    const o = best.get(pk.id);
    if (!o || o.t < t) best.set(pk.id, { t, file: pf });
  }
  const list = ids.map((id, i) => {
    const e = best.get(heads[i]!.id) ?? best.get(id);
    return e ? Part.unpack(cad, readStore<PackedPart>(e.file)!) : null;
  });
  const miss = ids.filter((_, i) => !list[i]);
  if (miss.length)
    console.log(`store: no finished part for ${miss.join(", ")}`);
  else forms.set("store", list as Part[]);
}

// ---- what differs per part ----
const st = (c: Cad, p: Part) => {
  const sc = c.scope();
  try {
    return sc.run(() => ({ ...c.stats(p.shape), volume: c.volume(p.shape) }));
  } finally {
    sc.free();
  }
};
const base = fresh.map((p) => st(cad, p));
const sum = (
  k: (s: ReturnType<typeof st>) => number,
  list: ReturnType<typeof st>[],
) => list.reduce((a, s) => a + k(s), 0);
console.log(
  `fresh: ${sum((s) => s.faces, base)} faces, ${sum((s) => s.meshed, base)} meshed, ${sum((s) => s.notSameParameter, base)} edges not same-parameter, types ${[...new Set(base.map((s) => s.type))].join("/")}, located ${base.filter((s) => s.located).length}`,
);
for (const [name, ps] of forms) {
  if (name === "fresh") continue;
  const s2 = ps.map((p) => st(cad, p));
  console.log(
    `${name}: ${sum((s) => s.faces, s2)} faces, ${sum((s) => s.meshed, s2)} meshed, ${sum((s) => s.notSameParameter, s2)} edges not same-parameter, types ${[...new Set(s2.map((s) => s.type))].join("/")}, located ${s2.filter((s) => s.located).length}`,
  );
  let same = 0;
  for (let i = 0; i < ps.length; i++) {
    const a = base[i]!;
    const c = s2[i]!;
    const diffs: string[] = [];
    if (a.faces !== c.faces || a.edges !== c.edges || a.vertices !== c.vertices)
      diffs.push(
        `topology ${a.faces}/${a.edges}/${a.vertices} -> ${c.faces}/${c.edges}/${c.vertices}`,
      );
    if (a.type !== c.type) diffs.push(`type ${a.type} -> ${c.type}`);
    if (a.located !== c.located)
      diffs.push(`located ${a.located} -> ${c.located}`);
    if (a.meshed !== c.meshed)
      diffs.push(`meshed faces ${a.meshed} -> ${c.meshed}`);
    if (a.notSameParameter !== c.notSameParameter)
      diffs.push(
        `not same-parameter ${a.notSameParameter} -> ${c.notSameParameter}`,
      );
    for (const k of [
      "vertexMax",
      "edgeMax",
      "faceMax",
      "vertexMean",
      "edgeMean",
    ] as const)
      if (Math.abs(a.tolerance[k] - c.tolerance[k]) > 1e-12)
        diffs.push(
          `${k} ${a.tolerance[k].toExponential(3)} -> ${c.tolerance[k].toExponential(3)} m`,
        );
    if (Math.abs(a.volume - c.volume) > 1e-15)
      diffs.push(
        `volume ${a.volume.toExponential(9)} -> ${c.volume.toExponential(9)} m3`,
      );
    if (diffs.length) console.log(`  ${ids[i]}: ${diffs.join("; ")}`);
    else same++;
  }
  console.log(`  ${same} of ${ps.length} parts the same as fresh`);
}
// edges a fresh finished part shares with another (the same library edge): lost on any read
let shared = 0;
for (let i = 0; i < fresh.length; i++)
  for (let j = i + 1; j < fresh.length; j++) {
    if (!near(i, j, 1e-4)) continue;
    const n = cad.sharedEdges(fresh[i]!.shape, fresh[j]!.shape);
    if (n) {
      shared += n;
      console.log(`  fresh ${ids[i]} and ${ids[j]} share ${n} edge(s)`);
    }
  }
console.log(`fresh finished parts sharing edges: ${shared} edge(s) in all`);

// ---- contact components (from the unfinished parts) ----
const touch: boolean[][] = ids.map(() => ids.map(() => false));
for (let i = 0; i < heads.length; i++)
  for (let j = i + 1; j < heads.length; j++) {
    if (!near(i, j, 1e-3)) continue;
    const sc = cad.scope();
    const d = sc.run(() => cad.distance(fresh[i]!.shape, fresh[j]!.shape));
    sc.free();
    if (d <= 1e-6) touch[i]![j] = touch[j]![i] = true;
  }
const comps = (set: number[]): number => {
  const left = new Set(set);
  let n = 0;
  while (left.size) {
    n++;
    const st0 = [left.values().next().value as number];
    left.delete(st0[0]!);
    while (st0.length) {
      const i = st0.pop()!;
      for (const j of [...left])
        if (touch[i]![j]) {
          left.delete(j);
          st0.push(j);
        }
    }
  }
  return n;
};

// ---- the builder's join on a subset of one form ----
function join(
  ps: Part[],
  set: number[],
): { ok: boolean; why: string; v?: number; faces?: number } {
  const cs = set.map((i) => ps[i]!.copy());
  for (const c of cs) c.measure();
  try {
    cs[0]!.joinMany(cs.slice(1));
    const m = cs[0]!.measure();
    return {
      ok: m.closed && m.solids === 1,
      why: "",
      v: m.volume,
      faces: m.faces,
    };
  } catch (e) {
    for (const c of cs) c.dispose();
    return {
      ok: false,
      why: (e as Error).message
        .replace(/join of ("[^"]*", )*"[^"]*"/g, "join of ...")
        .slice(0, 160),
    };
  } finally {
    // the joined copy holds the tools' objects
    try {
      cs[0]!.dispose();
    } catch {
      // gone
    }
  }
}
const all = ids.map((_, i) => i);
for (const [name, ps] of forms) {
  const t = performance.now();
  const j = join(ps, all);
  console.log(
    `builder's join, ${name}: ${j.ok ? `one solid, ${j.v!.toExponential(6)} m3, ${j.faces} faces` : `refused: ${j.why}`} (${secs(t)})`,
  );
}

// ---- bare library joins: plain, fuzzy, after a clean, valid right after and after face reads ----
if (process.env.LOW)
  for (const [name, ps] of forms)
    for (const v of [
      { fuzzy: 0, clean: false },
      { fuzzy: 1e-7, clean: false },
      { fuzzy: 1e-7, clean: true },
    ]) {
      const cs = ps.map((p) => p.copy());
      const sc = cad.scope();
      const t = performance.now();
      sc.run(() => {
        if (v.clean) for (const c of cs) cad.clean(c.shape);
        const meshed = cs.reduce((a, c) => a + cad.stats(c.shape).meshed, 0);
        const res = cad.fuseMany(
          cs.map((c) => c.shape),
          v.fuzzy ? { fuzzy: v.fuzzy } : undefined,
        );
        const n = cad.solidCount(res.shape);
        cad.clean(res.shape);
        const v0 = cad.isValid(res.shape);
        for (const fc of cad.faces(res.shape)) cad.faceInfo(fc);
        cad.clean(res.shape);
        const v1 = cad.isValid(res.shape);
        const tol = cad.tolerance(res.shape);
        console.log(
          `library join, ${name}, fuzzy ${v.fuzzy}${v.clean ? ", inputs cleaned" : ""} (${meshed} input faces meshed): ${n} solid(s), ${cad.volume(res.shape).toExponential(6)} m3, valid ${v0}, after face reads ${v1}, tolerance edge ${tol.edge.toExponential(2)} vertex ${tol.vertex.toExponential(2)} m (${secs(t)})`,
        );
      });
      sc.free();
      for (const c of cs) c.dispose();
    }

// ---- delta debugging: the smallest set of parts whose join fails ----
const which = process.env.BISECT;
if (which && forms.has(which)) {
  const ps = forms.get(which)!;
  // a set fails when the join is refused or not one solid, though its parts touch as one group
  // PLAIN=1: the bare one-call join with no fuzzy value (what leaves the slivers)
  const plainOk = (set: number[]) => {
    const sc = cad.scope();
    try {
      return sc.run(() => {
        const res = cad.fuseMany(set.map((i) => ps[i]!.shape));
        const ok = cad.solidCount(res.shape) === 1 && cad.volume(res.shape) > 0;
        cad.clean(res.shape);
        return ok && cad.isValid(res.shape);
      });
    } catch {
      return false;
    } finally {
      sc.free();
    }
  };
  const fails = (set: number[]) =>
    comps(set) === 1 && !(process.env.PLAIN ? plainOk(set) : join(ps, set).ok);
  let cur = all;
  if (!fails(cur)) console.log(`bisect ${which}: the whole set joins`);
  else {
    let n = 2;
    const t = performance.now();
    while (cur.length >= 2) {
      const size = Math.ceil(cur.length / n);
      const chunks: number[][] = [];
      for (let k = 0; k < cur.length; k += size)
        chunks.push(cur.slice(k, k + size));
      let reduced = false;
      // a connected chunk that fails alone, else a connected complement that fails
      for (const c of chunks)
        if (c.length >= 2 && fails(c)) {
          cur = c;
          n = 2;
          reduced = true;
          break;
        }
      if (!reduced)
        for (const c of chunks) {
          const rest = cur.filter((x) => !c.includes(x));
          if (rest.length >= 2 && fails(rest)) {
            cur = rest;
            n = Math.max(n - 1, 2);
            reduced = true;
            break;
          }
        }
      if (!reduced) {
        if (n >= cur.length) break;
        n = Math.min(cur.length, 2 * n);
      }
      console.log(`  bisect: ${cur.length} parts (${secs(t)})`);
    }
    console.log(
      `bisect ${which}: smallest failing set ${cur.length}: ${cur.map((i) => ids[i]).join(", ")}`,
    );
    console.log(`  its join: ${join(ps, cur).why}`);
    for (const i of cur) {
      const s = st(cad, ps[i]!);
      console.log(
        `  ${ids[i]}: ${s.faces} faces, ${s.meshed} meshed, tolerance edge max ${s.tolerance.edgeMax.toExponential(2)} m, vertex max ${s.tolerance.vertexMax.toExponential(2)} m; fresh form joins in this set: ${join(fresh, cur).ok}`,
      );
    }
  }
}
