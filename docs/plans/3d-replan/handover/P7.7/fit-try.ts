// P7.7 fit trial (development time): pieces layered on one base, the fit check in every test
// pose, then fixFit and the check again; a sheet of the poses with crossings in red.
// node fit-try.ts <out.png> <sex> <piece> [<piece> ...]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import type { WearPiece } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { FIT_POSES, fitCheck, fixFit, poseBody, posePiece, solveFitPose } from "../../../../../src/core3d/human/wear/fit.ts";
import { restPose } from "../../../../../src/core3d/rig/pose.ts";
import { renderItems, sheet, toned, viewAt } from "./render.ts";
import type { V3 } from "./render.ts";

const [out, sex = "female", ...names] = process.argv.slice(2);
const t0 = performance.now();
const body = wearBody(sex as "female" | "male");
console.log(`body ${body.ms} ms`);
const pieces: WearPiece[] = [];
const COLS: V3[] = [[0.62, 0.6, 0.52], [0.3, 0.33, 0.28], [0.36, 0.42, 0.3], [0.25, 0.26, 0.3]];
for (const n of names) {
  let p = buildSoft(body, PIECES[n], pieces);
  const t1 = performance.now();
  const before = fitCheck(body, p, pieces);
  console.log(`${before.reply}\n(check ${Math.round(performance.now() - t1)} ms)`);
  const fx = fixFit(body, p, { under: pieces });
  console.log(fx.reply);
  p = fx.piece;
  const after = fitCheck(body, p, pieces);
  console.log(`after: ${after.reply}`);
  pieces.push(p);
}
const skin = toned([0.84, 0.68, 0.58], 0.06);
const poses = [{ name: "rest", pose: restPose(body.skeleton) }, ...FIT_POSES.map((p) => ({ name: p.name, pose: solveFitPose(body, p.pose) }))];
const rows = [];
for (const az of [30, 210]) {
  const tiles = poses.map(({ pose }) => {
    const items = [
      { P: poseBody(body, pose), T: body.triangles, colour: skin },
      ...pieces.map((p, i) => {
        const c = toned(COLS[i % COLS.length], 0.1);
        return { P: posePiece(body, p, pose), T: p.triangles, colour: (f: number) => (p.role[f] === 2 ? ([0.15, 0.15, 0.15] as V3) : c(f)) };
      }),
    ];
    return renderItems(items, viewAt(az, 8), 300, 560, [0, 0.85, 0], 290);
  });
  rows.push(tiles);
}
await sheet(out, rows, [poses.map((p) => p.name), poses.map((p) => `${p.name} back`)], `${names.join(" + ")} on ${sex}`);
console.log(`done ${Math.round(performance.now() - t0)} ms`);
