// P7.12 probe (development time): one soft piece on a base, fixed over every test pose, crossings
// per pose before and after, and the body's own self-crossings per pose.
// node probe.ts <sex> <piece> [under...]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { KIT } from "../../../../../src/core3d/human/wear/kit.ts";
import {
  allPoses,
  compressBody,
  fitCheck,
  fixFit,
  poseBody,
  posePiece,
  solveFitPose,
} from "../../../../../src/core3d/human/wear/fit.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";
import type { WearPiece } from "../../../../../src/core3d/human/wear/soft.ts";

const [sex = "female", name = "trousers", ...unders] = process.argv.slice(2);
const lib = { ...PIECES, ...KIT } as Record<string, any>;
let body = wearBody(sex as "female" | "male");
const poses = allPoses(body);
if (process.env.SELF)
  for (const p of poses) {
    const P = poseBody(body, solveFitPose(body, p.pose));
    console.log(`body self ${p.name}: ${crossings(P, body.triangles).count}`);
  }
const under: WearPiece[] = [];
for (const u of unders) {
  let x = buildSoft(body, lib[u], [...under]);
  x = fixFit(body, x, { under: [...under], poses }).piece;
  under.push(x);
}
let t = performance.now();
const p = buildSoft(body, lib[name], under);
console.log(
  `build ${Math.round(performance.now() - t)} ms, ${p.role.length} faces`,
);
const sum = (r: ReturnType<typeof fitCheck>) =>
  r.poses
    .map(
      (x) =>
        `${x.pose} ${x.crossBody}/${Object.values(x.crossLower).reduce((s, n) => s + n, 0)}`,
    )
    .join(", ");
console.log("before:", sum(fitCheck(body, p, under, poses)));
t = performance.now();
const f = fixFit(body, p, { under, poses });
console.log(`fix ${Math.round(performance.now() - t)} ms`);
if (process.env.V) console.log(f.reply);
let after = fitCheck(body, f.piece, under, poses);
console.log("after: ", sum(after));
if (process.env.COMPRESS) {
  t = performance.now();
  const c = compressBody(body, [...under, f.piece], { poses });
  console.log(`compress ${Math.round(performance.now() - t)} ms`);
  console.log(c.reply);
  after = fitCheck(c.body, f.piece, under, poses);
  console.log("compressed: ", sum(after));
  if (process.env.REFIX) {
    const f2 = fixFit(c.body, f.piece, { under, poses });
    after = fitCheck(c.body, f2.piece, under, poses);
  }
  body = c.body;
  console.log("compressed: ", sum(after));
}
if (process.env.V) console.log(after.reply);
if (process.env.RENDER) {
  const { renderItems, sheet, viewAt, toned } =
    await import("../P7.7/render.ts");
  const rows = [];
  for (const pf of after.poses.filter(
    (x) =>
      x.crossBody + Object.values(x.crossLower).reduce((s, n) => s + n, 0) > 0,
  )) {
    const fp = poses.find((x) => x.name === pf.pose)!;
    const pose = solveFitPose(body, fp.pose);
    const items = [
      {
        P: poseBody(body, pose),
        T: body.triangles,
        colour: toned([0.85, 0.65, 0.5]),
        marked: pf.bodyMarked,
      },
      ...under.map((u) => ({
        P: posePiece(body, u, pose),
        T: u.triangles,
        colour: toned([0.4, 0.5, 0.6]),
      })),
      {
        P: posePiece(body, f.piece, pose),
        T: f.piece.triangles,
        colour: toned([0.5, 0.55, 0.4]),
        marked: pf.marked,
      },
    ];
    const c = pf.worstAt;
    rows.push(
      [0, 90, 180, 270, 45].map((az) =>
        renderItems(items, viewAt(az, 10), 320, 320, c, 1400),
      ),
    );
    rows.push(
      [0, 90, 180, 270, 45].map((az) =>
        renderItems(items.slice(0, -1), viewAt(az, 10), 320, 320, c, 1400),
      ),
    );
  }
  if (rows.length)
    await sheet(
      process.env.RENDER,
      rows,
      rows.map((_, i) => [
        `${i % 2 ? "without piece" : "piece"}`,
        "",
        "",
        "",
        "",
      ]),
      `${name} worst spots`,
    );
}
// where the crossings are: body leaf of the crossed body faces, and how many of those are skin
// that is itself inside the body in the pose (the body's own self-crossing)
if (process.env.WHERE)
  for (const pf of after.poses) {
    if (!pf.crossBody) continue;
    const fp = poses.find((x) => x.name === pf.pose)!;
    const BP = poseBody(body, solveFitPose(body, fp.pose));
    const self = crossings(BP, body.triangles).triangles;
    const by = new Map<string, number>();
    let buried = 0;
    for (const t of pf.bodyMarked) {
      const n = body.leafNames[body.leafOfVertex[body.triangles[3 * t]]] ?? "?";
      by.set(n, (by.get(n) ?? 0) + 1);
      if (self.has(t)) buried++;
    }
    console.log(
      `${pf.pose}: ${pf.bodyMarked.size} body faces (${buried} self-crossing): ${[...by].map(([k, v]) => `${k} ${v}`).join(", ")}`,
    );
  }
