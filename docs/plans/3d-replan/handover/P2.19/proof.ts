// P2.19 proof on a generated model of 51 statements: a hull with eight pockets, eight blocks
// standing on it with two pockets and two plates each, one union, one finish. The same runs as
// the machine gun's table: check, cold without and with finish, warm after a late and an early
// change, a second process from disk.
// Run: node docs/plans/3d-replan/handover/P2.19/proof.ts <out> [finish]
// env: MODE=check|build|both, WARM=late|early|both, LEAN=1, PERPART=0, DISK=1 (under AGENT_ART_HOME),
// CHAINUNION=1 (the union joined part after part), MESH=1 (writes <out>/model.json)

import fs from "node:fs";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import type { BuildReport } from "../../../../../src/core3d/hard/build.ts";
import {
  finishDetails,
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const [out = "evidence/P2.19/proof", flag] = process.argv.slice(2);
type S = {
  id: string;
  kind: string;
  stage: string;
  inputs: string[];
  params: unknown;
};
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const steps: S[] = [];
const head = new Map<string, string>();
const body = (id: string, o: unknown, width: number) => {
  steps.push({
    id,
    kind: "profile",
    stage: "form",
    inputs: [],
    params: { outline: o, plane: "left", width, across: { chamfer: 0.002 } },
  });
  head.set(id, id);
};
const feat = (id: string, kind: string, on: string, params: object) => {
  steps.push({ id, kind, stage: "features", inputs: [head.get(on)!], params });
  head.set(on, id);
};
body("hull", rect(0, 0, 0.4, 0.08), 0.06);
for (let k = 0; k < 8; k++)
  feat(`hp${k}`, "pocket", "hull", {
    face: "hull:side_left",
    outline: { rect: [0.02, 0.012] },
    depth: 0.003,
    at: at(0.03, 0.035, -(0.03 + k * 0.045)),
  });
for (let k = 0; k < 8; k++) {
  const b = `blk${k}`;
  const u0 = 0.02 + k * 0.045;
  body(b, rect(u0, 0.07, u0 + 0.035, 0.1), 0.04);
  const zc = -(u0 + 0.0175);
  for (const [j, dz] of [-0.009, 0.009].entries()) {
    feat(`${b}_pk${j}`, "pocket", b, {
      face: `${b}:side_left`,
      outline: { rect: [0.007, 0.005] },
      depth: 0.002,
      at: at(0.02, 0.092, zc + dz),
    });
    feat(`${b}_pl${j}`, "boss", b, {
      face: `${b}:side_left`,
      outline: { rect: [0.007, 0.003] },
      height: 0.001,
      at: at(0.02, 0.084, zc + dz),
    });
  }
}
const bodies = ["hull", ...Array.from({ length: 8 }, (_, k) => `blk${k}`)];
steps.push({
  id: "all",
  kind: "union",
  stage: "features",
  inputs: bodies.map((b) => head.get(b)!),
  // CHAINUNION=1: the union as P2.18 joined it (one part after another)
  params: process.env.CHAINUNION ? { chain: true } : {},
});
if (flag === "finish")
  steps.push({
    id: "fin",
    kind: "finish",
    stage: "finish",
    inputs: ["all"],
    params: { clamp: true, rules: [{ chamfer: 0.0008, edges: "outer" }] },
  });

const toDoc = (list: S[]) =>
  addOps(
    createDoc({ name: "proof", solids: [{ name: "w", kind: "exact" }] }).doc,
    list.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: s.stage as never,
      params: s.params as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const gb = (b: number) => `${(b / 2 ** 30).toFixed(2)} GB`;
const peak = () => gb(process.resourceUsage().maxRSS * 1024);
const b = new HardBuilder(cad, {
  lean: !!process.env.LEAN,
  perPart: process.env.PERPART !== "0",
  disk: !!process.env.DISK,
});
const stamp = (label: string, t: number, r: BuildReport) => {
  console.log(
    `== ${label}: ${Math.round(performance.now() - t)} ms; ${r.ran.length} ran, ${r.reused.length} reused; process peak ${peak()}, library ${gb(cad.memoryBytes())}, cached ${b.size}`,
  );
  const last = r.results.get(r.last!);
  if (last instanceof Part) {
    const m = last.measure();
    console.log(
      `model: volume ${m.volume.toExponential(6)} m3, ${m.faces} faces, closed ${m.closed}, solids ${m.solids}`,
    );
    const rep = finishReport(last);
    if (rep) {
      console.log(finishLine(rep));
      for (const l of finishDetails(rep)) console.log(`  ${l}`);
    }
  }
};
console.log(`statements: ${steps.length}`);
const MODE = process.env.MODE ?? "build";
const doc = toDoc(steps);
if (MODE === "check" || MODE === "both") {
  const t = performance.now();
  const c = await b.build(doc, { check: true });
  for (const l of buildReply(c)) console.log(l);
  stamp("check mode", t, c);
}
if (MODE === "build" || MODE === "both") {
  const t = performance.now();
  const r = await b.build(doc);
  for (const l of buildReply(r)) console.log(l);
  stamp(`cold build${flag === "finish" ? " with finish" : ""}`, t, r);
  const W = process.env.WARM;
  const which: ("late" | "early")[] =
    W === "both" ? ["late", "early"] : W ? [W as "late" | "early"] : [];
  for (const w0 of which) {
    // late: the last block's last plate higher; early: the hull's first pocket deeper
    const id = w0 === "late" ? "blk7_pl1" : "hp0";
    const changed = steps.map((s) =>
      s.id === id
        ? {
            ...s,
            params:
              w0 === "late"
                ? { ...(s.params as object), height: 0.0015 }
                : { ...(s.params as object), depth: 0.004 },
          }
        : s,
    );
    const t2 = performance.now();
    const w = await b.build(toDoc(changed));
    console.log(
      `warm (${w0}) "${id}" changed: ran ${w.ran.map((x) => x.id).join(", ")}`,
    );
    console.log(buildReply(w)[0]);
    stamp(`warm build, ${w0} change`, t2, w);
  }
  fs.writeFileSync(path.join(out, "reply.txt"), buildReply(r).join("\n"));
  const last = r.results.get(r.last!);
  if (process.env.MESH && last instanceof Part) {
    const file = path.join(out, "model.json");
    fs.writeFileSync(
      file,
      JSON.stringify(meshToJSON(partMesh(cad, last, 0.0002))),
    );
    console.log(`-> ${file}`);
  }
}
