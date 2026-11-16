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
  noiseField,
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
    const nf = noiseField(f, L, ctx.seed, oct, gain);
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const i = y * f.w + x;
        const v = nf[i];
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
  /** Neighbour cells searched each way (2: exact for any jitter; 1: faster, near exact up to jitter 0.8). */
  reach = 2,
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
  for (let dj = -reach; dj <= reach; dj++)
    for (let di = -reach; di <= reach; di++) {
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
    // a negative dome scoops each cell (a dish, its crest on the cell border): tool marks
    const dome = num(l.dome_mm, 0, `${what} dome_mm`, -1000, 1000) / 1000;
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
 * Bark: long plates between deep rounded furrows, broken across into blocks by cracks, each block
 * its own height and tone, a fine fibre grain along the plates, and a flaked outer layer at the
 * plate edges. Everything repeats on the tile. Smooth noises are worked out on a coarse grid.
 */
export interface BarkSpec {
  /** Plate strip width (furrow to furrow), metres. */
  ridge: number;
  /** How far a furrow runs before it wanders a ridge width, in ridge widths. */
  length: number;
  /** Furrow depth and width (share of the ridge spacing). */
  depth: number;
  width: number;
  fissureRidge: number;
  fissureDepth: number;
  angle: number;
  /** Block length range, metres; share of block ends cracked open; crack depth and width, metres; height step block to block. */
  block: V2;
  crackShare: number;
  crackDepth: number;
  crackWidth: number;
  blockStep: number;
  /** Fibre width, length and relief, metres. */
  fibreW: number;
  fibreL: number;
  fibreDepth: number;
  /** The flaked outer layer at the plate edges: its step, metres, and width (share of the ridge). */
  flakeDepth: number;
  flakeWidth: number;
}

export interface BarkField {
  height: Float32Array;
  /** 0 on the plate tops, 1 at the furrow bottoms (cracks and fissures part way). */
  deep: Float32Array;
  /** A tone 0..1 per block (blocks of one plate are related). */
  plate: Float32Array;
  /** The fibre value -0.5..0.5 (0 where fibres are too fine for the texels). */
  fibre: Float32Array;
  /** 1 on the flaked strip (the fresher inner bark). */
  fresh: Float32Array;
  info: string;
}

export function barkField(f: TileField, b: BarkSpec, seed: number): BarkField {
  const n = f.w * f.h;
  const texel = Math.max(f.tx, f.ty);
  const meanBlock = (b.block[0] + b.block[1]) / 2;
  const L1 = lattice(f.size, b.ridge * b.length * 4, b.ridge, b.angle);
  const Lb = lattice(f.size, meanBlock, b.ridge, b.angle);
  // coarse fields: furrow wander, furrow fade, crack wobble, ragged plate edges, fissure wander
  const warp = noiseField(
    f,
    lattice(f.size, b.ridge * b.length, b.ridge * 2.5, b.angle),
    seed + 5,
    3,
  );
  const fadeN = noiseField(
    f,
    lattice(f.size, b.ridge * b.length * 0.8, b.ridge * 1.5, b.angle),
    seed + 7,
    2,
  );
  const wob = noiseField(
    f,
    lattice(f.size, b.ridge * 0.7, b.ridge * 0.7, 0),
    seed + 11,
    2,
  );
  const edgeN = noiseField(
    f,
    lattice(f.size, b.ridge * 0.6, b.ridge * 0.15, b.angle),
    seed + 13,
    2,
    0.5,
    4,
  );
  const L2 = lattice(
    f.size,
    b.fissureRidge * b.length * 4,
    b.fissureRidge,
    b.angle,
  );
  const fisW = noiseField(
    f,
    lattice(f.size, b.fissureRidge * b.length, b.fissureRidge * 2, b.angle),
    seed + 17,
    2,
    0.5,
    4,
  );
  const w1 = Math.min(
    0.45,
    Math.max(
      b.width / 2,
      (1.5 * texel) / L1.heldAcross,
      (0.87 * b.depth) / L1.heldAcross,
    ),
  );
  // a fissure at least six texels across (a narrower groove draws a hard line in the light), its
  // relief held to half its width
  const w2 = Math.min(0.45, Math.max(0.22, (6 * texel) / L2.heldAcross) / 2);
  // fissures closer than about ten texels apart cannot be drawn as grooves: they fade out
  const fisAmp = smooth(5, 10, L2.heldAcross / texel);
  const fisDepth = Math.min(b.fissureDepth, w2 * L2.heldAcross * 0.5) * fisAmp;
  // fibres follow the plates: whole numbers of fibres per ridge and of fibre lengths per block
  const kf = Math.max(1, Math.round(L1.heldAcross / b.fibreW));
  const mf = Math.max(1, Math.round(Lb.heldAlong / b.fibreL));
  const fpu = kf * L1.pu,
    fpv = mf * Lb.pv;
  const fibreW = L1.heldAcross / kf;
  // fibres narrower than about two texels would alias: they fade out
  const fibreAmp = smooth(1.2, 2.5, fibreW / texel);
  const jitA = clamp01((b.block[1] - b.block[0]) / meanBlock / 2) * 0.8;
  const es = (3 * texel) / L1.heldAcross; // a texel and a bit, ridge units
  const flakeEdge = w1 + b.flakeWidth;
  // a crack deeper than about its width has walls so steep that the wall facing the light reads
  // as a bright lip in a normal map: its relief is held to 0.8 of its width (its colour still darkens)
  const crackDepth = Math.min(b.crackDepth, b.crackWidth * 0.8);
  const height = new Float32Array(n),
    deep = new Float32Array(n),
    plate = new Float32Array(n),
    fibre = new Float32Array(n),
    fresh = new Float32Array(n);
  const wr = (i: number, p: number) => ((i % p) + p) % p;
  const ease = Math.max(3 * texel, 0.006);
  /** The block of plate `pw` at along-coordinate v0 (block units): its index, jittered ends and height draw. */
  const blockAt = (pw: number, v0: number) => {
    const vb = v0 + hash01(pw, 0, 0, seed + 3) * 7;
    const jit = (jj: number) =>
      (hash01(pw, wr(jj, Lb.pv), 1, seed + 3) - 0.5) * jitA;
    let j = Math.floor(vb);
    let lo = j + jit(j),
      hi: number;
    if (vb < lo) {
      hi = lo;
      j--;
      lo = j + jit(j);
    } else {
      hi = j + 1 + jit(j + 1);
      if (vb >= hi) {
        j++;
        lo = hi;
        hi = j + 1 + jit(j + 1);
      }
    }
    return { vb, j, lo, hi, hb: hash01(pw, wr(j, Lb.pv), 7, seed) };
  };
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x;
      const fx = (x + 0.5) / f.w,
        fy = (y + 0.5) / f.h;
      // across: which plate, how far from its furrows (ridge units)
      const s = L1.a * fx + L1.b * fy + 0.9 * warp[i];
      const pi = Math.floor(s);
      const t = s - pi;
      const pw = wr(pi, L1.pu);
      const d1 = Math.min(t, 1 - t);
      const d1e = d1 + 0.07 * edgeN[i];
      const fade = smooth(-0.35, 0.25, fadeN[i]);
      const valleyF = (1 - smooth(0, w1, d1e)) * (0.25 + 0.75 * fade);
      const crown = smooth(0.5 * w1, 0.5, d1e);
      // along: which block of this plate (block ends jittered), how far from its ends (metres)
      const v0 = Lb.c * fx + Lb.d * fy + 0.05 * wob[i];
      const B = blockAt(pw, v0);
      const { j, lo, hi } = B;
      const vb = B.vb;
      const tb = (vb - lo) / (hi - lo);
      const dLo = (vb - lo) * Lb.heldAlong,
        dHi = (hi - vb) * Lb.heldAlong;
      const hb = B.hb;
      // the tone: per block, eased into the next block over its ends and into the next plate
      // over the furrow, so no tone steps from one texel to the next
      let tone = 0.4 * hash01(pw, 0, 9, seed) + 0.6 * hb;
      const tAt = (pp: number, jj: number) =>
        0.4 * hash01(pp, 0, 9, seed) + 0.6 * hash01(pp, wr(jj, Lb.pv), 7, seed);
      const mLo = 0.5 * (1 - smooth(0, ease * 2, dLo)),
        mHi = 0.5 * (1 - smooth(0, ease * 2, dHi));
      tone += (tAt(pw, j - 1) - tone) * mLo + (tAt(pw, j + 1) - tone) * mHi;
      const pn = wr(t < 0.5 ? pi - 1 : pi + 1, L1.pu);
      const mP = 0.5 * (1 - smooth(0, Math.min(w1 * 1.2, 0.45), d1));
      if (mP > 0) {
        const N2 = blockAt(pn, v0);
        tone += (0.4 * hash01(pn, 0, 9, seed) + 0.6 * N2.hb - tone) * mP;
      }
      // each block its own height and a slight tilt along, eased to a common level at its ends
      const top =
        ((hb - 0.5) * 2 + 0.6 * (tb - 0.5)) *
        b.blockStep *
        smooth(0, ease, Math.min(dLo, dHi));
      // cracks: some block ends open across the plate, each its own width and depth
      // a crack is a rounded groove, and the block ends round over into it (a shoulder)
      let shoulder = 0;
      const crackAt = (jj: number, d: number) => {
        const jjw = wr(jj, Lb.pv);
        if (hash01(pw, jjw, 5, seed) >= b.crackShare) return 0;
        const cw = b.crackWidth * (0.6 + 0.8 * hash01(pw, jjw, 6, seed));
        const half = Math.max(cw / 2 + texel, 2.5 * texel);
        const dd = 0.5 + 0.5 * hash01(pw, jjw, 8, seed);
        shoulder = Math.max(shoulder, (1 - smooth(0, half * 2.5, d)) * dd);
        return (1 - smooth(0, half, d)) * dd;
      };
      const crack = Math.max(crackAt(j, dLo), crackAt(j + 1, dHi)) * crown;
      shoulder *= crown;
      // the flaked outer layer: a ragged step back from the furrow rim
      const fe = flakeEdge * (0.75 + 0.5 * (0.5 + 0.5 * edgeN[i]));
      const flake = (1 - smooth(fe - es, fe + es, d1e)) * (1 - valleyF);
      // fissures: shallow small grooves along the plates
      const s2 = L2.a * fx + L2.b * fy + 0.7 * fisW[i];
      const t2 = s2 - Math.floor(s2);
      const fis =
        (1 - smooth(0, w2, Math.min(t2, 1 - t2))) *
        smooth(flakeEdge, flakeEdge + 0.12, d1e);
      // fibres: strands along the plate, each broken into lengths of their own height
      let fib = 0;
      if (fibreAmp > 0) {
        const uf = s * kf;
        const k = Math.floor(uf);
        const fr = uf - k;
        const kw = wr(k, fpu);
        const vf = vb * mf + hash01(kw, 0, 2, seed + 29) * 3;
        const sj = Math.floor(vf);
        const ft = vf - sj;
        const e = ft * ft * (3 - 2 * ft);
        const a0 = hash01(kw, wr(sj, fpv), 3, seed + 29),
          a1 = hash01(kw, wr(sj + 1, fpv), 3, seed + 29);
        fib =
          (a0 + (a1 - a0) * e) *
          Math.pow(Math.sin(Math.PI * fr), 0.6) *
          fibreAmp;
      }
      // what belongs to one plate (its block height, its fibres) eases to nothing at the furrow's
      // middle, where the next plate begins: no step there even where the furrow fades out (a
      // one-texel step there drew a bright line along the furrow)
      const onTop = (1 - valleyF) * smooth(0, Math.max(w1 * 0.6, es), d1);
      height[i] =
        -b.depth * valleyF +
        b.depth * 0.12 * crown +
        top * onTop -
        b.flakeDepth * flake -
        crackDepth * (0.7 * crack + 0.3 * shoulder) -
        fisDepth * fis +
        b.fibreDepth * (fib - 0.5 * fibreAmp) * onTop;
      deep[i] = clamp01(valleyF + 0.7 * crack + 0.35 * fis + 0.15 * flake);
      plate[i] = clamp01(tone);
      fibre[i] = (fib - 0.5 * fibreAmp) * onTop;
      fresh[i] = clamp01(flake * 0.8 * (1 - crack));
    }
  const widened = 2 * w1 > b.width + 0.01;
  return {
    height,
    deep,
    plate,
    fibre,
    fresh,
    info: `plates ${fmm(L1.heldAcross)} wide between furrows ${fmm(2 * w1 * L1.heldAcross)} wide${widened ? ` (widened from ${fmm(b.width * L1.heldAcross)} so the walls stay under 60 deg and 3 texels wide)` : ""}, wandering over ${fmm(L1.heldAlong / 4)}; blocks about ${fmm(Lb.heldAlong)} long, ${Math.round(b.crackShare * 100)} % of their ends cracked ${fmm(b.crackWidth)} wide and ${fmm(crackDepth)} deep${crackDepth < b.crackDepth - 1e-6 ? ` (held from ${fmm(b.crackDepth)} so the walls do not shine)` : ""}, steps of ${fmm(b.blockStep)}; fibres ${fmm(fibreW)} wide, ${fmm(Lb.heldAlong / mf)} long, ${fmm(b.fibreDepth)} relief${fibreAmp < 1 ? ` (faded to ${Math.round(fibreAmp * 100)} %: under 2.5 texels wide)` : ""}; flaked edge ${fmm(b.flakeDepth)} deep; fissures ${fmm(L2.heldAcross)} apart${fisAmp < 1 ? ` (faded to ${Math.round(fisAmp * 100)} %: under ten texels apart)` : ""}`,
  };
}

registerKind(
  "bark",
  (f, l, ctx) => {
    const what = `bark "${l.id}"`;
    const fis = (l.fissures ?? {}) as Record<string, unknown>;
    const blk = (l.blocks ?? {}) as Record<string, unknown>;
    const fbr = (l.fibre ?? {}) as Record<string, unknown>;
    const flk = (l.flake ?? {}) as Record<string, unknown>;
    const ridge = num(l.ridge_mm, 80, `${what} ridge_mm`, 5, 1000) / 1000;
    const length = num(l.length, 5, `${what} length`, 1, 30);
    const depth = num(l.furrow_mm, 40, `${what} furrow_mm`, 0, 500) / 1000;
    const b: BarkSpec = {
      ridge,
      length,
      depth,
      width: num(l.furrow_width, 0.3, `${what} furrow_width`, 0.02, 0.9),
      fissureRidge:
        num(fis.ridge_mm, 18, `${what} fissures.ridge_mm`, 1, 500) / 1000,
      fissureDepth:
        num(fis.depth_mm, 4, `${what} fissures.depth_mm`, 0, 200) / 1000,
      angle: num(l.angle, 90, `${what} angle`),
      block: range(
        blk.length_mm,
        [ridge * length * 350, ridge * length * 900],
        `${what} blocks.length_mm`,
      ).map((v) => Math.max(v, ridge * 500) / 1000) as V2,
      crackShare: num(blk.crack, 0.55, `${what} blocks.crack`, 0, 1),
      crackDepth:
        num(blk.crack_mm, depth * 450, `${what} blocks.crack_mm`, 0, 500) /
        1000,
      crackWidth:
        num(
          blk.crack_width_mm,
          Math.max(ridge * 80, 4),
          `${what} blocks.crack_width_mm`,
          0.5,
          500,
        ) / 1000,
      blockStep:
        num(blk.step_mm, depth * 80, `${what} blocks.step_mm`, 0, 200) / 1000,
      fibreW: num(fbr.width_mm, 2.2, `${what} fibre.width_mm`, 0.2, 100) / 1000,
      fibreL: num(fbr.length_mm, 60, `${what} fibre.length_mm`, 2, 2000) / 1000,
      fibreDepth:
        num(fbr.depth_mm, 0.8, `${what} fibre.depth_mm`, 0, 50) / 1000,
      flakeDepth:
        num(flk.depth_mm, depth * 120, `${what} flake.depth_mm`, 0, 200) / 1000,
      flakeWidth: num(flk.width, 0.1, `${what} flake.width`, 0, 0.4),
    };
    const st = stops(
      l.colours ?? ["#2a1a12", "#5a3a28", "#7a5440", "#8e6a52"],
      what,
    );
    const pst =
      l.plate_colours !== undefined ? stops(l.plate_colours, what) : null;
    const freshC =
      l.fresh_colour !== undefined ? stops(l.fresh_colour, what)[0] : null;
    const rough = range(l.roughness, [0.75, 0.95], `${what} roughness`);
    const bf = barkField(f, b, ctx.seed);
    const p = newProposal(f);
    for (let i = 0; i < f.w * f.h; i++) {
      const d = bf.deep[i];
      // the plate top: a tone per block (from plate_colours, or the light end of the ramp)
      const top = pst
        ? ramp(pst, bf.plate[i])
        : ramp(st, 0.55 + 0.45 * bf.plate[i]);
      // into the furrow the colour goes down the ramp gradually
      const low = ramp(st, 0.55 * Math.pow(1 - d, 1.5));
      const k = smooth(0.02, 0.85, d);
      const fl = 1 + 0.3 * bf.fibre[i];
      const fr = bf.fresh[i] * 0.7;
      for (let j = 0; j < 3; j++) {
        let c = top[j] * fl;
        if (freshC) c += (freshC[j] - c) * fr;
        else c *= 1 + fr * [0.12, -0.02, -0.08][j];
        p.colour[i * 3 + j] = c + (low[j] - c) * k;
      }
      p.height[i] = bf.height[i];
      // rough everywhere, varied block to block and rougher down in the furrows
      p.rough[i] = roughAt(rough, clamp01(0.6 * d + 0.4 * bf.plate[i]));
      p.cover[i] = 1;
    }
    const mode = l.mode ?? "add";
    const cover = combine(f, p, mode, l.opacity ?? 1, ctx.mask);
    return {
      line: `${bf.info}; furrows ${fmm(b.depth)} deep; colour by block, darkening down the ramp into the furrows; ${mode}`,
      cover,
    };
  },
  `{ id: "bark", kind: "bark", ridge_mm: 130, length: 6, furrow_mm: 60, furrow_width: 0.35, blocks: { length_mm: [250, 700], crack: 0.6 }, fibre: { width_mm: 2.5, length_mm: 60 }, plate_colours: ["#6e3f2a", "#6a5244"], angle: 90 }`,
);
