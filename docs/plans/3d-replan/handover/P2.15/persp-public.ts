// Public proof of tracing in a perspective picture (no private content): the generated
// weapon-like solid rendered from a tilted camera, its camera solved with the trace op
// `perspective`, the magazine's outline traced and carried, and the side sheet beside and over the
// picture drawn through that camera and, for comparison, at one scale.
//   node docs/plans/3d-replan/handover/P2.15/persp-public.ts <out dir> [camera]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { encodePng } from "../../../../../src/core3d/backends/picture.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { shadedRender } from "../../../../../src/core3d/ref/depth.ts";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import {
  BODIES,
  CAMERAS,
  H0,
  W0,
  boxesMesh,
  nearCorners,
  reader,
} from "../../../../../test/3d/ref/perspective-scene.ts";

const out = path.resolve(process.argv[2] ?? "evidence/P2.15/persp");
const camName = process.argv[3] ?? "high_front";
fs.mkdirSync(out, { recursive: true });
const B = CAMERAS[camName]!;
const mesh = boxesMesh();
const pic = path.join(out, `${camName}.png`);
await encodePng(shadedRender(mesh, B, W0, H0), pic);
const meshFile = path.join(out, "boxes.json");
fs.writeFileSync(meshFile, JSON.stringify(meshToJSON(mesh)));
const state = path.join(out, `${camName}-state.json`);
fs.rmSync(state, { force: true });
fs.rmSync(state.replace(/\.json$/, ".asset.json"), { force: true });
const rd = reader(B);
const by = (n: string) => BODIES.find((b) => b.name === n)!;
const rc = by("receiver");
const log = (r: unknown) => console.log(JSON.stringify(r).slice(0, 900));
log(await run(state, { op: "open", picture: pic, view: "perspective" }));
const edge = (n: string, y: 0 | 1) => {
  const b = by(n);
  return [rd([b.hw, b.y[y], b.z[0]]), rd([b.hw, b.y[y], b.z[1]])];
};
const up = (n: string, z: 0 | 1) => {
  const b = by(n);
  return [rd([b.hw, b.y[0], b.z[z]]), rd([b.hw, b.y[1], b.z[z]])];
};
const call = {
  op: "perspective",
  stands_for: "left",
  origin: rd([rc.hw, 0, 0]),
  origin_on: { offset: rc.hw },
  length: {
    from: rd([rc.hw, 0, 0]),
    to: rd([rc.hw, 0, 0.45]),
    metres: 0.45,
    on: { offset: rc.hw },
  },
  along: [
    {
      axis: "z",
      lines: [
        "receiver",
        "stock",
        "barrel",
        "handle",
        "rail",
        "shroud",
      ].flatMap((n) => [edge(n, 0), edge(n, 1)]),
    },
    {
      axis: "y",
      lines: [
        "receiver",
        "magazine",
        "butt",
        "muzzle",
        "grip",
        "stock",
      ].flatMap((n) => [up(n, 0), up(n, 1)]),
    },
  ],
  twins: ["receiver", "stock", "butt"].flatMap((n) => {
    const b = by(n);
    const y = B.P[1] > 0 ? b.y[1] : b.y[0];
    return b.z.map((z) => ({ near: rd([b.hw, y, z]), far: rd([-b.hw, y, z]) }));
  }),
};
log(await run(state, call));
for (const n of ["magazine", "receiver", "butt"]) {
  const b = by(n);
  log(
    await run(state, {
      op: "shape",
      name: n,
      points: nearCorners(b).map(rd),
      closed: true,
      snap: false,
    }),
  );
  log(await run(state, { op: "accept" }));
}
log(
  await run(state, {
    op: "perspective",
    on: {
      magazine: { offset: by("magazine").hw },
      receiver: { offset: rc.hw },
      butt: { offset: by("butt").hw },
    },
  }),
);
// sheets: through the camera, and at one scale (the flat assumption) for comparison
const look = path.resolve("src/core3d/look/cli.ts");
const doc = state.replace(/\.json$/, ".asset.json");
const L = call.length;
const mpp = 0.45 / Math.hypot(L.to[0]! - L.from[0]!, L.to[1]! - L.from[1]!);
for (const [name, args] of [
  ["sheet-camera", ["--views", "left", "--ref-state", doc]],
  [
    "sheet-flat",
    [
      "--views",
      "left",
      "--ref",
      pic,
      "--ref-view",
      "left",
      "--ref-mpp",
      String(mpp),
      "--ref-origin",
      call.origin.join(","),
    ],
  ],
] as [string, string[]][]) {
  const o = execFileSync(
    process.execPath,
    [look, meshFile, path.join(out, `${camName}-${name}.png`), ...args],
    {
      encoding: "utf8",
      timeout: 300000,
    },
  );
  console.log(name, o.split("\n")[0]!.slice(0, 400));
}
