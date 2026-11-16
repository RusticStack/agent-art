// Hair painted on the skin: a buzz (the scalp tinted inside the hairline), a fade (the tint running
// out down the sides and back, a tone ramp), stubble on the jaw (the skin's own stubble layer is
// used for that; see skin.ts). One flat tone per body face, so the paint keeps the faceted look.
import type { FixedMesh } from "../../soft/fixed/mesh.ts";
import type { SkinMaps } from "../skin.ts";
import { type ScalpFrame, type JawLevel, jawFrame } from "./frame.ts";
import { hairRGB, type HairColour } from "./colour.ts";
import { clamp, hash01, smooth, pt, DEG } from "./vec.ts";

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
  /**
   * A feathered edge, painted per texel: full `cover` up to scalp row `feather[0]`, running out to
   * nothing at row `feather[1]` (past 1: beyond the hairline), e.g. [0.9, 1.1]. The tone is the
   * hair's root tone, so a feathered cap meets it with no dark band and no skin gap.
   */
  feather?: [number, number];
  /** A parting: the paint is thinner (skin shows) within `width` degrees of azimuth `u`. */
  parting?: { u: number; from?: number; to?: number; width?: number };
}

/** The hair's root tone (the colour ramp at the root), sRGB 0..1: what paint under hair uses. */
export function rootTone(colour: HairColour = {}): [number, number, number] {
  const c = hairRGB(colour.colour);
  const ramp = colour.ramp ?? 0.14;
  const k = 1 - ramp * 0.3;
  return [c[0] * k, c[1] * k, c[2] * k];
}

/**
 * Paints texels of the body faces `faces` (all when omitted) with a tint whose opacity `alpha`
 * gives at each texel's surface point; returns the faces touched.
 */
function paintTexels(
  f: FixedMesh,
  P: ArrayLike<number>,
  base: Uint8ClampedArray,
  orm: Uint8ClampedArray,
  S: number,
  alpha: (p: [number, number, number], t: number) => number,
  tint: (t: number) => number[],
  rough: number,
  pass: (m: [number, number, number], t: number) => boolean,
): number {
  const uv = f.carried.uv!;
  const T = f.triangles;
  let touched = 0;
  for (let t = 0; t < T.length / 3; t++) {
    const a = pt(P, T[t * 3]),
      b = pt(P, T[t * 3 + 1]),
      c = pt(P, T[t * 3 + 2]);
    const m: [number, number, number] = [
      (a[0] + b[0] + c[0]) / 3,
      (a[1] + b[1] + c[1]) / 3,
      (a[2] + b[2] + c[2]) / 3,
    ];
    if (!pass(m, t)) continue;
    const q = [0, 1, 2].map((k) => [
      uv[t * 6 + k * 2] * S,
      uv[t * 6 + k * 2 + 1] * S,
    ]);
    const d =
      (q[1][1] - q[2][1]) * (q[0][0] - q[2][0]) +
      (q[2][0] - q[1][0]) * (q[0][1] - q[2][1]);
    if (Math.abs(d) < 1e-12) continue;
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
    const pad = 1.2 / Math.sqrt(Math.abs(d));
    const tc = tint(t);
    let any = false;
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
        const w0 = clamp(l0, 0, 1),
          w1 = clamp(l1, 0, 1),
          w2 = clamp(l2, 0, 1);
        const s = w0 + w1 + w2 || 1;
        const p: [number, number, number] = [
          (a[0] * w0 + b[0] * w1 + c[0] * w2) / s,
          (a[1] * w0 + b[1] * w1 + c[1] * w2) / s,
          (a[2] * w0 + b[2] * w1 + c[2] * w2) / s,
        ];
        const al = alpha(p, t);
        if (al <= 0.003) continue;
        any = true;
        const o = (y * S + x) * 4;
        for (let k = 0; k < 3; k++)
          base[o + k] = base[o + k] * (1 - al) + tc[k] * al;
        orm[o + 1] = orm[o + 1] * (1 - al) + rough * al;
      }
    if (any) touched++;
  }
  return touched;
}

/** True when a point is on an ear (not scalp). */
function onEar(frame: ScalpFrame, m: [number, number, number]) {
  const e = frame.marks.earTop;
  return (
    Math.abs(m[0]) > Math.abs(e[0]) - 0.004 &&
    m[1] < e[1] + 0.004 &&
    Math.abs(m[2] - e[2]) < 0.03
  );
}

/** The per-texel feathered scalp paint (paintScalp with `feather`). */
function featherScalp(
  f: FixedMesh,
  skin: SkinMaps,
  frame: ScalpFrame,
  paint: ScalpPaint,
  colour: HairColour,
): SkinMaps & { painted: number } {
  const S = skin.size;
  const base = Uint8ClampedArray.from(skin.baseColor);
  const orm = Uint8ClampedArray.from(skin.orm);
  const hc = rootTone(colour).map((x) => x * 255);
  const rough = Math.round((colour.roughness ?? 0.55) * 255);
  const vary = paint.variation ?? 0.08;
  const [f0, f1] = paint.feather!;
  const wrap = (x: number) => ((((x + 180) % 360) + 360) % 360) - 180;
  const alpha = (p: [number, number, number]) => {
    if (onEar(frame, p)) return 0;
    const [u, v] = frame.uvOf(p);
    let a = paint.cover * (1 - smooth(f0, f1, v));
    if (paint.fade && Math.abs(u) > 35) {
      const side = smooth(35, 70, Math.abs(u));
      a *= 1 - side * smooth(paint.fade[0], paint.fade[1], v);
    }
    const pa = paint.parting;
    if (pa) {
      const du = Math.abs(wrap(u - pa.u));
      const inV = v >= (pa.from ?? 0) && v <= (pa.to ?? 0.9) + 0.04;
      if (inV) a *= 0.55 + 0.45 * smooth(0, pa.width ?? 4, du);
    }
    return a;
  };
  const painted = paintTexels(
    f,
    frame.positions,
    base,
    orm,
    S,
    alpha,
    (t) => {
      const j = 1 + vary * (hash01(colour.seed ?? 1, t, 7) * 2 - 1);
      return hc.map((x) => clamp(x * j, 0, 255));
    },
    rough,
    (m) =>
      m[1] > frame.marks.eye[1] - 0.06 &&
      frame.uvOf(m)[1] < f1 + 0.08 &&
      !onEar(frame, m),
  );
  return {
    size: S,
    baseColor: base,
    orm,
    lines: [
      ...skin.lines,
      `scalp paint: ${painted} faces tinted (cover ${paint.cover}, feathered from row ${f0} to ${f1}${paint.fade ? `, fading out between rows ${paint.fade[0]} and ${paint.fade[1]} on the sides and back` : ""}${paint.parting ? `, parting at u ${paint.parting.u}` : ""}).`,
    ],
    ms: skin.ms,
    painted,
  };
}

export interface BeardPaint {
  /** Opacity where the beard grows, 0 to 1 (stubble 0.35 to 0.6; under a full beard 0.8). */
  cover: number;
  /** Degrees past the patch lines over which the paint runs out (default 8). */
  feather?: number;
  /** Extra opacity at the chin over the cheeks, share (default 0.3: thick at the chin). */
  chin?: number;
  variation?: number;
}

/**
 * Beard paint on the skin under and round a beard: inside the beard's patch lines (jaw
 * coordinate) the tint is full, past them it runs out over `feather` degrees, the lips stay bare,
 * and it is denser at the chin than at the cheeks. `beard` is a built beard (its patches give the
 * lines); a beard of clumps only paints round its roots. A copy; `skin` is not changed.
 */
export function paintBeard(
  f: FixedMesh,
  skin: SkinMaps,
  beard: {
    statement: { parts: unknown[]; colour?: HairColour };
    frame: ScalpFrame;
  },
  paint: BeardPaint,
  positions: Float64Array = beard.frame.positions,
): SkinMaps & { painted: number } {
  if (!(paint.cover >= 0 && paint.cover <= 1))
    throw new Error(
      `beard paint: cover ${paint.cover} is outside 0 to 1 (stubble is about 0.45)`,
    );
  if (!f.carried.uv)
    throw new Error(
      "beard paint: the body has no UVs; load a base (it stores them)",
    );
  const jf = jawFrame(f, positions);
  const colour = beard.statement.colour ?? {};
  const S = skin.size;
  const base = Uint8ClampedArray.from(skin.baseColor);
  const orm = Uint8ClampedArray.from(skin.orm);
  const hc = rootTone(colour).map((x) => x * 255);
  const rough = Math.round((colour.roughness ?? 0.6) * 255);
  const fe = paint.feather ?? 8;
  const chin = paint.chin ?? 0.3;
  const vary = paint.variation ?? 0.06;
  type P = {
    part: string;
    a?: [number, number];
    top: unknown;
    bottom: unknown;
    mouth?: number;
  };
  const patches = (beard.statement.parts as P[]).filter(
    (p) => p.part === "patch",
  );
  if (!patches.length)
    throw new Error(
      'beard paint: the beard has no patch part to take its lines from; add { part: "patch", top, bottom, thick }',
    );
  const lv = (x: unknown): [number, number] =>
    Array.isArray(x)
      ? [jf.level(x[0]), jf.level(x[1])]
      : [jf.level(x as JawLevel | number), jf.level(x as JawLevel | number)];
  const mouthE = [jf.level("lip") - 1, jf.level("nose") - 1];
  const c = jf.centre;
  const alpha = (p: [number, number, number]) => {
    const dx = p[0] - c[0],
      dy = p[1] - c[1],
      dz = p[2] - c[2];
    if (dz < -0.02) return 0;
    const a = Math.atan2(dx, dz) / DEG;
    const e = Math.atan2(dy, Math.hypot(dx, dz)) / DEG;
    let best = 0;
    for (const pp of patches) {
      const [a0, a1] = pp.a ?? [-90, 90];
      const amax = Math.max(Math.abs(a0), Math.abs(a1)) || 1;
      const line = (l: [number, number]) =>
        l[0] + (l[1] - l[0]) * smooth(0, 1, Math.abs(a) / amax);
      const top = line(lv(pp.top)),
        bot = line(lv(pp.bottom));
      const inside = Math.min(e - bot, top - e, a - a0, a1 - a) / fe;
      let al = smooth(-1, 0.3, inside);
      if (
        pp.mouth &&
        Math.abs(a) < pp.mouth + 4 &&
        e > mouthE[0] &&
        e < mouthE[1]
      )
        al *= smooth(pp.mouth - 2, pp.mouth + 4, Math.abs(a));
      best = Math.max(best, al);
    }
    return (
      paint.cover * best * (1 - chin + chin * (1 - smooth(10, 60, Math.abs(a))))
    );
  };
  const painted = paintTexels(
    f,
    positions,
    base,
    orm,
    S,
    alpha,
    (t) => {
      const j = 1 + vary * (hash01(colour.seed ?? 1, t, 9) * 2 - 1);
      return hc.map((x) => clamp(x * j, 0, 255));
    },
    rough,
    (m) =>
      m[1] < jf.centre[1] + 0.04 && m[1] > jf.centre[1] - 0.2 && m[2] > -0.05,
  );
  return {
    size: S,
    baseColor: base,
    orm,
    lines: [
      ...skin.lines,
      `beard paint: ${painted} faces tinted (cover ${paint.cover}, running out over ${fe} degrees past the patch lines, denser at the chin by ${chin}).`,
    ],
    ms: skin.ms,
    painted,
  };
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
  if (paint.feather) return featherScalp(f, skin, frame, paint, colour);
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
