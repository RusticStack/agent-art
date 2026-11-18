// H9 proof views (development time): one hand framed from a direction, its visible share from the
// eye, and a sheet of rows of five views (four hand views and the frame). Shared by steps 3 to 5.
import { fpForward, fpSkin } from "../../../../../src/core3d/rig/fparms.ts";
import type {
  FpPose,
  FpRig,
  Side,
} from "../../../../../src/core3d/rig/fparms.ts";
import { handData } from "../../../../../src/core3d/rig/grasp.ts";
import {
  DEG,
  add,
  cross,
  dot,
  norm,
  qAxis,
  qFromTo,
  qMul,
  qRot,
  sub,
} from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { background, draw, writeSheet } from "../H7/render.ts";
import type { Img, Paint } from "../H7/render.ts";
import { frame, shrink } from "../H8/render8.ts";

/** A view: "eye" (from the camera), or a direction the camera looks along (view space), or one in weapon space. */
export type ViewDir = "eye" | { view: V3 } | { weapon: V3 };

function viewQ(rig: FpRig, pose: FpPose, S: Side, from: ViewDir, zoom = 2.6) {
  const P = fpSkin(rig, pose);
  const hv = handData(rig, S).verts;
  let c: V3 = [0, 0, 0];
  for (const v of hv) c = add(c, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
  c = [c[0] / hv.length, c[1] / hv.length, c[2] / hv.length];
  let r = 0;
  for (const v of hv)
    r = Math.max(
      r,
      Math.hypot(P[3 * v] - c[0], P[3 * v + 1] - c[1], P[3 * v + 2] - c[2]),
    );
  const Wq = fpForward(rig, pose).world[rig.roots.weapon].q;
  const dir: V3 =
    from === "eye"
      ? norm(c)
      : "view" in from
        ? norm(from.view)
        : norm(qRot(Wq, from.weapon));
  const d = r * zoom;
  const eye = sub(c, [dir[0] * d, dir[1] * d, dir[2] * d]);
  const q0 = qFromTo(dir, [0, 0, 1]);
  const upW = qRot(q0, Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
  const u2 = norm([upW[0], upW[1], 0]);
  const roll = Math.atan2(
    dot(cross([0, 1, 0], u2), [0, 0, 1]),
    dot([0, 1, 0], u2),
  );
  const q = qMul(qAxis([0, 0, 1], -roll), q0);
  const Q = new Float64Array(P.length);
  for (let v = 0; v < P.length / 3; v++)
    Q.set(qRot(q, sub([P[3 * v], P[3 * v + 1], P[3 * v + 2]], eye)), 3 * v);
  return { Q, fov: (2 * Math.atan((r * 1.25) / d)) / DEG };
}

/** One hand from a direction, 400 px; `armsOnly` leaves the weapon out. */
export function handView(
  rig: FpRig,
  pose: FpPose,
  S: Side,
  paint: Paint,
  from: ViewDir,
  opts: { size?: number; armsOnly?: boolean } = {},
): Img {
  const size = opts.size ?? 400;
  const { Q, fov } = viewQ(rig, pose, S, from);
  const T = opts.armsOnly
    ? rig.mesh.triangles.subarray(0, rig.armsT * 3)
    : rig.mesh.triangles;
  return draw(background(size, size), Q, T, fov, paint, 0.005);
}

/** Visible share of a hand from the eye: its pixels with the weapon drawn over its pixels without. */
export function visible(rig: FpRig, pose: FpPose, S: Side, size = 400): number {
  const { Q, fov } = viewQ(rig, pose, S, "eye");
  const hv = new Set(handData(rig, S).verts);
  const T = rig.mesh.triangles;
  const mask: Paint = {
    colour: (t) =>
      t < rig.armsT &&
      hv.has(T[3 * t]) &&
      hv.has(T[3 * t + 1]) &&
      hv.has(T[3 * t + 2])
        ? [1, 0, 0]
        : [0, 0, 1],
  };
  const count = (im: Img) => {
    let n = 0;
    for (let i = 0; i < im.w * im.h; i++)
      if (
        im.img[3 * i] > 0 &&
        im.img[3 * i + 1] === 0 &&
        im.img[3 * i + 2] === 0
      )
        n++;
    return n;
  };
  const all = count(draw(background(size, size), Q, T, fov, mask, 0.005));
  const arms = count(
    draw(
      background(size, size),
      Q,
      T.subarray(0, rig.armsT * 3),
      fov,
      mask,
      0.005,
    ),
  );
  return arms ? all / arms : 0;
}

export interface SheetRow {
  label: string;
  rig: FpRig;
  pose: FpPose;
  paint: Paint;
  side: Side;
  /** Four hand views (label, direction); the fifth tile is the frame unless `noFrame`. */
  views: [string, ViewDir, { armsOnly?: boolean; pose?: FpPose }?][];
  noFrame?: boolean;
}

/** Rows of four hand views and the frame (2360 px wide), written to `file`. */
export async function sheet(
  file: string,
  title: string,
  rows: SheetRow[],
): Promise<void> {
  const tiles: { im: Img; left: number; top: number; label?: string }[] = [];
  for (const [r, row] of rows.entries()) {
    const top = 28 + r * 440;
    row.views.forEach(([label, dir, o], i) =>
      tiles.push({
        im: handView(
          row.rig,
          o?.pose ?? row.pose,
          row.side,
          row.paint,
          dir,
          o ?? {},
        ),
        left: i * 410,
        top,
        label: i === 0 ? `${row.label}: ${label}` : label,
      }),
    );
    if (!row.noFrame)
      tiles.push({
        im: await shrink(frame(row.rig, row.pose, row.paint), 711, 400),
        left: 1640,
        top,
        label: "the frame (1280 x 720)",
      });
  }
  await writeSheet(file, tiles, 2360, 28 + rows.length * 440, title);
}
