// Ground, rock and made surfaces as built layers, from statements: a trodden path (compacted lanes,
// loose crumbly edges, embedded stones, roots that taper, fork and swell out of the soil, footprint
// hollows), rock (bedding ledges, fracture facets, joints with chipped edges, crystal grain), lichen
// crusts (clustered lobed rosettes), fired clay (fine irregular throwing rings, a slip band, soft
// soot, chips) and hide (hair laid in a direction with whorls, or scraped skin with pores, wrinkles,
// stitched seams, darker edges). Everything repeats on the tile.
import {
  blurWrap,
  clamp01,
  hash01,
  lattice,
  noiseField,
  ramp,
  rng,
  smooth,
  wrapd,
  wrapi,
  type TileField,
  type V2,
} from "./field.ts";
import {
  combine,
  fmm,
  newProposal,
  num,
  range,
  registerKind,
  stops,
  type Proposal,
} from "./doc.ts";
import { cellsAt } from "./patterns.ts";

type O = Record<string, unknown>;
type C3 = [number, number, number];
const obj = (v: unknown): O => (v && typeof v === "object" ? (v as O) : {});
const mmr = (v: unknown, def: V2, what: string): V2 =>
  range(v, def, what).map((x) => x / 1000) as V2;
const pair = (v: unknown, def: V2, what: string): V2 => {
  const r = typeof v === "number" ? [v, v] : v === undefined ? def : v;
  if (
    !Array.isArray(r) ||
    r.length !== 2 ||
    !r.every((x) => typeof x === "number" && x > 0)
  )
    throw new Error(
      `${what} must be mm above 0: one number or [along, across]`,
    );
  return [r[0] / 1000, r[1] / 1000];
};
const mix = (a: C3, b: C3, t: number): C3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** Visit the texels within `reach` metres of (cx, cy), wrapped: fn(dx, dy, index) with offsets in metres. */
export function around(
  f: TileField,
  cx: number,
  cy: number,
  reach: number,
  fn: (dx: number, dy: number, i: number) => void,
) {
  const x0 = Math.floor((cx - reach) / f.tx),
    x1 = Math.ceil((cx + reach) / f.tx);
  const y0 = Math.floor((cy - reach) / f.ty),
    y1 = Math.ceil((cy + reach) / f.ty);
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5) * f.ty - cy;
    const row = wrapi(y, f.h) * f.w;
    for (let x = x0; x <= x1; x++)
      fn((x + 0.5) * f.tx - cx, dy, row + wrapi(x, f.w));
  }
}

/** How many from `count` or `density` (per square metre) over the tile. */
const howMany = (l: O, def: number, area: number, what: string) =>
  Math.round(
    l.count !== undefined
      ? num(l.count, 0, `${what} count`, 0, 200000)
      : num(l.density, def, `${what} density`, 0, 1e6) * area,
  );

// ---------------------------------------------------------------- lichen

/**
 * Lichen crusts: clusters of lobed rosettes, each a flat crust with a pale growing rim, a darker
 * older middle and small fruiting dots; rosettes of a cluster touch and merge.
 */
export function lichenField(
  f: TileField,
  o: {
    size: V2;
    clusters: number;
    per: V2;
    spread: number;
    lobes: number;
    thick: number;
    seed: number;
    mask: Float32Array | null;
  },
) {
  const n = f.w * f.h;
  const cover = new Float32Array(n),
    tone = new Float32Array(n),
    hgt = new Float32Array(n);
  const R = rng(o.seed);
  const texel = Math.max(f.tx, f.ty);
  let count = 0;
  for (let c = 0; c < o.clusters; c++) {
    const cx = R() * f.size[0],
      cy = R() * f.size[1];
    if (o.mask) {
      const mi =
        wrapi(Math.floor(cy / f.ty), f.h) * f.w +
        wrapi(Math.floor(cx / f.tx), f.w);
      if (R() > o.mask[mi]) continue;
    }
    const k = Math.round(o.per[0] + (o.per[1] - o.per[0]) * R());
    for (let j = 0; j < k; j++) {
      const a = R() * Math.PI * 2,
        d = o.spread * Math.sqrt(R());
      const rx = cx + Math.cos(a) * d,
        ry = cy + Math.sin(a) * d;
      const rad = (o.size[0] + (o.size[1] - o.size[0]) * R() * R()) / 2;
      const ph = R() * 6.3,
        ph2 = R() * 6.3;
      const lob = o.lobes + Math.floor(R() * 4);
      const age = R();
      count++;
      around(f, rx, ry, rad * 1.35, (dx, dy, i) => {
        const r = Math.hypot(dx, dy);
        const th = Math.atan2(dy, dx);
        // lobed edge: rounded scallops plus a slower wobble
        const lobe = Math.pow(Math.abs(Math.cos((lob * th) / 2 + ph)), 0.6);
        const edge = rad * (0.78 + 0.17 * lobe + 0.08 * Math.sin(3 * th + ph2));
        const inside = 1 - smooth(edge - texel * 0.8, edge + texel * 0.8, r);
        if (inside <= 0) return;
        const q = r / edge;
        // pale rim, darker middle with fruiting dots
        const rim = smooth(0.7, 0.95, q);
        const dots =
          q < 0.65 &&
          hash01(
            Math.floor(dx / (texel * 2.2)),
            Math.floor(dy / (texel * 2.2)),
            j,
            o.seed,
          ) > 0.86
            ? 1
            : 0;
        const tn = clamp01(
          0.35 + 0.45 * rim - 0.25 * age * (1 - q) - 0.3 * dots,
        );
        if (inside >= cover[i]) tone[i] = tn;
        cover[i] = Math.max(cover[i], inside);
        hgt[i] = Math.max(
          hgt[i],
          o.thick * inside * (0.7 + 0.3 * (1 - q * q)) + o.thick * 0.6 * dots,
        );
      });
    }
  }
  return { cover, tone, hgt, count };
}

registerKind(
  "lichen",
  (f, l, ctx) => {
    const what = `lichen "${l.id}"`;
    const area = f.size[0] * f.size[1];
    const size = mmr(l.size_mm, [8, 40], `${what} size_mm`);
    const clusters = howMany(l, 40, area, what);
    const per = range(l.per_cluster, [2, 7], `${what} per_cluster`);
    const spread = num(l.spread_mm, 30, `${what} spread_mm`, 0, 2000) / 1000;
    const lf = lichenField(f, {
      size,
      clusters,
      per,
      spread,
      lobes: Math.round(num(l.lobes, 7, `${what} lobes`, 3, 30)),
      thick: num(l.thickness_mm, 0.4, `${what} thickness_mm`, 0, 20) / 1000,
      seed: ctx.seed,
      mask: ctx.mask,
    });
    const st = stops(l.colours ?? ["#6e7458", "#9a9c80", "#c4c2a4"], what);
    const rough = range(l.roughness, [0.9, 0.98], `${what} roughness`);
    const p = newProposal(f);
    for (let i = 0; i < f.w * f.h; i++) {
      p.colour.set(ramp(st, lf.tone[i]), i * 3);
      p.height[i] = lf.hgt[i];
      p.rough[i] = rough[0] + (rough[1] - rough[0]) * lf.tone[i];
      p.cover[i] = lf.cover[i];
    }
    const cover = combine(f, p, "add", l.opacity ?? 1, null);
    return {
      line: `${lf.count} rosettes ${fmm(size[0])} to ${fmm(size[1])} in ${clusters} clusters (${per[0]} to ${per[1]} each), lobed, pale rims, darker middles`,
      cover,
    };
  },
  `{ id: "lichen", kind: "lichen", size_mm: [8, 40], density: 20, per_cluster: [2, 7], colours: ["#6e7458", "#9a9c80", "#c4c2a4"] }`,
);

// ---------------------------------------------------------------- path

interface Seg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  w0: number;
  w1: number;
  e0: number;
  e1: number;
}

/**
 * A root as segments: a wandering polyline that tapers from `w` at its thick end, with forks;
 * `emerge` along it (0 buried, 1 standing out) so it swells out of the soil and dives back.
 */
function rootSegs(
  R: () => number,
  x: number,
  y: number,
  dir: number,
  len: number,
  w: number,
  depthLeft: number,
  out: Seg[],
) {
  const steps = Math.max(4, Math.round(len / 0.04));
  const dl = len / steps;
  let a = dir,
    px = x,
    py = y;
  const ph = R() * 6.3,
    ph2 = R() * 6.3;
  const emerge = (t: number) =>
    clamp01(
      smooth(0, 0.15, t) * (0.65 + 0.35 * Math.sin(t * 9 + ph)) +
        0.25 * Math.sin(t * 4 + ph2),
    );
  for (let s = 0; s < steps; s++) {
    a += (R() - 0.5) * 0.35;
    const t0 = s / steps,
      t1 = (s + 1) / steps;
    const nx = px + Math.cos(a) * dl,
      ny = py + Math.sin(a) * dl;
    const wt = (t: number) => w * (1 - 0.85 * t);
    out.push({
      x0: px,
      y0: py,
      x1: nx,
      y1: ny,
      w0: wt(t0),
      w1: wt(t1),
      e0: emerge(t0) * (1 - smooth(0.8, 1, t0)),
      e1: emerge(t1) * (1 - smooth(0.8, 1, t1)),
    });
    if (depthLeft > 0 && s > 1 && s < steps - 3 && R() < 1.6 / steps) {
      const side = R() < 0.5 ? -1 : 1;
      rootSegs(
        R,
        nx,
        ny,
        a + side * (0.5 + 0.6 * R()),
        len * (1 - t1) * (0.5 + 0.4 * R()),
        wt(t1) * 0.6,
        depthLeft - 1,
        out,
      );
    }
    px = nx;
    py = ny;
  }
}

registerKind(
  "path",
  (f, l, ctx) => {
    const what = `path "${l.id}"`;
    const [SX, SY] = f.size;
    const area = SX * SY;
    const n = f.w * f.h;
    const R = rng(ctx.seed + 1);
    const texel = Math.max(f.tx, f.ty);
    const soil = stops(l.colours ?? ["#3e2e22", "#52402e", "#6a5440"], what);
    const packed = stops(l.packed_colours ?? ["#4a3a2c", "#5c4a38"], what);
    // compacted lanes: long patches along x (or a stated band)
    const lanes = obj(l.lanes);
    const laneW =
      num(lanes.width_mm, 700, `${what} lanes.width_mm`, 50, 20000) / 1000;
    const laneShare = num(lanes.share, 0.5, `${what} lanes.share`, 0, 1);
    const laneN = noiseField(
      f,
      lattice(f.size, laneW * 4, laneW, 0),
      ctx.seed + 3,
      3,
    );
    const worn = new Float32Array(n);
    // the noise is about 0.5 +- 0.15: a threshold that leaves about `share` above it
    const th = 0.5 + (0.5 - laneShare) * 0.4;
    for (let i = 0; i < n; i++)
      worn[i] = smooth(th - 0.06, th + 0.06, 0.5 + 0.5 * laneN[i]);
    // relief: gentle undulation; crumbs and clods where loose
    const relief = num(l.relief_mm, 12, `${what} relief_mm`, 0, 500) / 1000;
    const clodMm = num(l.clod_mm, 30, `${what} clod_mm`, 2, 500) / 1000;
    const big = noiseField(f, lattice(f.size, 0.5, 0.5, 0), ctx.seed + 5, 3);
    const clods = noiseField(
      f,
      lattice(f.size, clodMm, clodMm, 0),
      ctx.seed + 7,
      3,
    );
    const crumbs = noiseField(
      f,
      lattice(f.size, clodMm / 4, clodMm / 4, 0),
      ctx.seed + 9,
      2,
    );
    const tint = noiseField(f, lattice(f.size, 0.3, 0.3, 0), ctx.seed + 11, 3);
    const p = newProposal(f);
    for (let i = 0; i < n; i++) {
      const w = worn[i];
      const loose = 1 - w;
      const cl = Math.max(0, clods[i]) ** 1.5;
      const h =
        relief * 0.5 * big[i] +
        loose * (0.006 * cl + 0.0015 * crumbs[i]) +
        w * 0.0004 * crumbs[i] -
        w * 0.004;
      p.height[i] = h;
      const c0 = ramp(
        soil,
        clamp01(0.45 + 0.35 * tint[i] + loose * (0.35 * cl + 0.15 * crumbs[i])),
      );
      const c1 = ramp(packed, clamp01(0.5 + 0.4 * tint[i]));
      p.colour.set(mix(c0, c1, w * 0.85), i * 3);
      p.rough[i] = 0.92 - 0.2 * w;
      p.cover[i] = 1;
    }
    // footprint hollows in the lanes: shallow ovals along x, in loose pairs
    const fp = obj(l.footprints);
    const fpN = howMany(fp, l.footprints ? 6 : 0, area, `${what} footprints`);
    const fpS = pair(fp.size_mm, [270, 100], `${what} footprints.size_mm`);
    const fpD =
      num(fp.depth_mm, 6, `${what} footprints.depth_mm`, 0, 200) / 1000;
    let fpDone = 0;
    for (let k = 0; k < fpN * 4 && fpDone < fpN; k++) {
      const cx = R() * SX,
        cy = R() * SY;
      const wi =
        wrapi(Math.floor(cy / f.ty), f.h) * f.w +
        wrapi(Math.floor(cx / f.tx), f.w);
      if (worn[wi] < 0.5) continue;
      fpDone++;
      const a = (R() - 0.5) * 0.5 + (R() < 0.5 ? 0 : Math.PI);
      const L = fpS[0] * (0.85 + 0.3 * R()),
        W = fpS[1] * (0.85 + 0.3 * R());
      const ca = Math.cos(a),
        sa = Math.sin(a);
      around(f, cx, cy, L * 0.7, (dx, dy, i) => {
        const u = (dx * ca + dy * sa) / (L / 2),
          v = (-dx * sa + dy * ca) / (W / 2);
        // a heel and a ball: wider at the front
        const vv = v / (0.8 + 0.25 * u);
        // a soft-edged print, its outline broken by the soil (no drawn ring)
        const q =
          (u * u + vv * vv) * (1 + 0.25 * Math.sin(u * 5 + v * 3 + a * 7));
        if (q >= 1.8) return;
        const bowl = (1 - smooth(0.15, 1.2, q)) * (0.8 + 0.2 * Math.sin(u * 3));
        const rim = smooth(0.9, 1.25, q) * (1 - smooth(1.25, 1.8, q));
        p.height[i] += -fpD * bowl + fpD * 0.1 * rim;
        p.rough[i] -= 0.08 * bowl;
        for (let j = 0; j < 3; j++) p.colour[i * 3 + j] *= 1 - 0.1 * bowl;
      });
    }
    // embedded stones: flat-topped, flush with the trodden soil, a dark gap round each
    const sto = obj(l.stones);
    const sN = howMany(sto, l.stones ? 4 : 0, area, `${what} stones`);
    const sS = mmr(sto.size_mm, [30, 140], `${what} stones.size_mm`);
    const sCol = stops(sto.colours ?? ["#5e5a52", "#77726a", "#8c867a"], what);
    for (let k = 0; k < sN; k++) {
      const cx = R() * SX,
        cy = R() * SY;
      const r0 = (sS[0] + (sS[1] - sS[0]) * R() * R()) / 2;
      const el = 0.65 + 0.35 * R(),
        a = R() * Math.PI,
        ph = R() * 6.3,
        tn = R();
      const ca = Math.cos(a),
        sa = Math.sin(a);
      const proud = r0 * (0.08 + 0.17 * R());
      around(f, cx, cy, r0 * 1.4, (dx, dy, i) => {
        const u = dx * ca + dy * sa,
          v = (-dx * sa + dy * ca) / el;
        const th = Math.atan2(v, u);
        const rr =
          r0 *
          (0.85 +
            0.1 * Math.sin(3 * th + ph) +
            0.05 * Math.sin(7 * th + ph * 2));
        const d = Math.hypot(u, v);
        const inS = 1 - smooth(rr - texel, rr + texel, d);
        const gap =
          smooth(rr - texel, rr, d) *
          (1 - smooth(rr + texel, rr + texel * 3 + r0 * 0.06, d));
        if (inS <= 0 && gap <= 0) return;
        const top = proud * Math.sqrt(clamp01(1 - (d / rr) ** 2));
        const base = p.height[i];
        p.height[i] = base + (top - base * 0.6) * inS - 0.002 * gap;
        const c = ramp(sCol, clamp01(tn * 0.8 + 0.2 * (1 - d / rr)));
        for (let j = 0; j < 3; j++) {
          const v0 = p.colour[i * 3 + j];
          p.colour[i * 3 + j] = (v0 + (c[j] - v0) * inS) * (1 - 0.35 * gap);
        }
        p.rough[i] += (0.75 - p.rough[i]) * inS;
      });
    }
    // roots: tapering, forking, swelling out of the soil and diving back in
    const ro = obj(l.roots);
    const rN = howMany(ro, l.roots ? 0.4 : 0, area, `${what} roots`);
    const rLen = mmr(ro.length_mm, [600, 1500], `${what} roots.length_mm`);
    const rW = mmr(ro.width_mm, [30, 70], `${what} roots.width_mm`);
    const rCol = stops(ro.colours ?? ["#2e1e14", "#4a3020", "#6a4a32"], what);
    const segs: Seg[] = [];
    for (let k = 0; k < rN; k++)
      rootSegs(
        R,
        R() * SX,
        R() * SY,
        R() * Math.PI * 2,
        rLen[0] + (rLen[1] - rLen[0]) * R(),
        rW[0] + (rW[1] - rW[0]) * R(),
        2,
        segs,
      );
    const rootH = new Float32Array(n),
      rootK = new Float32Array(n),
      rootT = new Float32Array(n);
    for (const s of segs) {
      const mx = (s.x0 + s.x1) / 2,
        my = (s.y0 + s.y1) / 2;
      const len = Math.hypot(s.x1 - s.x0, s.y1 - s.y0) || 1e-6;
      const ux = (s.x1 - s.x0) / len,
        uy = (s.y1 - s.y0) / len;
      around(f, mx, my, len / 2 + Math.max(s.w0, s.w1) * 1.5, (dx, dy, i) => {
        const ax = dx + (mx - s.x0),
          ay = dy + (my - s.y0);
        const t = clamp01((ax * ux + ay * uy) / len);
        const px = ax - ux * t * len,
          py = ay - uy * t * len;
        const d = Math.hypot(px, py);
        const w = (s.w0 + (s.w1 - s.w0) * t) / 2;
        const e = s.e0 + (s.e1 - s.e0) * t;
        if (d > w * 1.6 || e <= 0.01) return;
        const q = d / Math.max(w, texel);
        // a round back standing out by `e` of its half width; a soil lip round it
        const back = q < 1 ? Math.sqrt(1 - q * q) : 0;
        const hh = w * 0.9 * e * back;
        if (hh > rootH[i]) {
          rootH[i] = hh;
          rootT[i] = clamp01(0.3 + 0.7 * back * e);
        }
        const k = (1 - smooth(0.85, 1.05, q)) * smooth(0.02, 0.2, e);
        rootK[i] = Math.max(rootK[i], k);
      });
    }
    for (let i = 0; i < n; i++) {
      const k = rootK[i];
      if (!(k > 0)) continue;
      p.height[i] = Math.max(
        p.height[i],
        p.height[i] * (1 - k) + rootH[i] - 0.002 * (1 - k),
      );
      // tops scuffed lighter where trodden
      const c = ramp(rCol, clamp01(rootT[i] * (0.5 + 0.5 * worn[i])));
      for (let j = 0; j < 3; j++) {
        const v0 = p.colour[i * 3 + j];
        p.colour[i * 3 + j] = v0 + (c[j] - v0) * k;
      }
      p.rough[i] += (0.7 - p.rough[i]) * k;
    }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    // its cover for later masks is the trodden part (leaves drift on the rest)
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = worn[i] * cover[i];
    return {
      line: `trodden earth: lanes ${fmm(laneW)} wide over ${Math.round(laneShare * 100)} % compacted (its cover for masks), loose clods ${fmm(clodMm)} at the sides; ${fpDone} footprint hollows ${fmm(fpD)} deep; ${sN} embedded stones ${fmm(sS[0])} to ${fmm(sS[1])}; ${rN} roots ${fmm(rW[0])} to ${fmm(rW[1])} thick tapering and forking (${segs.length} segments), swelling out of the soil`,
      cover: out,
    };
  },
  `{ id: "trail", kind: "path", lanes: { width_mm: 700, share: 0.5 }, footprints: { density: 4 }, stones: { density: 3 }, roots: { count: 3, width_mm: [30, 70] } }`,
);

// ---------------------------------------------------------------- rock

registerKind(
  "rock",
  (f, l, ctx) => {
    const what = `rock "${l.id}"`;
    const n = f.w * f.h;
    const texel = Math.max(f.tx, f.ty);
    const st = stops(l.colours ?? ["#5c5852", "#77736a", "#918c82"], what);
    const fresh = stops(l.fresh_colour ?? "#a8a296", what)[0];
    const relief = num(l.relief_mm, 30, `${what} relief_mm`, 0, 1000) / 1000;
    const rounded = num(l.rounded, 0.5, `${what} rounded`, 0, 1);
    // bedding: ledges across `bedding.angle`, each stratum its own recess and tone
    const bd = obj(l.bedding);
    const bedOn = l.bedding !== undefined && l.bedding !== false;
    const bedT =
      num(bd.thickness_mm, 120, `${what} bedding.thickness_mm`, 5, 5000) / 1000;
    const bedStep =
      num(bd.step_mm, 8, `${what} bedding.step_mm`, 0, 500) / 1000;
    const Lb = lattice(
      f.size,
      bedT * 30,
      bedT,
      num(bd.angle, 8, `${what} bedding.angle`),
    );
    // fracture facets: flat planes at tilts, meeting in sharp creases
    const fa = obj(l.facets);
    const [fA, fC] = pair(fa.size_mm, [260, 200], `${what} facets.size_mm`);
    const fDepth =
      num(fa.depth_mm, 18, `${what} facets.depth_mm`, 0, 500) / 1000;
    const Lf = lattice(
      f.size,
      fA,
      fC,
      num(fa.angle, 0, `${what} facets.angle`),
    );
    // joints: deep cracks between blocks, with chipped edges
    const jo = obj(l.joints);
    const jSize = pair(jo.size_mm, [700, 500], `${what} joints.size_mm`);
    const jW = Math.max(
      num(jo.width_mm, 6, `${what} joints.width_mm`, 0, 200) / 1000,
      2 * texel,
    );
    const jD = num(jo.depth_mm, 20, `${what} joints.depth_mm`, 0, 500) / 1000;
    const chip = num(jo.chips_mm, 25, `${what} joints.chips_mm`, 0, 500) / 1000;
    const Lj = lattice(
      f.size,
      jSize[0],
      jSize[1],
      num(jo.angle, 25, `${what} joints.angle`),
    );
    const Lc = lattice(
      f.size,
      Math.max(chip, 4 * texel),
      Math.max(chip, 4 * texel),
      0,
    );
    const warp = noiseField(
      f,
      lattice(f.size, jSize[0] / 2, jSize[0] / 2, 0),
      ctx.seed + 3,
      2,
    );
    const bigN = noiseField(
      f,
      lattice(
        f.size,
        Math.min(f.size[0], f.size[1]) / 3,
        Math.min(f.size[0], f.size[1]) / 3,
        0,
      ),
      ctx.seed + 5,
      3,
    );
    const toneN = noiseField(f, lattice(f.size, 0.2, 0.2, 0), ctx.seed + 7, 4);
    const bedW = noiseField(
      f,
      lattice(f.size, bedT * 12, bedT * 3, Lb.angleHeld),
      ctx.seed + 9,
      2,
    );
    const grain = num(l.grain_mm, 1.5, `${what} grain_mm`, 0.1, 50) / 1000;
    const p = newProposal(f);
    const joint = new Float32Array(n);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const fx = (x + 0.5) / f.w,
          fy = (y + 0.5) / f.h;
        // facets: the lowest of the planes near here (a plane through each seed, tilted)
        const u = Lf.a * fx + Lf.b * fy,
          v = Lf.c * fx + Lf.d * fy;
        const ci = Math.floor(u),
          cj = Math.floor(v);
        let low = Infinity,
          fid = 0;
        for (let dj = -1; dj <= 1; dj++)
          for (let di = -1; di <= 1; di++) {
            const ii = ci + di,
              jj = cj + dj;
            const wi = wrapi(ii, Lf.pu),
              wj = wrapi(jj, Lf.pv);
            const mu = ii + 0.5 + (hash01(wi, wj, 1, ctx.seed) - 0.5) * 0.8,
              mv = jj + 0.5 + (hash01(wi, wj, 2, ctx.seed) - 0.5) * 0.8;
            const a = hash01(wi, wj, 3, ctx.seed) * Math.PI * 2;
            const du = u - mu,
              dv = v - mv;
            const pl =
              (Math.cos(a) * du + Math.sin(a) * dv) * 0.5 + Math.hypot(du, dv);
            if (pl < low) {
              low = pl;
              fid = hash01(wi, wj, 4, ctx.seed);
            }
          }
        // soften the creases toward rounded (water-worn) stone
        const facet = -fDepth * (low - (1 - rounded) * 0) * (1 - 0.6 * rounded);
        let h = relief * 0.5 * bigN[i] + facet;
        let t = clamp01(0.5 + 0.35 * toneN[i] + 0.25 * (fid - 0.5));
        // bedding ledges
        if (bedOn) {
          const s = Lb.a * fx + Lb.b * fy + 0.6 * bedW[i];
          const k = Math.floor(s);
          const fr = s - k;
          const kw = wrapi(k, Lb.pu);
          const rec = hash01(kw, 0, 5, ctx.seed);
          // the riser: a short slope at the stratum's top edge
          const riser = smooth(0, 0.12, fr);
          h -=
            bedStep * rec * riser +
            bedStep *
              0.5 *
              (1 - riser) *
              hash01(wrapi(k - 1, Lb.pu), 0, 5, ctx.seed);
          t = clamp01(t + 0.25 * (hash01(kw, 0, 6, ctx.seed) - 0.5));
        }
        // joints: deep thin cracks between blocks, edges chipped back
        const c = cellsAt(
          Lj,
          f.size,
          fx + 0.04 * warp[i],
          fy - 0.04 * warp[i],
          ctx.seed + 11,
          0.9,
        );
        const jv = 1 - smooth(0, jW / 2 + texel, c.border);
        let chipK = 0;
        if (chip > 0 && c.border < chip * 1.6) {
          const cc = cellsAt(Lc, f.size, fx, fy, ctx.seed + 13, 1, 1);
          const sc = (cc.id & 0xffff) / 65535;
          if (sc < 0.55) {
            const reach = chip * (0.6 + 0.8 * sc);
            chipK =
              (1 - smooth(reach * 0.6, reach, c.border)) *
              (1 - smooth(0.25, 0.6, cc.f1));
          }
        }
        h -= jD * jv * jv + 0.4 * chip * chipK * (1 - jv);
        joint[i] = jv;
        // crystal grain: fine speckle
        const gx = Math.floor((x * f.tx) / grain),
          gy = Math.floor((y * f.ty) / grain);
        const sp = hash01(gx, gy, 7, ctx.seed) - 0.5;
        let col = ramp(st, t);
        col = col.map((v2) => v2 * (1 + 0.16 * sp)) as C3;
        col = mix(col, fresh, 0.6 * chipK);
        col = col.map((v2) => v2 * (1 - 0.6 * jv)) as C3;
        p.colour.set(col, i * 3);
        p.height[i] = h + 0.0002 * sp;
        p.rough[i] = clamp01(0.82 + 0.08 * jv - 0.06 * chipK + 0.04 * sp);
        p.cover[i] = 1;
      }
    // cavities a little darker (dirt and shade held in the low places)
    const bl = blurWrap(p.height, f.w, f.h, 0.03 / f.tx, 0.03 / f.ty);
    for (let i = 0; i < n; i++) {
      const cav = clamp01((bl[i] - p.height[i]) / 0.006);
      for (let j = 0; j < 3; j++) p.colour[i * 3 + j] *= 1 - 0.25 * cav;
    }
    combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `rock: facets ${fmm(Lf.heldAlong)} by ${fmm(Lf.heldAcross)}, ${fmm(fDepth)} deep, rounded ${rounded}${bedOn ? `; bedding ledges every ${fmm(Lb.heldAcross)}, steps ${fmm(bedStep)}` : ""}; joints about ${fmm(Lj.heldAlong)} apart, ${fmm(jW)} wide, ${fmm(jD)} deep, chipped ${fmm(chip)} back; grain ${fmm(grain)}; its cover for masks is the joints`,
      cover: joint,
    };
  },
  `{ id: "rock", kind: "rock", relief_mm: 30, facets: { size_mm: [260, 200], depth_mm: 18 }, bedding: { thickness_mm: 120, step_mm: 8 }, joints: { size_mm: [700, 500], width_mm: 6, depth_mm: 20, chips_mm: 25 } }`,
);

// ---------------------------------------------------------------- clay

registerKind(
  "clay",
  (f, l, ctx) => {
    const what = `clay "${l.id}"`;
    const [SX, SY] = f.size;
    const texel = Math.max(f.tx, f.ty);
    const st = stops(l.colours ?? ["#9a5634", "#ae6a42", "#c08050"], what);
    const ri = obj(l.rings);
    const pitch =
      num(ri.pitch_mm, 6, `${what} rings.pitch_mm`, 0.5, 200) / 1000;
    const rD = num(ri.depth_mm, 0.25, `${what} rings.depth_mm`, 0, 20) / 1000;
    const irr = num(ri.irregular, 0.5, `${what} rings.irregular`, 0, 1);
    // rings run along x (round the pot); a whole number down the tile
    const N = Math.max(1, Math.round(SY / pitch));
    const wav = noiseField(
      f,
      lattice(f.size, SX / 2, pitch * 6, 0),
      ctx.seed + 3,
      3,
    );
    const amp = noiseField(
      f,
      lattice(f.size, SX / 3, pitch * 3, 0),
      ctx.seed + 5,
      2,
    );
    const mott = noiseField(f, lattice(f.size, 0.08, 0.08, 0), ctx.seed + 7, 4);
    const sl = obj(l.slip);
    const slipOn = l.slip !== undefined;
    const slipC = stops(sl.colour ?? "#6a3420", what)[0];
    const sFrom = num(sl.from, 0.35, `${what} slip.from`, 0, 1) * SY,
      sTo = num(sl.to, 0.6, `${what} slip.to`, 0, 1) * SY;
    const sEdge = noiseField(
      f,
      lattice(f.size, 0.06, 0.06, 0),
      ctx.seed + 9,
      3,
    );
    const brush = noiseField(
      f,
      lattice(f.size, 0.25, 0.004, 0),
      ctx.seed + 11,
      2,
    );
    const so = obj(l.soot);
    const sootOn = l.soot !== undefined;
    const sAt = num(so.at, 0.9, `${what} soot.at`, 0, 1) * SY;
    const sW = num(so.width, 0.3, `${what} soot.width`, 0.01, 1) * SY;
    const sK = num(so.strength, 0.6, `${what} soot.strength`, 0, 1);
    const sootC = stops(so.colour ?? "#2a2220", what)[0];
    const p = newProposal(f);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const py = (y + 0.5) * f.ty;
        // irregular rings: the spacing and the line wobble, the depth changes round the pot
        const u = (py / SY) * N + irr * 0.6 * wav[i];
        const fr = u - Math.floor(u);
        // a finger drag: a steep side and a long side
        const prof = fr < 0.3 ? fr / 0.3 : (1 - fr) / 0.7;
        const a =
          rD *
          (0.5 + 0.5 * clamp01(0.5 + amp[i])) *
          (0.6 + 0.4 * hash01(wrapi(Math.floor(u), N), 0, 2, ctx.seed));
        let h = -a * (1 - prof * prof * (3 - 2 * prof));
        let col = ramp(st, clamp01(0.5 + 0.45 * mott[i]));
        // grog: tiny light and dark specks
        const gs = hash01(x, y, 3, ctx.seed);
        if (gs > 0.985) col = col.map((v) => v * 1.25) as C3;
        else if (gs < 0.01) col = col.map((v) => v * 0.7) as C3;
        let rough = 0.85;
        if (slipOn) {
          const e = 0.012 * sEdge[i];
          const inS =
            smooth(sFrom - texel * 2, sFrom + texel * 2, py + e * 1.5) *
            (1 - smooth(sTo - texel * 2, sTo + texel * 2, py - e * 2.5));
          if (inS > 0) {
            const sc = slipC.map((v) => v * (0.92 + 0.12 * brush[i])) as C3;
            col = mix(col, sc, 0.9 * inS);
            rough -= 0.15 * inS;
            h += 0.0002 * inS;
          }
        }
        if (sootOn) {
          const d = Math.abs(wrapd(py - sAt, SY));
          const k =
            sK * (1 - smooth(0, sW / 2, d)) * clamp01(0.6 + 0.6 * mott[i]);
          col = mix(col, sootC, k);
          rough += 0.05 * k;
        }
        p.colour.set(col, i * 3);
        p.height[i] = h;
        p.rough[i] = clamp01(rough + 0.03 * (gs - 0.5));
        p.cover[i] = 1;
      }
    // chips: small shallow pits with a sharp rim, the body colour lighter inside
    const chN = Math.round(num(l.chips, 3, `${what} chips`, 0, 500));
    const R = rng(ctx.seed + 13);
    const body = stops(l.body_colour ?? "#c89068", what)[0];
    for (let k = 0; k < chN; k++) {
      const cx = R() * SX,
        cy = R() * SY,
        r0 = 0.004 + 0.012 * R(),
        ph = R() * 6.3;
      around(f, cx, cy, r0 * 1.3, (dx, dy, i) => {
        const th = Math.atan2(dy, dx);
        const rr = r0 * (0.8 + 0.2 * Math.sin(5 * th + ph));
        const d = Math.hypot(dx, dy);
        const k2 = 1 - smooth(rr - texel, rr, d);
        if (k2 <= 0) return;
        p.height[i] -= 0.0008 * k2 * (0.6 + 0.4 * (1 - d / rr));
        const v = p.colour.subarray(i * 3, i * 3 + 3);
        const c = mix([v[0], v[1], v[2]], body, k2);
        p.colour.set(c, i * 3);
        p.rough[i] += (0.92 - p.rough[i]) * k2;
      });
    }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `fired clay: ${N} throwing rings down the tile (${fmm(SY / N)} apart, irregular ${irr}), ${fmm(rD)} deep${slipOn ? `; slip from ${fmm(sFrom)} to ${fmm(sTo)}, brushed` : ""}${sootOn ? `; soot graded about ${fmm(sAt)}, ${fmm(sW)} wide` : ""}; ${chN} chips`,
      cover,
    };
  },
  `{ id: "pot", kind: "clay", rings: { pitch_mm: 6, depth_mm: 0.25 }, slip: { from: 0.35, to: 0.6, colour: "#6a3420" }, soot: { at: 0.9, width: 0.3 }, chips: 3 }`,
);

// ---------------------------------------------------------------- hide

registerKind(
  "hide",
  (f, l, ctx) => {
    const what = `hide "${l.id}"`;
    const n = f.w * f.h;
    const [SX, SY] = f.size;
    const texel = Math.max(f.tx, f.ty);
    const surface = (l.surface ?? "scraped") as string;
    if (surface !== "scraped" && surface !== "hair")
      throw new Error(`${what}: surface must be "scraped" or "hair"`);
    const st = stops(l.colours ?? ["#9c7e58", "#bca07a", "#d4bc96"], what);
    const edgeC = stops(l.edge_colour ?? "#6e5236", what)[0];
    const mott = noiseField(f, lattice(f.size, 0.25, 0.25, 0), ctx.seed + 3, 4);
    const mott2 = noiseField(
      f,
      lattice(f.size, 0.05, 0.05, 0),
      ctx.seed + 4,
      2,
    );
    const p = newProposal(f);
    for (let i = 0; i < n; i++) {
      p.colour.set(
        ramp(st, clamp01(0.5 + 0.4 * mott[i] + 0.15 * mott2[i])),
        i * 3,
      );
      p.rough[i] = 0.82;
      p.cover[i] = 1;
    }
    // wrinkles: soft creases along a few directions (ridged noise), shallow
    const wr = obj(l.wrinkles);
    const wD = num(wr.depth_mm, 1.2, `${what} wrinkles.depth_mm`, 0, 50) / 1000;
    const wS = num(wr.size_mm, 120, `${what} wrinkles.size_mm`, 5, 5000) / 1000;
    const w1 = noiseField(f, lattice(f.size, wS * 3, wS, 20), ctx.seed + 5, 3);
    const w2 = noiseField(
      f,
      lattice(f.size, wS * 2, wS * 0.6, -40),
      ctx.seed + 6,
      2,
    );
    for (let i = 0; i < n; i++) {
      const c1 = 1 - Math.min(1, Math.abs(w1[i]) * 4),
        c2 = 1 - Math.min(1, Math.abs(w2[i]) * 5);
      const cr = c1 * c1 * 0.7 + c2 * c2 * 0.4;
      p.height[i] -= wD * cr;
      for (let j = 0; j < 3; j++) p.colour[i * 3 + j] *= 1 - 0.12 * cr;
    }
    let line = "";
    if (surface === "scraped") {
      // leather grain: a fine crease network, and pores
      const gr = num(l.grain_mm, 3, `${what} grain_mm`, 0.5, 100) / 1000;
      const Lg = lattice(f.size, gr, gr, 0);
      const pore = num(l.pores, 0.06, `${what} pores`, 0, 0.5);
      for (let y = 0; y < f.h; y++)
        for (let x = 0; x < f.w; x++) {
          const i = y * f.w + x;
          const c = cellsAt(
            Lg,
            f.size,
            (x + 0.5) / f.w,
            (y + 0.5) / f.h,
            ctx.seed + 7,
            0.9,
            1,
          );
          const g = 1 - smooth(0, Math.max(gr * 0.12, texel * 0.8), c.border);
          p.height[i] -= 0.00025 * g;
          const pr = hash01(x, y, 9, ctx.seed) < pore ? 1 : 0;
          p.height[i] -= 0.0002 * pr;
          for (let j = 0; j < 3; j++)
            p.colour[i * 3 + j] *= 1 - 0.08 * g - 0.12 * pr;
        }
      line = `scraped skin: grain creases ${fmm(Lg.heldAlong)} across, pores ${Math.round(pore * 100)} % of texels`;
    } else {
      // hair laid along a direction field with whorls, drawn as short strokes
      const hr = obj(l.hair);
      const hL = num(hr.length_mm, 30, `${what} hair.length_mm`, 2, 500) / 1000;
      const hW = Math.max(
        num(hr.width_mm, 3, `${what} hair.width_mm`, 0.3, 50) / 1000,
        texel * 1.2,
      );
      const base = (num(hr.angle, 90, `${what} hair.angle`) * Math.PI) / 180;
      const R = rng(ctx.seed + 11);
      const whorls = Array.from(
        { length: Math.round(num(hr.whorls, 2, `${what} hair.whorls`, 0, 50)) },
        () => ({
          x: R() * SX,
          y: R() * SY,
          r: 0.08 + 0.15 * R(),
          s: R() < 0.5 ? 1 : -1,
        }),
      );
      const dirAt = (x: number, y: number) => {
        let ax = Math.cos(base),
          ay = Math.sin(base);
        for (const w of whorls) {
          const dx = wrapd(x - w.x, SX),
            dy = wrapd(y - w.y, SY);
          const d = Math.hypot(dx, dy);
          const k = Math.exp(-((d / w.r) ** 2)) * 2.5;
          ax += (-dy / (d + 1e-6)) * w.s * k;
          ay += (dx / (d + 1e-6)) * w.s * k;
        }
        const l2 = Math.hypot(ax, ay) || 1;
        return [ax / l2, ay / l2];
      };
      const count = Math.round(((SX * SY) / (hL * hW)) * 1.6);
      const hairH = new Float32Array(n),
        hairT = new Float32Array(n);
      for (let k = 0; k < count; k++) {
        const cx = R() * SX,
          cy = R() * SY;
        const [dx0, dy0] = dirAt(cx, cy);
        const L = hL * (0.7 + 0.6 * R()),
          tn = R();
        around(f, cx, cy, L * 0.6, (dx, dy, i) => {
          const u = dx * dx0 + dy * dy0,
            v = -dx * dy0 + dy * dx0;
          const t = u / L + 0.5;
          if (t < 0 || t > 1) return;
          const w = hW * 0.5 * (1 - t * 0.7);
          if (Math.abs(v) > w) return;
          const hgt = 0.0012 * (1 - Math.abs(v) / w) * (0.3 + 0.7 * t);
          if (hgt + 0.0004 * tn > hairH[i]) {
            hairH[i] = hgt + 0.0004 * tn;
            hairT[i] = tn * 0.6 + t * 0.4;
          }
        });
      }
      for (let i = 0; i < n; i++) {
        p.height[i] += hairH[i];
        for (let j = 0; j < 3; j++)
          p.colour[i * 3 + j] *= 0.82 + 0.36 * hairT[i];
        p.rough[i] = 0.9;
      }
      line = `hair ${fmm(hL)} long laid at ${Math.round((base * 180) / Math.PI)} deg with ${whorls.length} whorls (${count} strokes)`;
    }
    // stitched seams across the tile, darker toward them
    const se = obj(l.seams);
    const seN = Math.round(
      num(se.count, l.seams ? 1 : 0, `${what} seams.count`, 0, 50),
    );
    const seAlongX = (se.along ?? "x") === "x";
    const stitch =
      num(se.stitch_mm, 9, `${what} seams.stitch_mm`, 2, 100) / 1000;
    const thread = stops(se.colour ?? "#4a3a28", what)[0];
    const darken =
      num(se.darken_mm, 60, `${what} seams.darken_mm`, 0, 1000) / 1000;
    const span = seAlongX ? SY : SX,
      runL = seAlongX ? SX : SY;
    const nSt = Math.max(1, Math.round(runL / stitch));
    for (let s = 0; s < seN; s++) {
      const at = ((s + 0.5) / seN) * span;
      for (let y = 0; y < f.h; y++)
        for (let x = 0; x < f.w; x++) {
          const i = y * f.w + x;
          const px = (x + 0.5) * f.tx,
            py = (y + 0.5) * f.ty;
          const a = seAlongX ? px : py,
            c = seAlongX ? py : px;
          const d = wrapd(c - at, span);
          const ad = Math.abs(d);
          if (ad > Math.max(darken, 0.03)) continue;
          // the overlap ridge: one edge stands proud of the other
          const ridge =
            0.0015 * (1 - smooth(0, 0.012, Math.abs(d - 0.006))) +
            (d > 0.0 && d < 0.012 ? 0.0006 : 0);
          p.height[i] += ridge;
          const dk = darken > 0 ? 0.3 * (1 - smooth(0, darken, ad)) : 0;
          let col = mix(
            [p.colour[i * 3], p.colour[i * 3 + 1], p.colour[i * 3 + 2]],
            edgeC,
            dk,
          );
          // stitches: short slanted thread across the seam, a whole number along it
          const u = (a / runL) * nSt;
          const fr = u - Math.floor(u);
          const sx = (fr - 0.5) * stitch - d * 0.5;
          const on =
            ad < 0.007 && Math.abs(sx) < Math.max(texel * 0.9, 0.0011) ? 1 : 0;
          if (on) {
            col = mix(col, thread, 0.9);
            p.height[i] += 0.0006;
          }
          p.colour.set(col, i * 3);
        }
    }
    const cover = combine(f, p, l.mode ?? "add", l.opacity ?? 1, ctx.mask);
    return {
      line: `hide: ${line}; wrinkles ${fmm(wS)} across, ${fmm(wD)} deep${seN ? `; ${seN} stitched seams along ${seAlongX ? "x" : "y"}, ${nSt} stitches each, darker within ${fmm(darken)}` : ""}`,
      cover,
    };
  },
  `{ id: "skin", kind: "hide", surface: "scraped", wrinkles: { size_mm: 120, depth_mm: 1.2 }, seams: { count: 1, stitch_mm: 9 } }`,
);

export type { Proposal };
