// Paint of armour: each piece unwrapped and painted per texel by its plate families (base colour,
// our own camouflage: digital blocks, blotches or stripes; edge wear where the shell creases;
// scratches; dirt toward the ground; stripe graphics; stencils of our own shapes and block
// digits), roughness and metal per family; lit panels on an emissive material, visors and
// lenses on a glass material. The result is a glb map set (`GlbInput`) per piece.
import type { V3 } from "../../../rig/math.ts";
import type { RegionMesh } from "../../../kernel/mesh/types.ts";
import type { UVLayout } from "../../../surface/unwrap.ts";
import { unwrap } from "../../../surface/unwrap.ts";
import { cover } from "../../../surface/raster.ts";
import { fbm3 } from "../../../surface/effects.ts";
import type { Flattened, AppliedMaterial } from "../../../surface/layers.ts";
import type { Material } from "../../../surface/materials.ts";
import type { GlbInput } from "../../../backends/gltf.ts";
import { corner } from "../anchor.ts";
import type { ArmourPiece } from "./plate.ts";
import { FACE } from "./plate.ts";

export type CamoPattern = "digital" | "blotch" | "stripe";
export type StencilShape =
  "chevron" | "arrow" | "bar" | "triangle" | "ring" | "code";
export type ViewName = "front" | "back" | "left" | "right" | "up";

export interface StencilSpec {
  shape: StencilShape;
  /** Block digits for `code` (0-9 and -). */
  text?: string;
  /** Seen from this side; projected straight onto the piece. */
  view: ViewName;
  /** Middle, as fractions of the piece's box seen from `view` ([0.5, 0.5] the middle). */
  at: [number, number];
  /** Height, metres. */
  size: number;
  colour: string;
  /** Turn in the view plane, degrees. */
  turn?: number;
  /** Only on these pieces (default every piece of the family). */
  only?: string[];
}

export interface FamilyPaint {
  colour: string;
  camo?: {
    pattern: CamoPattern;
    colours: string[];
    /** Feature size, metres (default 0.03). */
    scale?: number;
    /** Stripe direction in the view from the front, degrees (stripe only, default 30). */
    angle?: number;
  };
  rough?: number;
  metal?: number;
  /** Chipped edges where the shell creases, 0..1 (default 0.3). */
  wear?: number;
  /** Fine scratches, 0..1 (default 0.25). */
  scratches?: number;
  /** Dirt toward the ground, 0..1 (default 0.3). */
  dirt?: number;
  /** Painted bands: across the piece's box on `axis` at fraction `at`, `width` metres. */
  stripes?: {
    axis: "x" | "y" | "z";
    at: number;
    width: number;
    colour: string;
    /** Only on these pieces (default every piece of the family). */
    only?: string[];
  }[];
  stencils?: StencilSpec[];
}

export interface ArmourPaint {
  /** Paint per family name (plate, fittings, fastener, pad, carrier, rubber, ...). */
  families: Record<string, FamilyPaint>;
  /** Atlas side, texels (default from the piece's size: 128 to 512). */
  size?: number;
  seed?: number;
  /** Strength of the lit panels' glow (default 3). */
  glow?: number;
}

/** Defaults per family when a paint names none for it. */
const DEFAULTS: Record<string, FamilyPaint> = {
  plate: { colour: "#5a5f63", rough: 0.5, metal: 0.1 },
  fittings: { colour: "#2c2e31", rough: 0.45, metal: 0.6, wear: 0.4 },
  fastener: { colour: "#8a8d90", rough: 0.35, metal: 0.9, wear: 0 },
  pad: { colour: "#2f2c27", rough: 0.92, metal: 0, wear: 0 },
  carrier: { colour: "#3a3d33", rough: 0.88, metal: 0, wear: 0.05 },
  rubber: { colour: "#1d1e20", rough: 0.95, metal: 0, wear: 0 },
  glass: { colour: "#141a20", rough: 0.05, metal: 0 },
};

const hex = (s: string): V3 => {
  const m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (!m) throw new Error(`armour paint: colour "${s}" is not #rrggbb`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const toHex = (c: V3) =>
  `#${c
    .map((x) =>
      Math.round(Math.max(0, Math.min(1, x)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** Our block digits, 3 x 5 cells, rows top to bottom. */
const GLYPHS: Record<string, string[]> = {
  "0": ["111", "101", "101", "101", "111"],
  "1": ["010", "110", "010", "010", "111"],
  "2": ["111", "001", "111", "100", "111"],
  "3": ["111", "001", "011", "001", "111"],
  "4": ["101", "101", "111", "001", "001"],
  "5": ["111", "100", "111", "001", "111"],
  "6": ["111", "100", "111", "101", "111"],
  "7": ["111", "001", "010", "010", "010"],
  "8": ["111", "101", "111", "101", "111"],
  "9": ["111", "101", "111", "001", "111"],
  "-": ["000", "000", "111", "000", "000"],
};

const VIEW: Record<ViewName, { d: V3; u: V3; v: V3 }> = {
  // d: toward the viewer; u: right in the picture; v: up in the picture
  front: { d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  back: { d: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
  left: { d: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  right: { d: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  up: { d: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Is a point (picture coordinates in stencil heights, centred) inside the shape? */
function inShape(s: StencilSpec, x: number, y: number): boolean {
  switch (s.shape) {
    case "bar":
      return Math.abs(x) < 1.5 && Math.abs(y) < 0.18;
    case "triangle":
      return y > -0.5 && y < 0.5 && Math.abs(x) < (0.5 - y) * 0.6;
    case "ring": {
      const r = Math.hypot(x, y);
      return r < 0.5 && r > 0.33;
    }
    case "chevron": {
      // two strokes meeting at the bottom
      const yy = y + 0.25 - Math.abs(x) * 0.8;
      return Math.abs(x) < 0.6 && yy > -0.12 && yy < 0.12;
    }
    case "arrow":
      return (
        (Math.abs(x) < 0.12 && y > -0.5 && y < 0.15) ||
        (y >= 0.1 && y < 0.5 && Math.abs(x) < (0.5 - y) * 0.9)
      );
    case "code": {
      const t = s.text ?? "00";
      const cw = 0.8; // glyph cell width in heights (3 cells of 0.2 and a gap)
      const total = t.length * cw - 0.2;
      const gx = x + total / 2;
      const i = Math.floor(gx / cw);
      if (i < 0 || i >= t.length) return false;
      const g = GLYPHS[t[i]];
      if (!g) return false;
      const cx = Math.floor((gx - i * cw) / 0.2);
      const cy = Math.floor((0.5 - y) / 0.2);
      return cx >= 0 && cx < 3 && cy >= 0 && cy < 5 && g[cy][cx] === "1";
    }
  }
}

function camoIndex(
  c: NonNullable<FamilyPaint["camo"]>,
  q: V3,
  seed: number,
): number {
  const sc = c.scale ?? 0.03;
  const n = c.colours.length + 1;
  if (c.pattern === "digital") {
    // blocks: the blotch field read at block centres (cubes of a third of the scale)
    const b = sc / 3;
    const p: V3 = [
      (Math.floor(q[0] / b) + 0.5) * b,
      (Math.floor(q[1] / b) + 0.5) * b,
      (Math.floor(q[2] / b) + 0.5) * b,
    ];
    const v = fbm3(p[0] / sc, p[1] / sc, p[2] / sc, seed + 11);
    return Math.min(n - 1, Math.max(0, Math.floor((v - 0.2) * n * 1.6)));
  }
  if (c.pattern === "blotch") {
    const v = fbm3(q[0] / sc, q[1] / sc, q[2] / sc, seed + 13);
    return Math.min(n - 1, Math.max(0, Math.floor((v - 0.25) * n * 1.8)));
  }
  const a = ((c.angle ?? 30) * Math.PI) / 180;
  const warp = fbm3(q[0] / sc, q[1] / sc, q[2] / sc, seed + 17) * sc * 1.5;
  const s = (q[0] * Math.cos(a) + q[1] * Math.sin(a) + warp) / (sc * 1.4);
  const f = s - Math.floor(s);
  return Math.min(n - 1, Math.floor(f * n));
}

const REGION_CLASS = ["paint", "glass", "emissive"] as const;

/** A piece as a region mesh: a region per family and class (painted, glass, lit). */
function armourMesh(p: ArmourPiece): {
  mesh: RegionMesh;
  regionOf: Uint32Array;
} {
  const names: string[] = [];
  const idx = new Map<string, number>();
  const regionOf = new Uint32Array(p.faceKind.length);
  for (let f = 0; f < p.faceKind.length; f++) {
    const k = p.faceKind[f];
    const cls =
      k === FACE.glass ? "glass" : k === FACE.emissive ? "emissive" : "paint";
    const key = `${p.families[p.family[f]]}:${cls}`;
    let r = idx.get(key);
    if (r === undefined) {
      r = names.length;
      names.push(key);
      idx.set(key, r);
    }
    regionOf[f] = r;
  }
  return {
    mesh: {
      positions: Float64Array.from(p.positions),
      triangles: Uint32Array.from(p.triangles),
      region: regionOf,
      regions: names.map((n) => ({ name: `${p.name}:${n}`, op: p.name })),
      hardEdges: new Uint32Array(0),
    } as unknown as RegionMesh,
    regionOf,
  };
}

/** Sharp edges of each face: the edges where the neighbour turns more than `deg` degrees. */
function sharpEdges(p: ArmourPiece, deg = 25): Map<number, number[]> {
  const P = p.positions,
    T = p.triangles;
  const nrm = (f: number): V3 => {
    const a = corner(P, T[3 * f]),
      b = corner(P, T[3 * f + 1]),
      c = corner(P, T[3 * f + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: V3 = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const by = new Map<string, number[]>();
  for (let f = 0; f < T.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = T[3 * f + k],
        b = T[3 * f + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const l = by.get(key) ?? [];
      l.push(f);
      by.set(key, l);
    }
  const cos = Math.cos((deg * Math.PI) / 180);
  const out = new Map<number, number[]>();
  for (const [key, l] of by) {
    const sharp = l.length !== 2 || dot(nrm(l[0]), nrm(l[1])) < cos;
    if (!sharp) continue;
    const [a, b] = key.split(",").map(Number);
    const seg = [...corner(P, a), ...corner(P, b)];
    for (const f of l) {
      const s = out.get(f) ?? [];
      s.push(...seg);
      out.set(f, s);
    }
  }
  return out;
}

function segDist(q: V3, s: number[], i: number): number {
  const ax = s[i],
    ay = s[i + 1],
    az = s[i + 2];
  const bx = s[i + 3] - ax,
    by = s[i + 4] - ay,
    bz = s[i + 5] - az;
  const L2 = bx * bx + by * by + bz * bz || 1e-12;
  const t = Math.max(
    0,
    Math.min(1, ((q[0] - ax) * bx + (q[1] - ay) * by + (q[2] - az) * bz) / L2),
  );
  return Math.hypot(q[0] - ax - bx * t, q[1] - ay - by * t, q[2] - az - bz * t);
}

export interface PaintedArmour {
  name: string;
  input: GlbInput;
  /** Material per class: glass and lit faces have their own. */
  materials: { name: string; kind: "opaque" | "glass" | "emissive" }[];
  reply: string;
}

/** Unwraps and paints one armour piece (its rest positions). */
export function paintArmour(p: ArmourPiece, paint: ArmourPaint): PaintedArmour {
  const t0 = performance.now();
  const seed = paint.seed ?? 7;
  const fam = (name: string): FamilyPaint =>
    paint.families[name] ?? DEFAULTS[name] ?? DEFAULTS.plate;
  const { mesh, regionOf } = armourMesh(p);
  // atlas side from the area
  let area = 0;
  for (let f = 0; f < p.faceKind.length; f++) {
    if (p.faceKind[f] === FACE.inner) continue;
    const a = corner(p.positions, p.triangles[3 * f]),
      b = corner(p.positions, p.triangles[3 * f + 1]),
      c = corner(p.positions, p.triangles[3 * f + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    area +=
      0.5 *
      Math.hypot(
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      );
  }
  const S = paint.size ?? (area > 0.25 ? 512 : area > 0.03 ? 256 : 128);
  const layout: UVLayout = unwrap(mesh, { size: S, margin: 3 });
  const cov = cover(layout);
  const n = S * S;
  const base = new Uint8ClampedArray(n * 4);
  const orm = new Uint8ClampedArray(n * 4);
  const emis = new Uint8ClampedArray(n * 4);
  const h = new Float32Array(n);
  const filled = new Uint8Array(n);
  const sharp = sharpEdges(p);
  // the piece's box (stripes and stencils are placed in it)
  const lo: V3 = [Infinity, Infinity, Infinity],
    hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < p.positions.length / 3; v++)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p.positions[3 * v + k]);
      hi[k] = Math.max(hi[k], p.positions[3 * v + k]);
    }
  const faceN: V3[] = [];
  for (let f = 0; f < p.faceKind.length; f++) {
    const a = corner(p.positions, p.triangles[3 * f]),
      b = corner(p.positions, p.triangles[3 * f + 1]),
      c = corner(p.positions, p.triangles[3 * f + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nn: V3 = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
    faceN.push([nn[0] / l, nn[1] / l, nn[2] / l]);
  }
  const glowCol = (f: number) => {
    const c = p.emissive[p.families[p.family[f]]];
    return hex(c ?? "#ff5a3c");
  };
  let worn = 0,
    stencilled = 0;
  for (let i = 0; i < n; i++) {
    const t = cov.tri[i];
    if (t < 0) continue;
    filled[i] = 1;
    const b1 = cov.b1[i],
      b2 = cov.b2[i],
      b0 = 1 - b1 - b2;
    const A = corner(p.positions, p.triangles[3 * t]),
      B = corner(p.positions, p.triangles[3 * t + 1]),
      C = corner(p.positions, p.triangles[3 * t + 2]);
    const q: V3 = [0, 1, 2].map((k) => A[k] * b0 + B[k] * b1 + C[k] * b2) as V3;
    const kind = p.faceKind[t];
    const fp = fam(p.families[p.family[t]]);
    let col = hex(fp.colour);
    let rough = fp.rough ?? 0.5;
    let metal = fp.metal ?? 0;
    let hh = 0;
    if (kind === FACE.emissive) {
      const g = glowCol(t);
      for (let c = 0; c < 3; c++) {
        base[i * 4 + c] = Math.round(255 * g[c] * 0.6);
        emis[i * 4 + c] = Math.round(255 * g[c]);
      }
      base[i * 4 + 3] = 255;
      emis[i * 4 + 3] = 255;
      orm[i * 4] = 255;
      orm[i * 4 + 1] = Math.round(255 * 0.3);
      orm[i * 4 + 2] = 0;
      orm[i * 4 + 3] = 255;
      continue;
    }
    if (kind === FACE.glass) {
      const g = hex(p.glass?.tint ?? fp.colour);
      for (let c = 0; c < 3; c++) base[i * 4 + c] = Math.round(255 * g[c]);
      base[i * 4 + 3] = 255;
      orm[i * 4] = 255;
      orm[i * 4 + 1] = Math.round(255 * 0.05);
      orm[i * 4 + 2] = 0;
      orm[i * 4 + 3] = 255;
      continue;
    }
    const exposed = kind !== FACE.inner && kind !== FACE.pad;
    // camouflage on the outer paint
    if (fp.camo && exposed && kind !== FACE.fastener) {
      const ci = camoIndex(fp.camo, q, seed);
      if (ci > 0) col = hex(fp.camo.colours[ci - 1]);
    }
    // stripes
    for (const s of fp.stripes ?? []) {
      if (s.only && !s.only.includes(p.name)) continue;
      const ax = s.axis === "x" ? 0 : s.axis === "y" ? 1 : 2;
      const m = lo[ax] + (hi[ax] - lo[ax]) * s.at;
      if (exposed && Math.abs(q[ax] - m) < s.width / 2) col = hex(s.colour);
    }
    // stencils, projected from their side onto faces turned that way
    for (const s of fp.stencils ?? []) {
      if (s.only && !s.only.includes(p.name)) continue;
      const vw = VIEW[s.view];
      if (!exposed || dot(faceN[t], vw.d) < 0.35) continue;
      const u0 = Math.min(dot(lo, vw.u), dot(hi, vw.u)),
        u1 = Math.max(dot(lo, vw.u), dot(hi, vw.u));
      const v0 = Math.min(dot(lo, vw.v), dot(hi, vw.v)),
        v1 = Math.max(dot(lo, vw.v), dot(hi, vw.v));
      const cu = u0 + (u1 - u0) * s.at[0],
        cv = v0 + (v1 - v0) * s.at[1];
      let x = (dot(q, vw.u) - cu) / s.size,
        y = (dot(q, vw.v) - cv) / s.size;
      if (s.turn) {
        const a = (s.turn * Math.PI) / 180;
        [x, y] = [
          x * Math.cos(a) + y * Math.sin(a),
          -x * Math.sin(a) + y * Math.cos(a),
        ];
      }
      if (inShape(s, x, y)) {
        col = hex(s.colour);
        stencilled++;
      }
    }
    // tone
    const g = fbm3(q[0] * 30, q[1] * 30, q[2] * 30, seed) - 0.5;
    const fine = fbm3(q[0] * 700, q[1] * 700, q[2] * 700, seed + 3) - 0.5;
    let k = 1 + 0.08 * g + 0.04 * fine;
    if (kind === FACE.inner) k *= 0.55;
    if (kind === FACE.panelRim || kind === FACE.rim) k *= 0.88;
    // edge wear where the shell creases: chipped paint to bare metal
    const wear = fp.wear ?? 0.3;
    const sl = sharp.get(t);
    if (wear > 0 && sl && exposed) {
      let d = Infinity;
      for (let s = 0; s < sl.length; s += 6) d = Math.min(d, segDist(q, sl, s));
      const band = 0.0035 * (0.5 + wear);
      const chip =
        fbm3(q[0] * 260, q[1] * 260, q[2] * 260, seed + 5) +
        0.35 * (1 - Math.min(1, d / band));
      if (d < band && chip > 1.05 - 0.45 * wear) {
        col = [0.62, 0.63, 0.62];
        rough = 0.32;
        metal = 0.85;
        hh -= 0.4;
        worn++;
      }
    }
    // scratches: thin strokes in a few directions
    const sc = fp.scratches ?? 0.25;
    if (sc > 0 && exposed) {
      for (let d = 0; d < 3; d++) {
        const a = d * 2.1 + seed;
        const dir: V3 = [Math.cos(a), Math.sin(a * 1.3) * 0.5, Math.sin(a)];
        const s =
          dot(q, dir) * 900 +
          fbm3(q[0] * 60, q[1] * 60, q[2] * 60, seed + 20 + d) * 40;
        const line = Math.abs(s - Math.round(s));
        const gate = fbm3(q[0] * 45, q[1] * 45, q[2] * 45, seed + 30 + d);
        if (line < 0.04 && gate > 0.86 - 0.1 * sc) {
          col = [col[0] * 0.8 + 0.12, col[1] * 0.8 + 0.12, col[2] * 0.8 + 0.12];
          hh -= 0.25;
        }
      }
    }
    // dirt toward the ground
    const dirt = fp.dirt ?? 0.3;
    if (q[1] < 0.6 && exposed) {
      const w =
        dirt *
        0.55 *
        (1 - q[1] / 0.6) *
        (0.5 + fbm3(q[0] * 18, q[1] * 18, q[2] * 18, seed + 9));
      col = col.map((c, j) => c * (1 - w) + [0.24, 0.2, 0.15][j] * w) as V3;
      rough = Math.min(1, rough + 0.3 * w);
    }
    for (let c = 0; c < 3; c++)
      base[i * 4 + c] = Math.round(255 * Math.min(1, col[c] * k));
    base[i * 4 + 3] = 255;
    orm[i * 4] = 255;
    orm[i * 4 + 1] = Math.round(255 * rough);
    orm[i * 4 + 2] = Math.round(255 * metal);
    orm[i * 4 + 3] = 255;
    h[i] = hh;
  }
  // normal map from the height
  const normal = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const x = i % S,
      y = (i / S) | 0;
    const at = (X: number, Y: number) =>
      X < 0 || Y < 0 || X >= S || Y >= S || cov.tri[Y * S + X] < 0
        ? h[i]
        : h[Y * S + X];
    const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5,
      dy = (at(x, y + 1) - at(x, y - 1)) * 0.5;
    const l = Math.hypot(dx * 0.6, dy * 0.6, 1);
    normal[i * 4] = Math.round(255 * (0.5 - (0.3 * dx) / l));
    normal[i * 4 + 1] = Math.round(255 * (0.5 - (0.3 * dy) / l));
    normal[i * 4 + 2] = Math.round(255 * (0.5 + 0.5 / l));
    normal[i * 4 + 3] = 255;
  }
  // dilate a few rings so filtering never shows the gaps
  for (let r = 0; r < 3; r++) {
    const add: number[] = [];
    for (let i = 0; i < n; i++) {
      if (filled[i]) continue;
      const x = i % S,
        y = (i / S) | 0;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const X = x + dx,
          Y = y + dy;
        if (X < 0 || Y < 0 || X >= S || Y >= S) continue;
        const j = Y * S + X;
        if (!filled[j]) continue;
        for (const m of [base, orm, normal, emis])
          for (let c = 0; c < 4; c++) m[i * 4 + c] = m[j * 4 + c];
        add.push(i);
        break;
      }
    }
    for (const i of add) filled[i] = 1;
  }
  // materials: glass and lit faces on their own
  const mats: AppliedMaterial[] = [];
  const materialOfRegion = new Int32Array(mesh.regions.length).fill(-1);
  const facts: PaintedArmour["materials"] = [
    { name: `${p.name}_paint`, kind: "opaque" },
  ];
  mesh.regions.forEach((r, ri) => {
    const [fname, cls] = r.name.split(":").slice(1);
    if (cls === "paint") return;
    const fp = fam(fname);
    let m: Material;
    if (cls === "glass")
      m = {
        colour: p.glass?.tint ?? fp.colour,
        roughness: fp.rough ?? 0.05,
        metallic: 0,
        glass: {
          transmission: p.glass?.transmission ?? 0.5,
          ior: 1.5,
          thickness: 0.003,
          tint: p.glass?.tint ?? fp.colour,
        },
      };
    else {
      const g = p.emissive[fname] ?? "#ff5a3c";
      m = {
        colour: toHex(hex(g).map((c) => c * 0.6) as V3),
        roughness: 0.3,
        metallic: 0,
        emissive: g,
        emissiveStrength: paint.glow ?? 3,
      };
    }
    const name = `${p.name}_${fname}_${cls}`;
    materialOfRegion[ri] = mats.length;
    mats.push({
      id: name,
      name,
      material: m,
      regions: [ri],
      texels: 0,
      extensions: [],
    });
    facts.push({ name, kind: cls === "glass" ? "glass" : "emissive" });
  });
  void REGION_CLASS;
  void regionOf;
  const ms = Math.round(performance.now() - t0);
  const maps = {
    size: S,
    baseColor: base,
    metallicRoughness: orm,
    emissive: emis,
    applied: ["armour paint"],
    lost: [],
    materials: mats,
    bare: [],
    materialOfRegion,
    touched: {},
    decals: [],
    height: null,
    normal,
    effects: [],
    notes: [],
    ms,
  } as unknown as Flattened;
  return {
    name: p.name,
    input: { mesh, layout, maps, set: p.name, material: `${p.name}_paint` },
    materials: facts,
    reply: `${p.name}: ${S} x ${S} maps, families ${p.families.join(", ")}, ${facts.length - 1} own materials (${
      facts
        .slice(1)
        .map((f) => f.kind)
        .join(", ") || "none"
    }), ${worn} worn and ${stencilled} stencilled texels, ${ms} ms`,
  };
}
