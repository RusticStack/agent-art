// H5 proof, items 1 and 2: the four hold stances on the H4 stand-ins, from the eye through the
// solver's first-person camera (perspective, stated fov and near plane), the right side and the
// three-quarter front, at the same scale as the H4 r10 sheet (the before). Red = crossings.
// node holds-sheet.ts <sex> <out.png>
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { solveHold } from "../../../../../src/core3d/rig/hold.ts";
import { crossings, forward, skinWithCorrectives } from "../../../../../src/core3d/rig/index.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { after, tile } from "../H3/common.ts";
import { sheet } from "../P7.1/render.ts";
import type { Tile } from "../P7.1/render.ts";
import { pistolStandIn, rifleStandIn } from "../H4/standins.ts";
import { perspective } from "./persp.ts";
import { owners } from "./explore-holds-owners.ts";

const [sex, out] = process.argv.slice(2) as [Sex, string];
const a = after(sex);
const mesh = { positions: a.f.positions, triangles: a.f.triangles };
const h = { mesh, sk: a.skeleton, w: a.weights, correctives: a.correctives };
const eye = landmarkAt(a.f, "right_eye") as V3;
const SKIN: V3 = [0.84, 0.68, 0.58];
const BLUE: V3 = [0.35, 0.45, 0.6];
const RED: V3 = [0.95, 0.15, 0.1];
const rows: Tile[][] = [];
const labels: string[][] = [];
for (const st of ["shouldered", "low_ready", "pistol_two", "pistol_one"] as const) {
  const object = st.startsWith("pistol") ? pistolStandIn() : rifleStandIn();
  const r = solveHold(h, { name: st, object, stance: st, eye, trigger: st === "low_ready" ? "along" : "on" });
  const rep = r.report;
  const P = skinWithCorrectives(mesh, a.skeleton, a.weights, r.pose, a.correctives).positions;
  const cr = crossings(P, a.f.triangles);
  const marks = new Set(cr.triangles);
  const n = P.length / 3;
  const Q = new Float64Array(P.length + rep.mesh.positions.length);
  Q.set(P);
  Q.set(rep.mesh.positions, P.length);
  const U = new Uint32Array(a.f.triangles.length + rep.mesh.triangles.length);
  U.set(a.f.triangles);
  for (let i = 0; i < rep.mesh.triangles.length; i++) U[a.f.triangles.length + i] = rep.mesh.triangles[i] + n;
  const body = a.f.triangles.length / 3;
  const colour = (t: number): V3 => (t >= body ? BLUE : marks.has(t) ? RED : SKIN);
  const cam = rep.camera;
  const fp = perspective(Q, U, cam, 360, 360, colour);
  const grip = forward(a.skeleton, r.pose).world[a.skeleton.byName.get("hand.R")!].t as V3;
  const side = tile(Q, U, [-1, 0, 0], [0, 1, 0], grip, 900, 360, undefined, colour);
  const tq = tile(Q, U, [-0.55, 0.15, 0.82], [0, 1, 0], grip, 900, 360, undefined, colour);
  rows.push([fp, side, tq]);
  const hands = rep.hands.map((x) => `${x.role} ${x.mm.toFixed(0)} mm`).join(" / ");
  labels.push([
    `${sex} ${st}: from the eye, fov ${cam.fov}, near ${cam.near} m: ${cr.count} x`,
    `side: palms ${hands}${rep.butt !== undefined ? `, butt ${rep.butt.toFixed(0)} mm` : ""}${rep.eye !== undefined ? `, eye ${rep.eye.toFixed(0)} mm` : ""}`,
    `3/4: ${rep.trigger !== undefined ? `trigger ${rep.trigger.toFixed(0)} mm, ` : ""}${rep.nearStop.length} near stop; ${owners(h, P).slice(0, 60)}`,
  ]);
  console.log(`${sex} ${st}: ${r.reply.split("\n").join(" | ")}`);
}
await sheet(out, rows, labels, `H5 ${sex}: holds from the eye (perspective), the right side, three-quarter front; red = crossings. Before: H4 holds-${sex}-r10.png`);
console.log(`wrote ${out}`);
