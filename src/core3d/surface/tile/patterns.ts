// Periodic patterns at real scales for the tile: noise (directional), cells, grain, bark, ribs.
// Each repeats on the tile by construction (lattice.ts directions hold a whole number of features
// across the tile; the reply gives the size and angle held). Furrows, gaps and cracks are rounded
// valleys of stated width, depth and edge softness; colour darkens gradually with depth.
import {
  clamp01,
  hash,
  hash01,
  lattice,
  lnoise,
  ramp,
  smooth,
  type Lattice,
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
  type TileLayer,
} from "./doc.ts";

/** A size statement: one number (round features) or [along, across], mm, to metres. */
export function sizeOf(v: unknown, def: number, what: string): V2 {
  const r =
    typeof v === "number"
      ? [v, v]
      : Array.isArray(v) && v.length === 2
        ? v
        : v === undefined
          ? [def, def]
          : null;
  if (!r || !r.every((x) => typeof x === "number" && x > 0))
    throw new Error(
      `${what} must be mm above 0, one number or [along, across]`,
    );
  return [r[0] / 1000, r[1] / 1000];
}

const held = (L: Lattice) =>
  `${fmm(L.heldAlong)} long, ${fmm(L.heldAcross)} across${Math.abs(L.angleHeld) > 0.01 ? ` at ${Math.round(L.angleHeld * 10) / 10} deg` : ""}`;

/** Keep the field's colour and roughness where a layer states none. */
function keepUnstated(f: TileField, p: Proposal, l: TileLayer) {
  if (l.colours === undefined && l.colour === undefined) p.colour.set(f.colour);
  if (l.roughness === undefined) p.rough.set(f.rough);
}

const roughAt = (r: V2, t: number) => r[0] + (r[1] - r[0]) * t;

// ---------------------------------------------------------------- noise

registerKind(
  "noise",
  (f, l, ctx) => {
    const what = `noise "${l.id}"`;
    const [al, ac] = sizeOf(l.size_mm, 50, `${what} size_mm`);
    const L = lattice(f.size, al, ac, num(l.angle, 0, `${what} angle`));
    const oct = num(l.octaves, 4, `${what} octaves`, 1, 8);
    const gain = num(l.gain, 0.5, `${what} gain`, 0, 1);
    const depth = num(l.depth_mm, 0, `${what} depth_mm`, 0, 2000) / 1000;
    const contrast = num(l.contrast, 1, `${what} contrast`, 0, 10);
    const cols = l.colours ?? l.colour;
    const st = cols !== undefined ? stops(cols, what) : null;
    const rough = range(l.roughness, [0.8, 0.8], `${what} roughness`);
    const p = newProposal(f);
    keepUnstated(f, p, l);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const v = lnoise(
          L,
          (x + 0.5) / f.w,
          (y + 0.5) / f.h,
          ctx.seed,
          oct,
          gain,
        );
        const t = clamp01(0.5 + 0.7 * v * contrast);
        p.height[i] = (t - 0.5) * depth;
        if (st) p.colour.set(ramp(st, t), i * 3);
        if (l.roughness !== undefined) p.rough[i] = roughAt(rough, t);
        p.cover[i] = 1;
      }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    return {
      line: `features ${held(L)}, ${oct} octaves, relief ${fmm(depth)}, ${mode}`,
      cover,
    };
  },
  `{ id: "grit", kind: "noise", size_mm: [120, 30], angle: 0, octaves: 4, depth_mm: 3, colours: ["#4a3828", "#6b5238"] }`,
);

// ---------------------------------------------------------------- cells

export interface CellHit {
  /** Distance to the nearest point (cell units) and to the border with the second (metres). */
  f1: number;
  border: number;
  id: number;
}

/**
 * Periodic cells (Voronoi in cell units, so long cells stay long) on a lattice: the nearest point's id, its distance and the
 * distance to the cell border. (fx, fy) tile fractions.
 */
export function cellsAt(
  L: Lattice,
  size: V2,
  fx: number,
  fy: number,
  seed: number,
  jitter: number,
): CellHit {
  // lattice coordinates: one unit is one cell along and across, so the distance in these units
  // makes cells as long as stated (a round distance in metres keeps them round)
  const u = L.a * fx + L.b * fy,
    v = L.c * fx + L.d * fy;
  const ci = Math.floor(u),
    cj = Math.floor(v);
  let b1 = Infinity,
    b2 = Infinity,
    p1: V2 = [0, 0],
    p2: V2 = [0, 0],
    id = 0;
  for (let dj = -2; dj <= 2; dj++)
    for (let di = -2; di <= 2; di++) {
      const i = ci + di,
        j = cj + dj;
      const wi = ((i % L.pu) + L.pu) % L.pu,
        wj = ((j % L.pv) + L.pv) % L.pv;
      const hx = hash01(wi, wj, 1, seed),
        hy = hash01(wi, wj, 2, seed);
      const m: V2 = [
        i + 0.5 + (hx - 0.5) * jitter - u,
        j + 0.5 + (hy - 0.5) * jitter - v,
      ];
      const d = m[0] * m[0] + m[1] * m[1];
      if (d < b1) {
        b2 = b1;
        p2 = p1;
        b1 = d;
        p1 = m;
        id = hash(wi, wj, 3, seed);
      } else if (d < b2) {
        b2 = d;
        p2 = m;
      }
    }
  // distance from the texel (origin) to the bisector between p1 and p2, in cell units, then in
  // metres: the line's normal n (cell units) is A^T n in metres, A the map metres -> cells
  const mx = (p1[0] + p2[0]) / 2,
    my = (p1[1] + p2[1]) / 2;
  let nx = p2[0] - p1[0],
    ny = p2[1] - p1[1];
  const nl = Math.hypot(nx, ny) || 1;
  nx /= nl;
  ny /= nl;
  const bn = Math.abs(mx * nx + my * ny);
  const gx = (L.a * nx + L.c * ny) / size[0],
    gy = (L.b * nx + L.d * ny) / size[1];
  const border = bn / (Math.hypot(gx, gy) || 1);
  // the nearest point's distance in cell units (0 at the point, about 0.5 to 0.7 at the border)
  return { f1: Math.sqrt(b1), border, id };
}

/** A rounded valley: 1 at the bottom (border 0), 0 beyond half the width plus the softness. */
export function valley(border: number, width: number, soft: number): number {
  const half = width / 2;
  if (border >= half + soft) return 0;
  // a round bottom inside the width, easing out over the softness
  const t = clamp01(border / Math.max(1e-9, half + soft));
  return 0.5 + 0.5 * Math.cos(Math.PI * Math.pow(t, 1.2));
}

registerKind(
  "cells",
  (f, l, ctx) => {
    const what = `cells "${l.id}"`;
    const [al, ac] = sizeOf(l.size_mm, 60, `${what} size_mm`);
    const L = lattice(f.size, al, ac, num(l.angle, 0, `${what} angle`));
    const jitter = num(l.jitter, 0.85, `${what} jitter`, 0, 1);
    const gap = (l.gap ?? {}) as Record<string, unknown>;
    const gw = num(gap.width_mm, 2, `${what} gap.width_mm`, 0, 1000) / 1000;
    const gd = num(gap.depth_mm, 2, `${what} gap.depth_mm`, 0, 1000) / 1000;
    const gs =
      num(gap.soft_mm, gw * 500, `${what} gap.soft_mm`, 0, 1000) / 1000;
    const dome = num(l.dome_mm, 0, `${what} dome_mm`, 0, 1000) / 1000;
    const st = l.colours !== undefined ? stops(l.colours, what) : null;
    const gapCol = gap.colour !== undefined ? stops(gap.colour, what)[0] : null;
    const vary = num(l.vary, 0.1, `${what} vary`, 0, 1);
    const rough = range(l.roughness, [0.8, 0.8], `${what} roughness`);
    const p = newProposal(f);
    keepUnstated(f, p, l);
    const half = Math.min(L.heldAlong, L.heldAcross) / 2;
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const c = cellsAt(
          L,
          f.size,
          (x + 0.5) / f.w,
          (y + 0.5) / f.h,
          ctx.seed,
          jitter,
        );
        const r = (c.id & 0xffff) / 65535;
        const top = dome * smooth(0, half, c.border);
        const g = valley(c.border, gw, gs);
        p.height[i] = top - gd * g;
        if (st) {
          const col = ramp(st, r);
          const k = 1 + vary * ((((c.id >>> 16) & 255) / 255) * 2 - 1);
          const gc = gapCol ?? [col[0] * 0.45, col[1] * 0.42, col[2] * 0.4];
          const dg = Math.pow(g, 0.8);
          p.colour[i * 3] = col[0] * k * (1 - dg) + gc[0] * dg;
          p.colour[i * 3 + 1] = col[1] * k * (1 - dg) + gc[1] * dg;
          p.colour[i * 3 + 2] = col[2] * k * (1 - dg) + gc[2] * dg;
        }
        if (l.roughness !== undefined) p.rough[i] = roughAt(rough, r);
        p.cover[i] = 1;
      }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    return {
      line: `cells ${held(L)}, jitter ${jitter}; gaps ${fmm(gw)} wide, ${fmm(gd)} deep, edge ${fmm(gs)}; dome ${fmm(dome)}; ${mode}`,
      cover,
    };
  },
  `{ id: "plates", kind: "cells", size_mm: [180, 60], angle: 90, gap: { width_mm: 6, depth_mm: 8, soft_mm: 4 }, dome_mm: 3, colours: ["#6a4630", "#7d5538"] }`,
);

// ---------------------------------------------------------------- grain

/** Wood grain value 0..1 (1 at a late-wood line) at tile fractions; repeats on the tile. */
export function grainAt(
  L: Lattice,
  W: Lattice,
  fx: number,
  fy: number,
  seed: number,
  warp: number,
): number {
  const u = L.a * fx + L.b * fy;
  const n = lnoise(W, fx, fy, seed, 3);
  const r = u + warp * 3 * n;
  const t = r - Math.floor(r);
  // a late-wood line: sharp rise, slow fall (as rings read on a sawn face)
  return Math.pow(1 - t, 3) + 0.25 * Math.pow(t, 6);
}

registerKind(
  "grain",
  (f, l, ctx) => {
    const what = `grain "${l.id}"`;
    const sp = num(l.spacing_mm, 3, `${what} spacing_mm`, 0.2, 200) / 1000;
    const ang = num(l.angle, 0, `${what} angle`);
    const L = lattice(f.size, sp * 40, sp, ang);
    const W = lattice(f.size, sp * 120, sp * 12, ang);
    const warp = num(l.warp, 0.6, `${what} warp`, 0, 5);
    const depth = num(l.depth_mm, 0.2, `${what} depth_mm`, 0, 50) / 1000;
    const st = stops(l.colours ?? ["#b08a5e", "#7a5534"], what);
    const rough = range(l.roughness, [0.7, 0.8], `${what} roughness`);
    const p = newProposal(f);
    keepUnstated(f, p, l);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const g = grainAt(
          L,
          W,
          (x + 0.5) / f.w,
          (y + 0.5) / f.h,
          ctx.seed,
          warp,
        );
        p.height[i] = -g * depth;
        p.colour.set(ramp(st, g), i * 3);
        p.rough[i] = roughAt(rough, g);
        p.cover[i] = 1;
      }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    return {
      line: `lines every ${fmm(L.heldAcross)}${Math.abs(L.angleHeld) > 0.01 ? ` at ${Math.round(L.angleHeld * 10) / 10} deg` : ""}, warp ${warp}, relief ${fmm(depth)}; ${mode}`,
      cover,
    };
  },
  `{ id: "grain", kind: "grain", spacing_mm: 4, angle: 0, warp: 0.6, depth_mm: 0.3, colours: ["#a9875f", "#6e4c2f"] }`,
);

// ---------------------------------------------------------------- ribs

registerKind(
  "ribs",
  (f, l, ctx) => {
    const what = `ribs "${l.id}"`;
    const pitch = num(l.pitch_mm, 20, `${what} pitch_mm`, 0.5, 5000) / 1000;
    const L = lattice(
      f.size,
      pitch * 50,
      pitch,
      num(l.angle, 0, `${what} angle`),
    );
    const depth = num(l.depth_mm, 3, `${what} depth_mm`, 0, 1000) / 1000;
    const flat = l.profile === "flat";
    const st = l.colours !== undefined ? stops(l.colours, what) : null;
    const p = newProposal(f);
    keepUnstated(f, p, l);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const u = L.a * ((x + 0.5) / f.w) + L.b * ((y + 0.5) / f.h);
        const t = u - Math.floor(u);
        let hh = 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
        if (flat) hh = Math.min(1, hh * 1.8);
        p.height[i] = (hh - 1) * depth;
        if (st) p.colour.set(ramp(st, hh), i * 3);
        p.cover[i] = 1;
      }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    return {
      line: `ribs every ${fmm(L.heldAcross)}${Math.abs(L.angleHeld) > 0.01 ? ` at ${Math.round(L.angleHeld * 10) / 10} deg` : ""}, ${fmm(depth)} deep, ${flat ? "flat" : "round"}; ${mode}`,
      cover,
    };
  },
  `{ id: "ribs", kind: "ribs", pitch_mm: 25, angle: 0, depth_mm: 4, profile: "round" }`,
);

// ---------------------------------------------------------------- bark

/**
 * Bark relief at tile fractions: plates between long furrows, two scales. Returns height in
 * metres (0 at the plate tops, -depth at the furrow bottoms) and the furrow share 0..1.
 */
export interface BarkSpec {
  ridge: number;
  length: number;
  depth: number;
  width: number;
  fissureRidge: number;
  fissureDepth: number;
  angle: number;
}

export function barkField(
  f: TileField,
  b: BarkSpec,
  seed: number,
): {
  height: Float32Array;
  deep: Float32Array;
  plate: Float32Array;
  info: string;
} {
  const n = f.w * f.h;
  // furrows: lines of a warped stripe coordinate across the grain, one per ridge width; the warp
  // runs along the grain at the stated length so ridges wander, and a depth noise along them
  // lets neighbouring ridges merge where a furrow fades out
  const L1 = lattice(f.size, b.ridge * b.length * 4, b.ridge, b.angle);
  const Lw = lattice(f.size, b.ridge * b.length, b.ridge * 2.5, b.angle);
  const Ld = lattice(f.size, b.ridge * b.length * 0.8, b.ridge * 1.5, b.angle);
  // cross breaks: plates split across now and then (cell borders of long cells)
  const Lc = lattice(f.size, b.ridge * b.length * 0.5, b.ridge, b.angle);
  // fissures: the same at the small scale, shallow, on the plates
  const L2 = lattice(
    f.size,
    b.fissureRidge * b.length * 4,
    b.fissureRidge,
    b.angle,
  );
  const L2w = lattice(
    f.size,
    b.fissureRidge * b.length,
    b.fissureRidge * 2,
    b.angle,
  );
  // fibres along the grain and a tone per plate
  const Lf = lattice(
    f.size,
    b.fissureRidge * 8,
    Math.max(b.fissureRidge * 0.25, Math.max(f.tx, f.ty) * 3),
    b.angle,
  );
  const Lp = lattice(f.size, b.ridge * b.length * 0.6, b.ridge * 1.2, b.angle);
  const height = new Float32Array(n),
    deep = new Float32Array(n),
    plate = new Float32Array(n);
  // a valley never narrower than about three texels, so it reads as a rounded groove, not a line
  const texel = Math.max(f.tx, f.ty);
  // and never with walls steeper than about 60 degrees (half width 0.87 x depth), up to almost
  // the whole ridge spacing
  const w1 = Math.min(
    0.48,
    Math.max(
      b.width / 2,
      (1.5 * texel) / L1.heldAcross,
      (0.87 * b.depth) / L1.heldAcross,
    ),
  );
  const w2 = Math.max(0.22, (3 * texel) / L2.heldAcross) / 2;
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x;
      const fx = (x + 0.5) / f.w,
        fy = (y + 0.5) / f.h;
      const s =
        L1.a * fx + L1.b * fy + 0.9 * lnoise(Lw, fx, fy, seed + 5, 3, 0.5);
      const t = s - Math.floor(s);
      const d1 = Math.min(t, 1 - t); // 0 at a furrow, 0.5 mid-ridge (ridge units)
      const fade = smooth(-0.35, 0.25, lnoise(Ld, fx, fy, seed + 7, 2));
      // a rounded valley: eased rim, round bottom
      const valleyF = (1 - smooth(0, w1, d1)) * (0.25 + 0.75 * fade);
      const crown = smooth(w1, 0.5, d1); // 1 along the middle of a ridge
      // cross breaks: soft grooves across the ridges, here and there only (not a net of lines)
      const sv =
        Lc.c * fx + Lc.d * fy + 0.35 * lnoise(Lw, fx, fy, seed + 13, 2);
      const tv = sv - Math.floor(sv);
      const dv = Math.min(tv, 1 - tv) * Lc.heldAlong;
      const here = smooth(0.15, 0.45, lnoise(Ld, fx, fy, seed + 19, 2));
      const brk =
        (1 - smooth(0, texel * 2 + b.fissureRidge * 0.25, dv)) * here * crown;
      const s2 =
        L2.a * fx + L2.b * fy + 0.7 * lnoise(L2w, fx, fy, seed + 17, 2, 0.5);
      const t2 = s2 - Math.floor(s2);
      const d2 = Math.min(t2, 1 - t2);
      const fis = (1 - smooth(0, w2, d2)) * smooth(w1, w1 + 0.15, d1);
      const fib = lnoise(Lf, fx, fy, seed + 23, 2);
      const pv = lnoise(Lp, fx, fy, seed + 9, 2);
      height[i] =
        -b.depth * valleyF +
        b.depth * 0.1 * crown +
        -b.fissureDepth * Math.max(fis, 0.5 * brk) +
        b.fissureDepth * 0.35 * fib;
      deep[i] = clamp01(valleyF + 0.45 * Math.max(fis, 0.5 * brk));
      plate[i] = clamp01(0.5 + 0.45 * pv + 0.15 * fib);
    }
  return {
    height,
    deep,
    plate,
    info: `ridges ${fmm(L1.heldAcross)} apart, furrows ${fmm(2 * w1 * L1.heldAcross)} wide${2 * w1 > b.width + 0.01 ? ` (widened from ${fmm(b.width * L1.heldAcross)} so the walls stay under 60 deg and 3 texels wide)` : ""}, wandering over ${fmm(Lw.heldAlong)}; fissures ${fmm(L2.heldAcross)} apart; cross breaks every ${fmm(Lc.heldAlong)} or so`,
  };
}

registerKind(
  "bark",
  (f, l, ctx) => {
    const what = `bark "${l.id}"`;
    const b: BarkSpec = {
      ridge: num(l.ridge_mm, 80, `${what} ridge_mm`, 5, 1000) / 1000,
      length: num(l.length, 5, `${what} length`, 1, 30),
      depth: num(l.furrow_mm, 40, `${what} furrow_mm`, 0, 500) / 1000,
      width: num(l.furrow_width, 0.3, `${what} furrow_width`, 0.02, 0.9),
      fissureRidge:
        num(
          (l.fissures as Record<string, unknown> | undefined)?.ridge_mm,
          18,
          `${what} fissures.ridge_mm`,
          1,
          500,
        ) / 1000,
      fissureDepth:
        num(
          (l.fissures as Record<string, unknown> | undefined)?.depth_mm,
          4,
          `${what} fissures.depth_mm`,
          0,
          200,
        ) / 1000,
      angle: num(l.angle, 90, `${what} angle`),
    };
    const st = stops(
      l.colours ?? ["#2a1a12", "#5a3a28", "#7a5440", "#8e6a52"],
      what,
    );
    const rough = range(l.roughness, [0.75, 0.95], `${what} roughness`);
    const bf = barkField(f, b, ctx.seed);
    const p = newProposal(f);
    for (let i = 0; i < f.w * f.h; i++) {
      // colour by depth: deep furrow dark, plate tops light, varied per plate
      const t = clamp01(
        Math.pow(1 - bf.deep[i], 0.8) * (0.55 + 0.45 * bf.plate[i]),
      );
      p.colour.set(ramp(st, t), i * 3);
      p.height[i] = bf.height[i];
      p.rough[i] = roughAt(rough, bf.deep[i]);
      p.cover[i] = 1;
    }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    return {
      line: `${bf.info}; furrows ${fmm(b.depth)} deep, fissures ${fmm(b.fissureDepth)}; colour darkens with depth; ${mode}`,
      cover,
    };
  },
  `{ id: "bark", kind: "bark", ridge_mm: 90, length: 6, furrow_mm: 60, furrow_width: 0.3, fissures: { ridge_mm: 20, depth_mm: 6 }, angle: 90 }`,
);
