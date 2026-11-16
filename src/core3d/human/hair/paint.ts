// Hair painted on the skin: a buzz (the scalp tinted inside the hairline), a fade (the tint running
// out down the sides and back, a tone ramp), stubble on the jaw (the skin's own stubble layer is
// used for that; see skin.ts). One flat tone per body face, so the paint keeps the faceted look.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import type { SkinMaps } from "../skin.ts";
import type { ScalpFrame } from "./frame.ts";
import { hairRGB, type HairColour } from "./colour.ts";
import { clamp, hash01, smooth, pt } from "./vec.ts";

export interface ScalpPaint {
  /** Opacity of the tint inside the hairline, 0 to 1 (a buzz: 0.6 to 0.85). */
  cover: number;
  /**
   * A fade: the tint runs out between these scalp rows (v: 0 crown, 1 hairline) on the sides and
   * back (|u| over 35 degrees), e.g. [0.55, 1]; the front line stays hard.
   */
  fade?: [number, number];
  /** Tone change from face to face, share (default 0.08). */
  variation?: number;
}

/**
 * The skin maps with the scalp tinted by the hair colour (a copy; `skin` is not changed). `frame`
 * is the hair's scalp frame (hair.frame), `colour` its colour (hair.statement.colour).
 */
export function paintScalp(
  f: FixedMesh,
  skin: SkinMaps,
  frame: ScalpFrame,
  paint: ScalpPaint,
  colour: HairColour = {},
): SkinMaps & { painted: number } {
  if (!(paint.cover >= 0 && paint.cover <= 1))
    throw new Error(
      `scalp paint: cover ${paint.cover} is outside 0 to 1 (a buzz is about 0.75)`,
    );
  const uv = f.carried.uv;
  if (!uv)
    throw new Error(
      "scalp paint: the body has no UVs; load a base (it stores them)",
    );
  const S = skin.size;
  const base = Uint8ClampedArray.from(skin.baseColor);
  const orm = Uint8ClampedArray.from(skin.orm);
  const hc = hairRGB(colour.colour).map((x) => x * 255);
  const P = frame.positions;
  const T = f.triangles;
  const rough = Math.round((colour.roughness ?? 0.55) * 255);
  const vary = paint.variation ?? 0.08;
  let painted = 0;
  for (let t = 0; t < T.length / 3; t++) {
    const a = pt(P, T[t * 3]),
      b = pt(P, T[t * 3 + 1]),
      c = pt(P, T[t * 3 + 2]);
    const m: [number, number, number] = [
      (a[0] + b[0] + c[0]) / 3,
      (a[1] + b[1] + c[1]) / 3,
      (a[2] + b[2] + c[2]) / 3,
    ];
    if (m[1] < frame.marks.chin[1]) continue;
    const [u, v] = frame.uvOf(m);
    // a face is scalp only when all its corners are inside the hairline (no teeth down the brow)
    if (
      v > 1 ||
      Math.max(frame.uvOf(a)[1], frame.uvOf(b)[1], frame.uvOf(c)[1]) > 1.04
    )
      continue;
    // the ears are not scalp
    if (
      Math.abs(m[0]) > Math.abs(frame.marks.earTop[0]) - 0.004 &&
      m[1] < frame.marks.earTop[1] + 0.004 &&
      Math.abs(m[2] - frame.marks.earTop[2]) < 0.03
    )
      continue;
    let alpha = paint.cover;
    if (paint.fade && Math.abs(u) > 35) {
      const side = smooth(35, 70, Math.abs(u));
      alpha *= 1 - side * smooth(paint.fade[0], paint.fade[1], v);
    }
    if (alpha <= 0.01) continue;
    const j = 1 + vary * (hash01(colour.seed ?? 1, t, 7) * 2 - 1);
    const tint = hc.map((x) => clamp(x * j, 0, 255));
    painted++;
    // fill the face in the map (its corners' UVs), with a texel of margin
    const q = [0, 1, 2].map((k) => [
      uv[t * 6 + k * 2] * S,
      uv[t * 6 + k * 2 + 1] * S,
    ]);
    const x0 = Math.max(0, Math.floor(Math.min(q[0][0], q[1][0], q[2][0])) - 1);
    const x1 = Math.min(
      S - 1,
      Math.ceil(Math.max(q[0][0], q[1][0], q[2][0])) + 1,
    );
    const y0 = Math.max(0, Math.floor(Math.min(q[0][1], q[1][1], q[2][1])) - 1);
    const y1 = Math.min(
      S - 1,
      Math.ceil(Math.max(q[0][1], q[1][1], q[2][1])) + 1,
    );
    const d =
      (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) +
      (q[2][0] - q[1][0]) * (q[0][1] - q[2][1]);
    if (Math.abs(d) < 1e-12) continue;
    const pad = 1.2 / Math.sqrt(Math.abs(d));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const l0 =
          ((q[1][1] - q[2][1]) * (px - q[2][0]) +
            (q[2][0] - q[1][0]) * (py - q[2][1])) /
          d;
        const l1 =
          ((q[2][1] - q[0][1]) * (px - q[2][0]) +
            (q[0][0] - q[2][0]) * (py - q[2][1])) /
          d;
        const l2 = 1 - l0 - l1;
        if (l0 < -pad || l1 < -pad || l2 < -pad) continue;
        const o = (y * S + x) * 4;
        for (let k = 0; k < 3; k++)
          base[o + k] = base[o + k] * (1 - alpha) + tint[k] * alpha;
        orm[o + 1] = orm[o + 1] * (1 - alpha) + rough * alpha;
      }
  }
  return {
    size: S,
    baseColor: base,
    orm,
    lines: [
      ...skin.lines,
      `scalp paint: ${painted} faces tinted (cover ${paint.cover}${paint.fade ? `, fading out between rows ${paint.fade[0]} and ${paint.fade[1]} on the sides and back` : ""}).`,
    ],
    ms: skin.ms,
    painted,
  };
}
