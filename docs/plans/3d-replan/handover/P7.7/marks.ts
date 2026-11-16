// P7.7 (development time): one piece's crossings with the body at rest, piece drawn see-through
// (only its crossing faces) over the body with the body's crossing faces in red.
// node marks.ts <out.png> <sex> <piece> [pose]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { buildSoft } from "../../../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../../../src/core3d/human/wear/pieces.ts";
import { FIT_POSES, fitCheck, poseBody, posePiece, solveFitPose } from "../../../../../src/core3d/human/wear/fit.ts";
import { restPose } from "../../../../../src/core3d/rig/pose.ts";
import { renderItems, sheet, toned, viewAt } from "./render.ts";

const [out, sex = "female", name = "tshirt", poseName = "rest"] = process.argv.slice(2);
const body = wearBody(sex as "female" | "male");
const p = buildSoft(body, PIECES[name]);
const rep = fitCheck(body, p);
const pf = rep.poses.find((x) => x.pose === poseName)!;
const fp = FIT_POSES.find((x) => x.name === poseName);
const pose = fp ? solveFitPose(body, fp.pose) : restPose(body.skeleton);
const bp = poseBody(body, pose);
const pp = posePiece(body, p, pose);
const hide = new Uint8Array(p.role.length).fill(1);
for (const t of pf.marked) hide[t] = 0;
const tiles = [0, 60, 120, 180, 240, 300].map((az) =>
  renderItems(
    [
      { P: bp, T: body.triangles, colour: toned([0.84, 0.68, 0.58], 0.06), marked: pf.bodyMarked },
      { P: pp, T: p.triangles, colour: () => [0.2, 0.3, 0.9], hidden: hide },
    ],
    viewAt(az, 10),
    300,
    420,
    [0, 1.15, 0],
    500,
  ),
);
await sheet(out, [tiles], [["0", "60", "120", "180", "240", "300"]], `${name} ${poseName}: ${pf.crossBody} crossings (body red, piece blue)`);
console.log(rep.reply);
