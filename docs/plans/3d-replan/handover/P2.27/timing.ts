// P2.27: the generated assembly's build, timed stage by stage (parts, shaped parts, features,
// union, finish, mesh), cold and after late changes.
//   node docs/plans/3d-replan/handover/P2.27/timing.ts [changes] [finish]
// changes: comma list of ridges, loop, pad, housing, grip, block (default ridges,block)
// finish: "now" (default) or "later" (the draft). UNION='{"union":"all"}' sets the union's params.
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../../../src/core3d/hard/build.ts";
import type { BuildReport } from "../../../../../src/core3d/hard/build.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import {
  assembly,
  assemblyDoc,
} from "../../../../../test/3d/hard/assembly-bodies.ts";
import type { AssemblyOptions } from "../../../../../test/3d/hard/assembly-bodies.ts";

const changes = (process.argv[2] ?? "ridges,block").split(",").filter(Boolean);
const finish = (process.argv[3] ?? "now") as "now" | "later";
const union = process.env.UNION ? JSON.parse(process.env.UNION) : {};
const CHANGE: Record<string, AssemblyOptions> = {
  ridges: { ridges: 12 },
  loop: { loopRound: 0.0035 },
  pad: { padBorder: 0.007 },
  housing: { housingBorder: 0.007 },
  grip: { gripPanel: 0.009 },
  block: { blockTop: 0.038 },
};
const cad = await loadCad();
const b = new HardBuilder(cad);
const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function stages(r: BuildReport, steps: { id: string; kind: string }[]) {
  const kind = new Map(steps.map((x) => [x.id, x.kind]));
  const sum = { parts: 0, shaped: 0, features: 0, union: 0, finish: 0 };
  for (const x of r.ran) {
    const k = kind.get(x.id) ?? "";
    if (x.id.startsWith("fin")) sum.finish += x.ms;
    else if (k === "union") sum.union += x.ms;
    else if (x.id.startsWith("sh")) sum.shaped += x.ms;
    else if (["profile", "body", "bar", "stack"].includes(k)) sum.parts += x.ms;
    else sum.features += x.ms;
  }
  return sum;
}

async function one(label: string, o: AssemblyOptions) {
  const steps = assembly({ ...o, union, ...(finish === "later" ? {} : {}) });
  const t = performance.now();
  const r = await b.build(assemblyDoc(steps), { finish });
  const build = performance.now() - t;
  const last = r.results.get(r.last!) as Part;
  const tm = performance.now();
  const mesh = partMesh(cad, last, 0.0002);
  const meshMs = performance.now() - tm;
  const st = stages(r, steps);
  const m = last.measure();
  console.log(
    `| ${label} | ${s(build + meshMs)} | ${s(st.parts)} | ${s(st.shaped)} | ${s(st.features)} | ${s(st.union)} | ${s(st.finish)} | ${s(meshMs)} | ${r.ran.length} ran, ${r.reused.length} reused | ${m.solids} solid(s), ${m.faces} faces, ${mesh.positions.length / 3} vertices, ${m.closed ? "valid" : "NOT valid"} |`,
  );
  const slow = [...r.ran].sort((x, y) => y.ms - x.ms).slice(0, 6);
  console.log(
    `  slowest: ${slow.map((x) => `${x.id} ${s(x.ms)}`).join(", ")}`,
  );
  const bad = r.refusals.filter((x) => x.class !== "caution");
  if (bad.length)
    console.log(
      buildReply(r)
        .filter((l) => /refused|skipped|buried|unseen/.test(l))
        .slice(0, 8)
        .map((l) => `  ${l.slice(0, 400)}`)
        .join("\n"),
    );
  for (const n of r.notes) console.log(`  note: ${n.slice(0, 400)}`);
}

console.log(
  `| build | wall | parts | shaped parts | features | union | finish | mesh | statements | result |`,
);
console.log(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
await one(`cold (finish ${finish})`, {});
for (const c of changes) await one(`late: ${c}`, CHANGE[c]!);
process.exit(0);
