// Designed sections: a section stated by a few numbers instead of sampled from a trace. Half a
// section (top on the middle line, round the +x side, to the bottom on the middle line; u across
// and v up, both 0..1 of the station's half width and height) is: a flat top out to `top`, a
// superellipse corner (exponent `n`: 2 round, 4 a soft box, 8 nearly square) down to the widest
// point at height `shoulder`, a flat side `side` high there, a second corner (`n_bottom`) and a
// flat bottom (`belly`) back to the middle. Key stations along the body hold their numbers; between
// them every number is blended by a monotone cubic, so one key changed changes the body smoothly.
// Numbers can be proposed from a traced front or rear section (fitted to it, with the distance).

type V2 = [number, number];

export interface DesignParams {
  /** Height of the widest point, fraction of the height (0.1..0.9). */
  shoulder: number;
  /** Half width of the flat top, fraction of the half width. */
  top: number;
  /** Half width of the flat bottom, fraction of the half width. */
  belly: number;
  /** Corner sharpness above the shoulder: 2 round, 4 soft box, 8 nearly square. */
  n: number;
  /** Corner sharpness below the shoulder (default n). */
  n_bottom: number;
  /** Height of the flat side at the shoulder, fraction of the height. */
  side: number;
}

export interface DesignKey extends Partial<DesignParams> {
  /** Station along the body: metres, or "front" (the nose end) or "rear" (the tail end). */
  at: number | "front" | "rear";
  /** A section traced in the front or rear view: its numbers are proposed from it (stated ones win). */
  ref?: string;
  picture?: string;
}

export const DESIGN_DEFAULT: DesignParams = {
  shoulder: 0.55,
  top: 0.3,
  belly: 0.25,
  n: 2.5,
  n_bottom: 2.5,
  side: 0.02,
};

const BOUNDS: Record<keyof DesignParams, [number, number]> = {
  shoulder: [0.1, 0.9],
  top: [0.02, 0.9],
  belly: [0.02, 0.9],
  n: [1.2, 10],
  n_bottom: [1.2, 10],
  side: [0.02, 0.8],
};

const KEYS = Object.keys(BOUNDS) as (keyof DesignParams)[];

export function clampParams(p: Partial<DesignParams>): DesignParams {
  const out = { ...DESIGN_DEFAULT, ...p };
  if (p.n !== undefined && p.n_bottom === undefined) out.n_bottom = p.n;
  for (const k of KEYS)
    out[k] = Math.min(BOUNDS[k][1], Math.max(BOUNDS[k][0], out[k]));
  out.side = Math.min(
    out.side,
    2 * Math.min(out.shoulder, 1 - out.shoulder) - 0.02,
  );
  out.side = Math.max(0.02, out.side);
  return out;
}

/** Corner points per superellipse quadrant (each end excluded). */
const STEPS = 5;

/** Half a designed section, normalised (see the module comment); fixed point names. */
export function designedHalf(p0: Partial<DesignParams>): {
  pts: V2[];
  names: string[];
} {
  const p = clampParams(p0);
  const hi = p.shoulder + p.side / 2;
  const lo = p.shoulder - p.side / 2;
  const pts: V2[] = [];
  const names: string[] = [];
  const add = (q: V2, n: string) => {
    pts.push(q);
    names.push(n);
  };
  const pw = (c: number, e: number) => Math.pow(Math.max(0, c), 2 / e);
  add([0, 1], "top");
  add([p.top, 1], "top_flat");
  for (let k = 1; k <= STEPS; k++) {
    const th = (Math.PI / 2) * (1 - k / (STEPS + 1));
    add(
      [
        p.top + (1 - p.top) * pw(Math.cos(th), p.n),
        hi + (1 - hi) * pw(Math.sin(th), p.n),
      ],
      `upper${k}`,
    );
  }
  add([1, hi], "shoulder_top");
  add([1, lo], "shoulder_low");
  for (let k = 1; k <= STEPS; k++) {
    const th = (Math.PI / 2) * (k / (STEPS + 1));
    add(
      [
        p.belly + (1 - p.belly) * pw(Math.cos(th), p.n_bottom),
        lo - lo * pw(Math.sin(th), p.n_bottom),
      ],
      `lower${k}`,
    );
  }
  add([p.belly, 0], "belly");
  add([0, 0], "keel");
  return { pts, names };
}

function polyDist(p: V2, line: V2[]): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const e: V2 = [b[0] - a[0], b[1] - a[1]];
    const L2 = e[0] * e[0] + e[1] * e[1] || 1;
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / L2),
    );
    best = Math.min(
      best,
      Math.hypot(p[0] - a[0] - t * e[0], p[1] - a[1] - t * e[1]),
    );
  }
  return best;
}

function densify(line: V2[], step: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const n = Math.max(
      1,
      Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step),
    );
    for (let k = 0; k < n; k++)
      out.push([
        a[0] + ((b[0] - a[0]) * k) / n,
        a[1] + ((b[1] - a[1]) * k) / n,
      ]);
  }
  out.push(line[line.length - 1]);
  return out;
}

/** Distances between a traced half and a designed one, both ways, in the normalised units. */
export function halfDistance(
  traced: V2[],
  design: V2[],
  scale: V2 = [1, 1],
): { median: number; max: number; at: V2 } {
  const s = (q: V2): V2 => [q[0] * scale[0], q[1] * scale[1]];
  const T = densify(traced.map(s), 0.01 * Math.max(scale[0], scale[1]));
  const D = densify(design.map(s), 0.01 * Math.max(scale[0], scale[1]));
  const ds: number[] = [];
  let max = 0;
  let at: V2 = T[0];
  for (const q of T) {
    const d = polyDist(q, D);
    ds.push(d);
    if (d > max) {
      max = d;
      at = q;
    }
  }
  for (const q of D) {
    const d = polyDist(q, T);
    ds.push(d);
    if (d > max) {
      max = d;
      at = q;
    }
  }
  ds.sort((a, b) => a - b);
  return { median: ds[Math.floor(ds.length / 2)], max, at };
}

/**
 * The numbers whose designed half lies closest to a traced half (normalised as fromviews.ts
 * makes it): a coordinate search from the defaults, stated numbers held. `aspect`: the station's
 * half width over its height, so distances are measured square.
 */
export function proposeParams(
  traced: V2[],
  held: Partial<DesignParams> = {},
  aspect = 1,
): { params: DesignParams; median: number; max: number } {
  const scale: V2 = [aspect, 1];
  let p = clampParams(held);
  const cost = (q: DesignParams) => {
    const d = halfDistance(traced, designedHalf(q).pts, scale);
    return d.median + 0.25 * d.max;
  };
  let best = cost(p);
  const free = KEYS.filter((k) => held[k] === undefined);
  const step: Record<string, number> = {
    shoulder: 0.1,
    top: 0.1,
    belly: 0.1,
    n: 1,
    n_bottom: 1,
    side: 0.1,
  };
  for (let round = 0; round < 6; round++) {
    let improved = true;
    for (let it = 0; it < 8 && improved; it++) {
      improved = false;
      for (const k of free)
        for (const sgn of [1, -1]) {
          const q = clampParams({ ...p, [k]: p[k] + sgn * step[k] });
          const c = cost(q);
          if (c < best - 1e-6) {
            best = c;
            p = q;
            improved = true;
          }
        }
    }
    for (const k of KEYS) step[k] /= 2;
  }
  const d = halfDistance(traced, designedHalf(p).pts, scale);
  return { params: p, median: d.median, max: d.max };
}

/** Monotone cubic interpolation (Fritsch-Carlson) of one number over sorted stations. */
function monotone(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  if (n === 1 || x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++)
    d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i] || 1));
  const m: number[] = [d[0]];
  for (let i = 1; i < n - 1; i++)
    m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  let i = 0;
  while (i < n - 2 && x > xs[i + 1]) i++;
  const hh = xs[i + 1] - xs[i];
  const t = (x - xs[i]) / hh;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * ys[i] +
    (t3 - 2 * t2 + t) * hh * m[i] +
    (-2 * t3 + 3 * t2) * ys[i + 1] +
    (t3 - t2) * hh * m[i + 1]
  );
}

/** The numbers at z from key stations (sorted by z), each blended by a monotone cubic. */
export function paramsAt(
  keys: { z: number; p: DesignParams }[],
  z: number,
): DesignParams {
  const xs = keys.map((k) => k.z);
  const out = {} as DesignParams;
  for (const k of KEYS)
    out[k] = monotone(
      xs,
      keys.map((q) => q.p[k]),
      z,
    );
  return clampParams(out);
}

export const describeParams = (p: DesignParams): string =>
  `shoulder ${p.shoulder.toFixed(2)}, top ${p.top.toFixed(2)}, belly ${p.belly.toFixed(2)}, n ${p.n.toFixed(1)}, n_bottom ${p.n_bottom.toFixed(1)}, side ${p.side.toFixed(2)}`;
