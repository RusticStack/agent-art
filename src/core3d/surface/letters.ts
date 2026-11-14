// Letter forms for decals, drawn by our own code: upper case, lower case, digits and punctuation
// as centre lines on a 0..10 grid (y up: 0 the baseline, 7 the x-height, 10 the cap height and
// ascender, -3 the descender; a third number on a corner is a fillet radius in tenths of the cap
// height). At draw time each centre line is placed so the stroke's outer edge meets the glyph box,
// then stroked into filled outlines (one closed loop per stroke piece and joint; the decal covers
// each loop and keeps the max, a union).
//
// Style, all optional:
//   weight: "light" | "regular" | "heavy" (stroke 0.09, 0.14, 0.22 of the cap height) or a share
//   width:  "condensed" | "normal" | "wide" (glyphs 0.78, 1, 1.3 as wide) or a factor
//   style:  "upright" | "slanted" (12 degrees) | "rounded" (round ends and joins, larger fillets)
//           | "slanted_rounded" (both: the nearest of these to a script hand)
//   slant:  degrees (overrides the style's), tracking: share of the cap height added per letter
//
// The letters are filled shapes at every size: what reads at a small size is set by the stroke
// against the texel (see MIN_CAP_TEXELS in decal.ts).

type V2 = [number, number];

// [width (cap heights; 0 = one stroke wide), "path|path" (points "x,y[,r]", "z" closes)]
const G: Record<string, [number, string]> = {
  A: [0.74, "0,0 0,10,3 10,10,3 10,0|0,4.5 10,4.5"],
  B: [0.74, "0,0 0,10|0,10 9,10,2.5 9,5,2.5 0,5|0,5 10,5,2.5 10,0,2.5 0,0"],
  C: [0.72, "10,10 0,10,3 0,0,3 10,0"],
  D: [0.76, "0,0 0,10|0,10 10,10,3.5 10,0,3.5 0,0"],
  E: [0.66, "10,10 0,10 0,0 10,0|0,5 8,5"],
  F: [0.64, "10,10 0,10 0,0|0,5 8,5"],
  G: [0.76, "10,10 0,10,3 0,0,3 10,0,3 10,5 5,5"],
  H: [0.74, "0,0 0,10|10,0 10,10|0,5 10,5"],
  I: [0, "5,0 5,10"],
  J: [0.66, "10,10 10,0,3 0,0,3 0,3"],
  K: [0.72, "0,0 0,10|0,5 4,5 10,10|4,5 10,0"],
  L: [0.62, "0,10 0,0 10,0"],
  M: [0.9, "0,0 0,10 5,4 10,10 10,0"],
  N: [0.76, "0,0 0,10 10,0 10,10"],
  O: [0.78, "5,10 0,10,3 0,0,3 10,0,3 10,10,3 z"],
  P: [0.72, "0,0 0,10|0,10 10,10,3 10,5,3 0,5"],
  Q: [0.78, "5,10 0,10,3 0,0,3 10,0,3 10,10,3 z|6,3 10.5,-1"],
  R: [0.74, "0,0 0,10|0,10 10,10,3 10,5,3 0,5|5,5 10,0"],
  S: [0.74, "10,10 0,10,3 0,5,3 10,5,3 10,0,3 0,0"],
  T: [0.7, "0,10 10,10|5,10 5,0"],
  U: [0.76, "0,10 0,0,3 10,0,3 10,10"],
  V: [0.76, "0,10 5,0 10,10"],
  W: [1.0, "0,10 2.5,0 5,6 7.5,0 10,10"],
  X: [0.74, "0,10 10,0|0,0 10,10"],
  Y: [0.74, "0,10 5,5 10,10|5,5 5,0"],
  Z: [0.7, "0,10 10,10 0,0 10,0"],
  a: [0.6, "10,7 10,0|10,6 0,7,2.5 0,0,2.5 10,1"],
  b: [0.6, "0,10 0,0|0,6 10,7,2.5 10,0,2.5 0,1"],
  c: [0.56, "10,7 0,7,2.5 0,0,2.5 10,0"],
  d: [0.6, "10,10 10,0|10,6 0,7,2.5 0,0,2.5 10,1"],
  e: [0.6, "0,3.5 10,3.5 10,7,2.5 0,7,2.5 0,0,2.5 10,0"],
  f: [0.42, "10,10 2,10,3 2,0|0,7 9,7"],
  g: [0.6, "10,7 10,-3,2.5 0,-3|10,6 0,7,2.5 0,0,2.5 10,1"],
  h: [0.6, "0,10 0,0|0,6 10,7,2.5 10,0"],
  i: [0, "5,0 5,7|5,9.4"],
  j: [0.28, "10,7 10,-3,2.5 0,-3|10,9.4"],
  k: [0.56, "0,10 0,0|0,3 3,3 10,7|3,3 10,0"],
  l: [0, "5,0 5,10"],
  m: [0.92, "0,0 0,7|0,6 5,7,2 5,0|5,6 10,7,2 10,0"],
  n: [0.6, "0,0 0,7|0,6 10,7,2.5 10,0"],
  o: [0.62, "5,7 0,7,2.5 0,0,2.5 10,0,2.5 10,7,2.5 z"],
  p: [0.6, "0,7 0,-3|0,6 10,7,2.5 10,0,2.5 0,1"],
  q: [0.6, "10,7 10,-3|10,6 0,7,2.5 0,0,2.5 10,1"],
  r: [0.42, "0,0 0,7|0,5 0,7,2.5 10,7"],
  s: [0.56, "10,7 0,7,2 0,3.5,2 10,3.5,2 10,0,2 0,0"],
  t: [0.42, "3,10 3,0,2.5 10,0|0,7 10,7"],
  u: [0.6, "0,7 0,0,2.5 10,0|10,7 10,0"],
  v: [0.6, "0,7 5,0 10,7"],
  w: [0.88, "0,7 2.5,0 5,5 7.5,0 10,7"],
  x: [0.58, "0,7 10,0|0,0 10,7"],
  y: [0.6, "0,7 5,0|10,7 2.5,-3"],
  z: [0.56, "0,7 10,7 0,0 10,0"],
  "0": [0.7, "5,10 0,10,3 0,0,3 10,0,3 10,10,3 z"],
  "1": [0.4, "0,8 6,10 6,0"],
  "2": [0.7, "0,10 10,10,3 10,5,3 0,5,3 0,0 10,0"],
  "3": [0.7, "0,10 10,10,3 10,0,3 0,0|3,5 10,5"],
  "4": [0.74, "10,3 0,3 8,10 8,0"],
  "5": [0.7, "10,10 0,10 0,5 10,5,3 10,0,3 0,0"],
  "6": [0.72, "10,10 0,10,3 0,0,3 10,0,3 10,5,3 0,5"],
  "7": [0.68, "0,10 10,10 3,0"],
  "8": [0.72, "0,5 0,10,2.5 10,10,2.5 10,5 z|0,5 0,0,3 10,0,3 10,5"],
  "9": [0.72, "10,5 0,5,3 0,10,3 10,10,3 10,0,3 0,0"],
  ".": [0, "5,0"],
  ",": [0, "5,0 3,-2.5"],
  ":": [0, "5,0|5,6"],
  ";": [0, "5,0 3,-2.5|5,6"],
  "-": [0.5, "0,5 10,5"],
  "+": [0.62, "0,5 10,5|5,2 5,8"],
  "/": [0.6, "0,0 10,10"],
  "!": [0, "5,3.2 5,10|5,0"],
  "?": [0.66, "0,10 10,10,3 10,5,3 5,5 5,3|5,0"],
  "'": [0, "5,7 5,10"],
  '"': [0.36, "0,7 0,10|10,7 10,10"],
  "#": [0.74, "3,0 3,10|7,0 7,10|0,3 10,3|0,7 10,7"],
  "%": [0.74, "0,0 10,10|0,10|10,0"],
  "(": [0.34, "10,11 0,10,4 0,0,4 10,-1"],
  ")": [0.34, "0,11 10,10,4 10,0,4 0,-1"],
  "=": [0.62, "0,3 10,3|0,7 10,7"],
  _: [0.62, "0,-1 10,-1"],
  "*": [0.56, "5,3 5,10|0,8 10,5|0,5 10,8"],
  "<": [0.6, "10,10 0,5 10,0"],
  ">": [0.6, "0,10 10,5 0,0"],
  "&": [0.74, "10,0 0,8,2.5 3,10,2 6,8,2 0,3,2.5 2,0,2 6,0,2 10,5"],
  "@": [
    0.86,
    "7,3 7,7|7,6 3,7,2 3,3,2 7,4|7,4 10,4,2 10,10,3 0,10,3 0,0,3 9,0",
  ],
};

export const LETTER_CHARS = Object.keys(G).join("");
export const WEIGHTS = { light: 0.09, regular: 0.14, heavy: 0.22 } as const;
export const WIDTHS = { condensed: 0.78, normal: 1, wide: 1.3 } as const;
export const STYLES = [
  "upright",
  "slanted",
  "rounded",
  "slanted_rounded",
] as const;

export interface LetterStyle {
  weight?: keyof typeof WEIGHTS | number;
  width?: keyof typeof WIDTHS | number;
  style?: (typeof STYLES)[number];
  /** Degrees, + leans right (default: 12 when slanted, else 0). */
  slant?: number;
  /** Added per letter, share of the cap height. */
  tracking?: number;
}

interface Resolved {
  sw: number;
  /** Thickness of horizontal strokes against vertical ones (a broad pen: heavy letters keep their counters open). */
  contrast: number;
  wf: number;
  round: boolean;
  slant: number;
  tracking: number;
}

/** The style's numbers; throws naming what is wrong. */
export function letterStyle(s: LetterStyle = {}, what = "letters"): Resolved {
  const sw =
    typeof s.weight === "number"
      ? s.weight
      : WEIGHTS[(s.weight ?? "regular") as keyof typeof WEIGHTS];
  if (!(sw >= 0.03 && sw <= 0.4))
    throw new Error(
      `${what}: weight "${s.weight}" is not light, regular, heavy or a stroke share from 0.03 to 0.4`,
    );
  const wf =
    typeof s.width === "number"
      ? s.width
      : WIDTHS[(s.width ?? "normal") as keyof typeof WIDTHS];
  if (!(wf >= 0.4 && wf <= 2.5))
    throw new Error(
      `${what}: width "${s.width}" is not condensed, normal, wide or a factor from 0.4 to 2.5`,
    );
  const style = s.style ?? "upright";
  if (!(STYLES as readonly string[]).includes(style))
    throw new Error(
      `${what}: style "${style}" is not one of ${STYLES.join(", ")}`,
    );
  const slanted = style === "slanted" || style === "slanted_rounded";
  return {
    sw,
    contrast: Math.min(1, Math.max(0.7, 1.15 - 2 * sw)),
    wf,
    round: style === "rounded" || style === "slanted_rounded",
    slant: s.slant ?? (slanted ? 12 : 0),
    tracking: s.tracking ?? 0,
  };
}

/** Checks a text: every character drawn (case kept), or throws naming the missing one. */
export function lettersText(s: string, what = "text"): string {
  for (const ch of s)
    if (ch !== " " && !G[ch])
      throw new Error(
        `${what}: no letter form for ${JSON.stringify(ch)}; letters are A-Z, a-z, 0-9, space and ${LETTER_CHARS.replace(/[A-Za-z0-9]/g, "")}`,
      );
  return s;
}

const SPACE = 0.36,
  SPACING = 0.14;

const glyphW = (ch: string, r: Resolved) => {
  const w = G[ch][0];
  // two stems and a counter between them never squeeze under 2.7 strokes (heavy condensed stays open)
  return w === 0 ? r.sw : Math.max(w * r.wf, r.sw * (w >= 0.5 ? 2.7 : 1.6));
};
const advance = (ch: string, r: Resolved) =>
  ch === " " ? SPACE * r.wf : glyphW(ch, r) + SPACING * (0.6 + 0.4 * r.wf);

/** Text width in cap heights (the pen's advance, without the last letter's spacing). */
export function lettersWidth(s: string, style: LetterStyle = {}): number {
  const r = letterStyle(style);
  let w = 0;
  for (const ch of lettersText(s)) w += advance(ch, r) + r.tracking;
  return s.length ? w - SPACING * (0.6 + 0.4 * r.wf) - r.tracking : 0;
}

/** Per character: its pen position and advance, cap heights from the left. */
export function lettersAdvances(
  s: string,
  style: LetterStyle = {},
): { ch: string; x: number; w: number }[] {
  const r = letterStyle(style);
  let x = 0;
  return [...lettersText(s)].map((ch) => {
    const w = advance(ch, r);
    const o = { ch, x, w: ch === " " ? w : glyphW(ch, r) };
    x += w + r.tracking;
    return o;
  });
}

/** Ink top and bottom of a text, cap heights from the baseline (1 the cap line; descenders below 0). */
export function lettersInk(
  s: string,
  style: LetterStyle = {},
): { top: number; bottom: number } {
  const loops = lettersLoops(s, { ...style, align: "left" });
  let lo = Infinity,
    hi = -Infinity;
  for (const L of loops)
    for (const [, y] of L) {
      lo = Math.min(lo, y + 0.5);
      hi = Math.max(hi, y + 0.5);
    }
  return loops.length ? { top: hi, bottom: lo } : { top: 1, bottom: 0 };
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const unit2 = (a: V2): V2 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};

const parsed = new Map<string, { closed: boolean; pts: number[][] }[]>();
function pathsOf(ch: string) {
  let p = parsed.get(ch);
  if (!p) {
    p = G[ch][1].split("|").map((s) => {
      const t = s.trim().split(/\s+/);
      const closed = t[t.length - 1] === "z";
      return {
        closed,
        pts: (closed ? t.slice(0, -1) : t).map((q) => q.split(",").map(Number)),
      };
    });
    parsed.set(ch, p);
  }
  return p;
}

/** A centre line in cap units with its fillets expanded (quadratic arcs). */
function centreLine(
  path: { closed: boolean; pts: number[][] },
  r: Resolved,
  W: number,
): V2[] {
  const sw = r.sw,
    sy = r.sw * r.contrast;
  const fil = r.round ? 1.5 : 1;
  const P = path.pts.map(([x, y, rr]) => ({
    p: [sw / 2 + (x / 10) * (W - sw), sy / 2 + (y / 10) * (1 - sy)] as V2,
    r: ((rr ?? 0) / 10) * fil,
  }));
  const n = P.length;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const v = P[i];
    const inner = path.closed || (i > 0 && i < n - 1);
    if (!(v.r > 0) || !inner) {
      out.push(v.p);
      continue;
    }
    const a = P[(i - 1 + n) % n].p,
      c = P[(i + 1) % n].p,
      b = v.p;
    const t = Math.min(v.r, len(sub(a, b)) / 2, len(sub(c, b)) / 2);
    const da = unit2(sub(a, b)),
      dc = unit2(sub(c, b));
    const p0: V2 = [b[0] + da[0] * t, b[1] + da[1] * t],
      p1: V2 = [b[0] + dc[0] * t, b[1] + dc[1] * t];
    for (let k = 0; k <= 8; k++) {
      const s = k / 8,
        u = 1 - s;
      out.push([
        u * u * p0[0] + 2 * u * s * b[0] + s * s * p1[0],
        u * u * p0[1] + 2 * u * s * b[1] + s * s * p1[1],
      ]);
    }
  }
  if (path.closed) out.push(out[0]);
  return out.filter((p, i) => i === 0 || len(sub(p, out[i - 1])) > 1e-9);
}

const disc = (c: V2, h: number, n = 16): V2[] =>
  Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2;
    return [c[0] + h * Math.cos(a), c[1] + h * Math.sin(a)] as V2;
  });

/** The level cut of a square end at `p` going out along `d`: keep a x + b y <= c. */
function endCut(p: V2, d: V2, h: number): [number, number, number] {
  if (Math.abs(d[1]) >= 0.5) {
    const s = Math.sign(d[1]);
    return [0, s, s * p[1] + h];
  }
  const s = Math.sign(d[0]) || 1;
  return [s, 0, s * p[0] + h];
}

/** A convex loop cut by the half plane a x + b y <= c. */
function clipHalf(q: V2[], [a, b, c]: [number, number, number]): V2[] {
  const out: V2[] = [];
  const f = (p: V2) => a * p[0] + b * p[1] - c;
  for (let i = 0; i < q.length; i++) {
    const p = q[i],
      r = q[(i + 1) % q.length];
    const fp = f(p),
      fr = f(r);
    if (fp <= 0) out.push(p);
    if (fp < 0 !== fr < 0 && fp !== fr) {
      const t = fp / (fp - fr);
      out.push([p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t]);
    }
  }
  return out;
}

/** A centre line stroked into convex loops: a quad per piece, a joint per corner, ends square or round. */
function strokeLoops(
  P: V2[],
  h: number,
  round: boolean,
  closed: boolean,
): V2[][] {
  const out: V2[][] = [];
  if (P.length === 1) {
    out.push(
      round
        ? disc(P[0], h * 1.1)
        : [
            [P[0][0] - h, P[0][1] - h],
            [P[0][0] + h, P[0][1] - h],
            [P[0][0] + h, P[0][1] + h],
            [P[0][0] - h, P[0][1] + h],
          ],
    );
    return out;
  }
  for (let i = 0; i + 1 < P.length; i++) {
    let a = P[i],
      b = P[i + 1];
    const d = unit2(sub(b, a));
    const n: V2 = [-d[1] * h, d[0] * h];
    // a square end reaches the glyph's box: the piece goes on by half a stroke and is cut level
    // (across a stem mostly up and down, upright across one mostly sideways)
    const cuts: [number, number, number][] = [];
    if (!round && !closed) {
      if (i === 0) {
        cuts.push(endCut(a, [-d[0], -d[1]], h));
        a = [a[0] - d[0] * h * 1.5, a[1] - d[1] * h * 1.5];
      }
      if (i + 2 === P.length) {
        cuts.push(endCut(b, d, h));
        b = [b[0] + d[0] * h * 1.5, b[1] + d[1] * h * 1.5];
      }
    }
    let q: V2[] = [
      [a[0] + n[0], a[1] + n[1]],
      [b[0] + n[0], b[1] + n[1]],
      [b[0] - n[0], b[1] - n[1]],
      [a[0] - n[0], a[1] - n[1]],
    ];
    for (const c of cuts) q = clipHalf(q, c);
    if (q.length >= 3) out.push(q);
  }
  const joints = closed ? P.length - 1 : P.length - 2;
  for (let j = 0; j < joints; j++) {
    const i = closed ? j : j + 1;
    const v = P[i];
    const prev =
      P[(i - 1 + P.length - (closed ? 1 : 0)) % (P.length - (closed ? 1 : 0))];
    const next = P[i + 1];
    if (round) {
      out.push(disc(v, h));
      continue;
    }
    const d0 = unit2(sub(v, prev)),
      d1 = unit2(sub(next, v));
    const n0: V2 = [-d0[1], d0[0]],
      n1: V2 = [-d1[1], d1[0]];
    const m = unit2([n0[0] + n1[0], n0[1] + n1[1]]);
    const c = m[0] * n0[0] + m[1] * n0[1];
    // a mitre up to about 130 degrees of turn, a bevel past it; both sides (one lies inside)
    const ml = c > 0.42 ? h / c : h;
    for (const sg of [1, -1])
      out.push([
        v,
        [v[0] + sg * n0[0] * h, v[1] + sg * n0[1] * h],
        [v[0] + sg * m[0] * ml, v[1] + sg * m[1] * ml],
        [v[0] + sg * n1[0] * h, v[1] + sg * n1[1] * h],
      ]);
  }
  if (round && !closed) out.push(disc(P[0], h), disc(P[P.length - 1], h));
  return out;
}

/**
 * Text to filled loops in cap heights, the cap middle at y 0 (as `vfontLoops`), aligned at x 0
 * (left), its middle (center) or its end (right).
 */
export function lettersLoops(
  s: string,
  style: LetterStyle & { align?: "left" | "center" | "right" } = {},
): V2[][] {
  const r = letterStyle(style);
  const total = lettersWidth(s, style);
  const align = style.align ?? "center";
  const x0 = align === "left" ? 0 : align === "right" ? -total : -total / 2;
  const sl = Math.tan((r.slant * Math.PI) / 180);
  const out: V2[][] = [];
  for (const g of lettersAdvances(s, style)) {
    if (g.ch === " ") continue;
    const W = glyphW(g.ch, r);
    for (const path of pathsOf(g.ch)) {
      // a broad pen: stroked round in a space squeezed by the contrast, so horizontals come out
      // `contrast` as thick as verticals
      const c = r.contrast;
      const P = centreLine(path, r, W).map(([x, y]) => [x, y / c] as V2);
      for (const L of strokeLoops(P, r.sw / 2, r.round, path.closed))
        out.push(
          L.map(([x, yc]) => {
            const y = yc * c;
            return [x0 + g.x + x + (y - 0.5) * sl, y - 0.5] as V2;
          }),
        );
    }
  }
  return out;
}
