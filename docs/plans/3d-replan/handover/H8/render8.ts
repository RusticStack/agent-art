// H8 proof painting helpers (development time): a frame of a posed arms rig, the target drawn flat
// and as outlines over a render, close frames of each hand (from the eye, zoomed, and from below the
// hand), and sheets.
import sharp from "sharp";
import { background, centreMark, draw } from "../H7/render.ts";
import type { Img, Paint } from "../H7/render.ts";
import type { FpRig, FpPose } from "../../../../../src/core3d/rig/fparms.ts";
import { fpSkin } from "../../../../../src/core3d/rig/fparms.ts";
import { fpTargetSvg } from "../../../../../src/core3d/rig/fptarget.ts";
import type { FpTarget } from "../../../../../src/core3d/rig/fptarget.ts";
import { handShape } from "../../../../../src/core3d/rig/thumb.ts";
import { INFLUENCES } from "../../../../../src/core3d/rig/weights.ts";
import { DEG, add, cross, dot, norm, qAxis, qFromTo, qMul, qRot, sub } from "../../../../../src/core3d/rig/math.ts";
import type { Side } from "../../../../../src/core3d/rig/fparms.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

export function frame(rig: FpRig, pose: FpPose, paint: Paint, w = 1280, h = 720): Img {
  const P = fpSkin(rig, pose);
  const im = draw(background(w, h), P, rig.mesh.triangles, rig.camera.weaponFov, paint, rig.camera.near);
  centreMark(im);
  return im;
}

export async function svgImg(svg: string, w: number, h: number, under?: Img): Promise<Img> {
  const base = under
    ? sharp(Buffer.from(under.img), { raw: { width: under.w, height: under.h, channels: 3 } })
    : sharp({ create: { width: w, height: h, channels: 3, background: { r: 255, g: 255, b: 255 } } });
  const buf = await base.composite([{ input: Buffer.from(svg), left: 0, top: 0 }]).removeAlpha().raw().toBuffer();
  return { w, h, img: new Uint8Array(buf) };
}

export const targetImg = (t: FpTarget, w = 1280, h = 720) => svgImg(fpTargetSvg(t, { w, h }), w, h);
export const overlayImg = (t: FpTarget, im: Img) => svgImg(fpTargetSvg(t, { outline: true, w: im.w, h: im.h }), im.w, im.h, im);

export async function shrink(im: Img, w: number, h: number): Promise<Img> {
  const buf = await sharp(Buffer.from(im.img), { raw: { width: im.w, height: im.h, channels: 3 } }).resize(w, h).raw().toBuffer();
  return { w, h, img: new Uint8Array(buf) };
}

/** The vertices of one hand (hand and finger bones own most of the vertex). */
export function handVertices(rig: FpRig, S: Side): number[] {
  const hs = handShape(rig.sides[S], S);
  const own = new Set([hs.hand, ...hs.thumb, ...hs.fingers.flat()]);
  const out: number[] = [];
  for (let v = 0; v < rig.armsV; v++) {
    let b = -1,
      s = 0;
    for (let q = 0; q < INFLUENCES; q++)
      if (rig.w.shares[v * INFLUENCES + q] > s) {
        s = rig.w.shares[v * INFLUENCES + q];
        b = rig.w.joints[v * INFLUENCES + q];
      }
    if (own.has(b)) out.push(v);
  }
  return out;
}

/**
 * A close frame of one hand: the posed rig seen from `from` (a view direction toward the hand's
 * centre: "eye" is the player's, "below", "outside"), framed so the hand fills about 70 %.
 */
export function handClose(rig: FpRig, pose: FpPose, paint: Paint, S: Side, from: "eye" | "below" | "outside", size = 400): Img {
  const P = fpSkin(rig, pose);
  const hv = handVertices(rig, S);
  let c: V3 = [0, 0, 0];
  for (const v of hv) c = add(c, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
  c = [c[0] / hv.length, c[1] / hv.length, c[2] / hv.length];
  let r = 0;
  for (const v of hv) r = Math.max(r, Math.hypot(P[3 * v] - c[0], P[3 * v + 1] - c[1], P[3 * v + 2] - c[2]));
  const dir: V3 =
    from === "eye" ? norm(c) : from === "below" ? norm([0, 1, 0.35]) : norm([S === "L" ? -1 : 1, 0.3, 0.3]);
  // camera at c - dir * d looking along dir; move into a frame where the camera is at the origin looking +Z
  const d = r * 2.6;
  const eye = sub(c, [dir[0] * d, dir[1] * d, dir[2] * d]);
  const q0 = qFromTo(dir, [0, 0, 1]);
  // keep view up roughly up
  const upW = qRot(q0, Math.abs(dir[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0]);
  const roll = Math.atan2(dot(cross([0, 1, 0], norm([upW[0], upW[1], 0])), [0, 0, 1]), dot([0, 1, 0], norm([upW[0], upW[1], 0])));
  const q = qMul(qAxis([0, 0, 1], -roll), q0);
  const Q = new Float64Array(P.length);
  for (let v = 0; v < P.length / 3; v++) Q.set(qRot(q, sub([P[3 * v], P[3 * v + 1], P[3 * v + 2]], eye)), 3 * v);
  const fov = (2 * Math.atan((r * 1.25) / d)) / DEG;
  return draw(background(size, size), Q, rig.mesh.triangles, fov, paint, 0.005);
}

export async function sheet(file: string, tiles: { im: Img; left: number; top: number; label?: string }[], W: number, H: number, title: string) {
  const { writeSheet } = await import("../H7/render.ts");
  await writeSheet(file, tiles, W, H, title);
}
