// The fit check in numbers: for a stated picture region and a model region, the mean colour and
// the lightness spread of both, so a caller reads "ours is 20 % lighter and flatter". Pixels are
// sRGB 0..255; lightness is luminance (0.2126 R + 0.7152 G + 0.0722 B), the same the look's value
// probe reads. The model side is measured on the page (drawn pixels of the region, borders left
// out); the picture side here, inside a box or a polygon of the picture's own pixels.
import { decode } from "../backends/picture.ts";

type V2 = [number, number];

/** One fit entry on a sheet. */
export type FitEntry = {
  /** A name for the reply (default the region). */
  name?: string;
  /** The model region, as `regionMatches` takes it (a name, `op:`, `op.`, `name#k`, `name~material`); several allowed. */
  region: string | string[];
  /** The picture region: a box [x0, y0, x1, y1] or a polygon of points, in the picture's own pixels. */
  picture: {
    file?: string;
    box?: [number, number, number, number];
    points?: V2[];
  };
  /** Only this view's tile (default every model tile). */
  view?: string;
};

/** Colour numbers of a set of pixels. */
export type FitStats = {
  n: number;
  /** Mean colour, sRGB 0..255. */
  rgb: [number, number, number];
  /** Luminance mean, 0..255. */
  mean: number;
  /** Spread: the standard deviation of luminance. */
  sd: number;
  p10: number;
  p50: number;
  p90: number;
};

export type FitResult = {
  name: string;
  view: string;
  picture: FitStats;
  model: FitStats;
  /** Ours against the picture, per cent: lightness of the means, and spread. */
  lighter_pct: number;
  spread_pct: number;
  text: string;
};

function inPolygon(p: V2[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i];
    const [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
      inside = !inside;
  }
  return inside;
}

/** The colour numbers of a picture's region (a box or a polygon in its pixels). */
export async function pictureStats(
  file: string,
  region: { box?: [number, number, number, number]; points?: V2[] },
): Promise<FitStats> {
  const r = await decode(file);
  let x0: number, y0: number, x1: number, y1: number;
  const poly = region.points;
  if (poly) {
    if (
      !Array.isArray(poly) ||
      poly.length < 3 ||
      !poly.every(
        (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite),
      )
    )
      throw new Error(
        "look: fit picture points need at least three [x, y] picture pixels",
      );
    x0 = Math.min(...poly.map((p) => p[0]));
    x1 = Math.max(...poly.map((p) => p[0]));
    y0 = Math.min(...poly.map((p) => p[1]));
    y1 = Math.max(...poly.map((p) => p[1]));
  } else if (region.box) {
    const b = region.box;
    if (
      !Array.isArray(b) ||
      b.length !== 4 ||
      !b.every(Number.isFinite) ||
      !(b[2] > b[0] && b[3] > b[1])
    )
      throw new Error(
        "look: fit picture box needs [x0, y0, x1, y1] picture pixels with x1 > x0 and y1 > y0",
      );
    [x0, y0, x1, y1] = b;
  } else
    throw new Error(
      "look: fit picture needs box [x0, y0, x1, y1] or points [[x, y], ...] in picture pixels",
    );
  const X0 = Math.max(0, Math.floor(x0)),
    Y0 = Math.max(0, Math.floor(y0)),
    X1 = Math.min(r.width, Math.ceil(x1)),
    Y1 = Math.min(r.height, Math.ceil(y1));
  const hist = new Uint32Array(256);
  let n = 0,
    sr = 0,
    sg = 0,
    sb = 0,
    sl = 0,
    sl2 = 0;
  const ch = r.channels;
  for (let y = Y0; y < Y1; y++)
    for (let x = X0; x < X1; x++) {
      if (poly && !inPolygon(poly, x + 0.5, y + 0.5)) continue;
      const i = (y * r.width + x) * ch;
      const R = r.data[i],
        G = r.data[i + Math.min(1, ch - 1)],
        B = r.data[i + Math.min(2, ch - 1)];
      const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      n++;
      sr += R;
      sg += G;
      sb += B;
      sl += l;
      sl2 += l * l;
      hist[Math.min(255, Math.round(l))]++;
    }
  if (!n)
    throw new Error(
      `look: the fit picture region holds no pixel of the ${r.width} x ${r.height} picture`,
    );
  const pc = (f: number) => {
    let acc = 0;
    const at = f * (n - 1);
    for (let k = 0; k < 256; k++) {
      acc += hist[k];
      if (acc > at) return k;
    }
    return 255;
  };
  const mean = sl / n;
  return {
    n,
    rgb: [sr / n, sg / n, sb / n],
    mean,
    sd: Math.sqrt(Math.max(0, sl2 / n - mean * mean)),
    p10: pc(0.1),
    p50: pc(0.5),
    p90: pc(0.9),
  };
}

const hexOf = (c: number[]) =>
  `#${c
    .map((v) =>
      Math.round(Math.max(0, Math.min(255, v)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
const f1 = (v: number) => +v.toFixed(1);

/** The reply line of one fit. */
export function fitResult(
  name: string,
  view: string,
  picture: FitStats,
  model: FitStats,
): FitResult {
  const side = (s: FitStats) =>
    `mean ${hexOf(s.rgb)} (luminance ${f1(s.mean)}, spread ${f1(s.sd)}, p10 ${s.p10} p50 ${s.p50} p90 ${s.p90}, ${s.n} px)`;
  if (!model.n)
    return {
      name,
      view,
      picture,
      model,
      lighter_pct: 0,
      spread_pct: 0,
      text: `fit ${name} in ${view}: picture ${side(picture)}; ours NOT SEEN in this view (no inner pixel of the region drawn; check the region name or the view)`,
    };
  const lighter =
    picture.mean > 0 ? Math.round((model.mean / picture.mean - 1) * 100) : 0;
  const spread =
    picture.sd > 0 ? Math.round((model.sd / picture.sd - 1) * 100) : 0;
  const word = (v: number, up: string, down: string) =>
    v === 0 ? `0 % ${up}` : `${Math.abs(v)} % ${v > 0 ? up : down}`;
  return {
    name,
    view,
    picture,
    model,
    lighter_pct: lighter,
    spread_pct: spread,
    text: `fit ${name} in ${view}: ours is ${word(lighter, "lighter", "darker")} and ${word(spread, "livelier", "flatter")} (spread) than the picture; picture ${side(picture)}; ours ${side(model)}`,
  };
}
