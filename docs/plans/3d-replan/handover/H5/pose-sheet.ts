// H5 proof: each whole-body pose from the side and three-quarter front, crossings marked red, the
// ground drawn as a line of grey. node pose-sheet.ts <sex> <out.png> [names]
import type { Sex } from "../../../../../src/core3d/human/base.ts";
import { solveBody } from "../../../../../src/core3d/rig/stance.ts";
import type { BodyReport } from "../../../../../src/core3d/rig/stance.ts";
import { after, crossMarks, tile } from "../H3/common.ts";
import { sheet, viewAt } from "../P7.1/render.ts";
import type { Tile } from "../P7.1/render.ts";
import { BODY_POSES } from "./poses.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

const [sex, out, names] = process.argv.slice(2) as [Sex, string, string?];
const a = after(sex);
const h = {
  mesh: { positions: a.f.positions, triangles: a.f.triangles },
  sk: a.skeleton,
  w: a.weights,
  correctives: a.correctives,
};

/** The body's triangles plus a ground plate (two triangles) under it. */
export function withGround(
  b: BodyReport,
  T: Uint32Array,
  size = 0.9,
  seat?: { y: number; x: number; z: number },
) {
  const P = b.positions;
  const n = P.length / 3;
  let cx = 0,
    cz = 0;
  for (let v = 0; v < n; v++) ((cx += P[3 * v]), (cz += P[3 * v + 2]));
  cx /= n;
  cz /= n;
  const g = b.ground - 0.001;
  const plates: number[][] = [[cx, g, cz, size]];
  // a seat: a block's top and its front face
  if (seat) plates.push([seat.x, seat.y - 0.002, seat.z, 0.2]);
  const Q = new Float64Array(P.length + 12 * plates.length + (seat ? 12 : 0));
  Q.set(P);
  const U = new Uint32Array(T.length + 6 * plates.length + (seat ? 6 : 0));
  U.set(T);
  let k = n,
    o = P.length,
    t = T.length;
  for (const [x, y, z, s] of plates) {
    Q.set([x - s, y, z - s, x + s, y, z - s, x + s, y, z + s, x - s, y, z + s], o);
    U.set([k, k + 2, k + 1, k, k + 3, k + 2], t);
    ((k += 4), (o += 12), (t += 6));
  }
  if (seat) {
    const { x, y, z } = seat;
    Q.set([x - 0.2, g, z + 0.2, x + 0.2, g, z + 0.2, x + 0.2, y, z + 0.2, x - 0.2, y, z + 0.2], o);
    U.set([k, k + 1, k + 2, k, k + 2, k + 3], t);
  }
  return { P: Q, T: U, plate: T.length / 3 };
}

const rows: Tile[][] = [];
const labels: string[][] = [];
for (const s of BODY_POSES) {
  if (names && !names.split(",").includes(s.name)) continue;
  const b = solveBody(h, s);
  const seatRest = s.rest?.find((r) => r.height !== undefined && r.height > b.ground + 0.05);
  const hp = b.positions;
  const hi = a.skeleton.byName.get("hips")!;
  const hx = a.skeleton.bones[hi].head[0] + b.pose.root[0];
  const hz = a.skeleton.bones[hi].head[2] + b.pose.root[2];
  void hp;
  const g = withGround(
    b,
    a.f.triangles,
    0.9,
    seatRest ? { y: seatRest.height!, x: hx, z: hz - 0.05 } : undefined,
  );
  const cm = crossMarks(b.positions, a.f.triangles);
  const centre: V3 = [b.com[0], b.ground + 0.85, b.com[2]];
  const colour = (t: number): V3 => (t >= g.plate ? [0.55, 0.57, 0.6] : [0.84, 0.68, 0.58]);
  const row: Tile[] = [];
  const lab: string[] = [];
  for (const [az, el, name] of [
    [90, 5, "side"],
    [35, 15, "three-quarter"],
  ] as const) {
    const v = viewAt(az, el);
    row.push(tile(g.P, g.T, v.dir, v.up, centre, 210, 420, new Set(cm.marks), colour));
    lab.push(`${s.name} ${name}`);
  }
  rows.push(row);
  const first = b.reply.split("\n");
  labels.push([
    `${lab[0]}: ${first[0].replace(/^body "[^"]+": /, "")}`,
    `${lab[1]}: ${first.slice(1).join("; ").slice(0, 150)}`,
  ]);
  console.log(b.reply);
}
await sheet(out, rows, labels, `H5 whole-body poses, ${sex} (crossings red)`);
console.log(`wrote ${out}`);
