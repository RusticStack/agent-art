// M4 proof (not product code): the timber family on one small built frame, in each weathering state.
// Bakes pole_wood, planks, carved_wood, thatch, rope, weave and hide (2 m tiles, 1024) per state,
// packs them into one atlas, builds round posts, a carved post, beams, a board deck, a woven wall, a
// hung hide, a thatch edge and rope lashings, and renders the frame whole and close in a low sun.
//
//   node frame.ts <round> [--final]
//
// Maps: evidence\<round>\timber\<name>_<state>_*.png (and final\kit\mat: silvered under the plain
// names, the other states with their suffix). Sheet: evidence\<round>\timber_frame.png.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import { bakeTileDoc, tilePngs } from "../../../../../src/core3d/surface/tile/index.ts";
import { TIMBER_NAMES, timberKit } from "./kit.ts";

const round = process.argv[2];
const final = process.argv.includes("--final");
if (!round) throw new Error("usage: node frame.ts <round> [--final]");
const ROOT = "C:\\dev-overflow\\claude-tmp\\M4";
const OUT = join(ROOT, "evidence", round);
const MAPS = join(OUT, "timber");
const LOCAL = join(import.meta.dirname, "..", "..", "..", "..", "..", "evidence", "M4", round);
const FINAL_MAT = join(ROOT, "final", "kit", "mat");
const FINAL_SHEETS = join(ROOT, "final", "sheets");
const M3 = "C:\\dev-overflow\\claude-tmp\\M3\\final\\sheets";
for (const d of [MAPS, LOCAL, ...(final ? [FINAL_MAT, FINAL_SHEETS] : [])]) mkdirSync(d, { recursive: true });

type V3 = [number, number, number];
const CELL = 1024,
  COLS = 4,
  ROWS = 2,
  TILE_M = 2;
const cellOf = (name: string) => TIMBER_NAMES.indexOf(name);

// ---------------------------------------------------------------- geometry with atlas UVs
const pos: number[] = [],
  nrm: number[] = [],
  uv: number[] = [],
  idx: number[] = [];
/** A UV in metres (s across, t along the tile's y) inside a material's atlas cell. */
function auv(cell: number, s: number, t: number) {
  const c = cell % COLS,
    r = Math.floor(cell / COLS);
  const fs = Math.min(0.98, Math.max(0.02, s / TILE_M)),
    ft = Math.min(0.98, Math.max(0.02, t / TILE_M));
  return [(c + fs) / COLS, (r + ft) / ROWS];
}
function vert(p: V3, n: V3, cell: number, s: number, t: number) {
  pos.push(...p);
  nrm.push(...n);
  uv.push(...auv(cell, s, t));
  return pos.length / 3 - 1;
}
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
/** A quad p0..p3 (counter-clockwise from outside), tile s along p0->p1, t along p0->p3, from (s0, t0). */
function quad(p0: V3, p1: V3, p2: V3, p3: V3, cell: number, s0 = 0.05, t0 = 0.05) {
  const n = norm(cross(sub(p1, p0), sub(p3, p0)));
  const ls = Math.hypot(...sub(p1, p0)),
    lt = Math.hypot(...sub(p3, p0));
  const a = vert(p0, n, cell, s0, t0),
    b = vert(p1, n, cell, s0 + ls, t0),
    c = vert(p2, n, cell, s0 + ls, t0 + lt),
    d = vert(p3, n, cell, s0, t0 + lt);
  idx.push(a, b, c, a, c, d);
}
/** A box from its centre, half sizes and the material; `alongX` puts the tile's t along x. */
function box(c: V3, h: V3, cell: number, alongX = false) {
  const [x, y, z] = c,
    [a, b, d] = h;
  const P = (sx: number, sy: number, sz: number): V3 => [x + sx * a, y + sy * b, z + sz * d];
  const faces: V3[][] = [
    [P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)],
    [P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1)],
    [P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1)],
    [P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)],
    [P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1)],
    [P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)],
  ];
  faces.forEach((f, i) => {
    // the tile's t (grain) runs along the box's long axis
    if (alongX && (i < 2 || i > 3)) quad(f[3], f[0], f[1], f[2], cell, 0.1 + 0.3 * i, 0.05);
    else quad(f[0], f[1], f[2], f[3], cell, 0.1 + 0.3 * i, 0.05);
  });
}
/** A round post or pole along y with smooth normals; the tile's s round it, t up it. */
function pole(c: V3, r: number, len: number, cell: number, seg = 28, rings = 24, wob = 0) {
  const base = pos.length / 3;
  for (let j = 0; j <= rings; j++) {
    const t = (j / rings) * len;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const rr = r * (1 + wob * Math.sin(a * 3 + j * 0.7));
      const n: V3 = [Math.cos(a), 0, Math.sin(a)];
      vert([c[0] + rr * n[0], c[1] + t, c[2] + rr * n[2]], n, cell, 0.1 + (i / seg) * 2 * Math.PI * r, 0.05 + t);
    }
  }
  for (let j = 0; j < rings; j++)
    for (let i = 0; i < seg; i++) {
      const a = base + j * (seg + 1) + i,
        b = a + 1,
        d = a + seg + 1,
        e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
}
/** A rope ring round a vertical post: a torus; the tile's t along the rope. */
function ring(c: V3, R: number, rr: number, cell: number, seg = 48, side = 10) {
  const base = pos.length / 3;
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    for (let j = 0; j <= side; j++) {
      const b = (j / side) * Math.PI * 2;
      const n: V3 = [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)];
      const p: V3 = [c[0] + (R + rr * Math.cos(b)) * Math.cos(a), c[1] + rr * Math.sin(b), c[2] + (R + rr * Math.cos(b)) * Math.sin(a)];
      vert(p, n, cell, 0.1 + (j / side) * 2 * Math.PI * rr, 0.05 + (i / seg) * 2 * Math.PI * R);
    }
  }
  for (let i = 0; i < seg; i++)
    for (let j = 0; j < side; j++) {
      const a = base + i * (side + 1) + j,
        b = a + 1,
        d = a + side + 1,
        e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
}

// the frame: 1.9 x 1.3 m, posts 1.8 m
const PW_ = cellOf("pole_wood"),
  PL = cellOf("planks"),
  CV = cellOf("carved_wood"),
  TH = cellOf("thatch"),
  RO = cellOf("rope"),
  WV = cellOf("weave"),
  HI = cellOf("hide");
const X = 0.85,
  Z = 0.55,
  TOP = 1.8;
for (const [x, z] of [
  [-X, -Z],
  [X, -Z],
  [-X, Z],
] as const)
  pole([x, 0, z], 0.09, TOP, PW_, 28, 24, 0.03);
// the carved post at the front right: square, with the carving bands up it
box([X, TOP / 2, Z], [0.11, TOP / 2, 0.11], CV);
// beams along x on the posts, a cross beam along z
box([0, TOP + 0.08, -Z], [0.95, 0.08, 0.07], PW_, true);
box([0, TOP + 0.08, Z], [0.95, 0.08, 0.07], PW_, true);
// the deck
box([0, 0.32, 0], [0.8, 0.025, 0.5], PL, true);
// woven back wall
quad([-X + 0.09, 0.4, -Z - 0.01], [X - 0.09, 0.4, -Z - 0.01], [X - 0.09, 1.6, -Z - 0.01], [-X + 0.09, 1.6, -Z - 0.01], WV);
quad([X - 0.09, 0.4, -Z - 0.03], [-X + 0.09, 0.4, -Z - 0.03], [-X + 0.09, 1.6, -Z - 0.03], [X - 0.09, 1.6, -Z - 0.03], WV);
// a hide hung on the left side
quad([-X - 0.1, 0.7, Z - 0.2], [-X - 0.1, 0.7, -Z + 0.2], [-X - 0.12, 1.55, -Z + 0.15], [-X - 0.12, 1.55, Z - 0.15], HI);
quad([-X - 0.12, 0.7, -Z + 0.2], [-X - 0.12, 0.7, Z - 0.2], [-X - 0.14, 1.55, Z - 0.15], [-X - 0.14, 1.55, -Z + 0.15], HI);
// the thatch: a single slope over the beams, its thick edge overhanging the front
{
  const y0 = TOP + 0.16,
    zb = -Z - 0.3,
    zf = Z + 0.45,
    rise = 0.45,
    th = 0.16,
    xe = 1.1;
  const yb = y0 + rise,
    yf = y0;
  quad([-xe, yf, zf], [xe, yf, zf], [xe, yb, zb], [-xe, yb, zb], TH); // top
  quad([xe, yf - th, zf], [-xe, yf - th, zf], [-xe, yb - th, zb], [xe, yb - th, zb], TH); // under
  quad([-xe, yf - th, zf], [xe, yf - th, zf], [xe, yf, zf], [-xe, yf, zf], TH, 0.05, 1.7); // the front edge
  quad([xe, yf - th, zf], [xe, yb - th, zb], [xe, yb, zb], [xe, yf, zf], TH, 0.05, 1.5);
  quad([-xe, yb - th, zb], [-xe, yf - th, zf], [-xe, yf, zf], [-xe, yb, zb], TH, 0.05, 1.5);
}
// rope lashings where the beams meet the front posts and on the carved post
for (const [x, r] of [
  [-X, 0.1],
  [X, 0.14],
] as const)
  for (let k = 0; k < 4; k++) ring([x, TOP - 0.06 + k * 0.035, Z], r + 0.012, 0.014, RO);
for (let k = 0; k < 4; k++) ring([-X, TOP - 0.06 + k * 0.035, -Z], 0.112, 0.014, RO);

const geo = { pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array(uv), idx: new Uint32Array(idx) };
function spread() {
  const n = geo.idx.length;
  const N = new Float32Array(n * 3),
    U = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = geo.idx[i];
    N.set(geo.nrm.subarray(v * 3, v * 3 + 3), i * 3);
    U.set(geo.uv.subarray(v * 2, v * 2 + 2), i * 2);
  }
  return { N, U };
}
const { N, U } = spread();

// ---------------------------------------------------------------- bake, atlas, render
const sunDir = (el: number, az: number): V3 => {
  const e = (el * Math.PI) / 180,
    a = (az * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
};
const SUN = {
  mode: "textured" as const,
  environment: { preset: "bench" as const, strength: 0.25 },
  look: { preset: "hard_key" as const, dir: sunDir(30, 40), key: 2.4, key_colour: "#ffc68e", ambient: 0.55, sky: "#9fb2cc", underside: "#6a3a26", environment: 0.15, ground: false as const, soft_mm: 4, exposure: 1.8 },
};
const studio = new Studio();
const PW = 900,
  PH = 560;
const shot = async (mm: Mesh, camera: object) => {
  const s = await studio.sheet(mm, { ...SUN, tile: 900, views: [{ name: "v", camera: { ...camera, aspect: PW / PH } }], edges: false } as never);
  const t = s.tiles[0];
  return sharp(Buffer.from(s.png)).extract({ left: t.x, top: t.y, width: t.w, height: t.h }).resize(PW, PH, { fit: "cover" }).png().toBuffer();
};
const label = (s: string) =>
  Buffer.from(`<svg width="${PW}" height="28"><rect width="100%" height="100%" fill="#1d232b"/><text x="8" y="19" font-family="Arial" font-size="15" fill="#fff">${s}</text></svg>`);

const panels: { img: Buffer; text: string }[] = [];
const lines: string[] = [];
for (const state of ["fresh", "silvered", "damp", "mossy"] as const) {
  const kit = timberKit(state);
  const atlas: Record<"base" | "normal" | "orm", sharp.OverlayOptions[]> = { base: [], normal: [], orm: [] };
  for (const name of TIMBER_NAMES) {
    const t0 = performance.now();
    const r = bakeTileDoc(kit[name].doc!);
    const ms = performance.now() - t0;
    const png = tilePngs(r.maps);
    const files: Record<string, Buffer> = { c: png.base, n: png.normal, orm: png.orm, h: png.height };
    const tag = state === "silvered" ? name : `${name}_${state}`;
    for (const [k, b] of Object.entries(files)) {
      writeFileSync(join(MAPS, `${tag}_${k}.png`), b);
      if (final) writeFileSync(join(FINAL_MAT, `${tag}_${k}.png`), b);
    }
    lines.push(`${tag}: ${(ms / 1000).toFixed(1)} s; ${r.lines.filter((l) => /^(albedo|weather|seam .*SEAM)/.test(l) || l.startsWith(`weather`)).join(" | ")}`);
    const i = cellOf(name),
      left = (i % COLS) * CELL,
      top = Math.floor(i / COLS) * CELL;
    for (const k of ["base", "normal", "orm"] as const)
      atlas[k].push({ input: await sharp(Buffer.from(png[k])).resize(CELL, CELL).png().toBuffer(), left, top });
  }
  const tex: Record<string, Buffer> = {};
  for (const k of ["base", "normal", "orm"] as const)
    tex[k] = await sharp({ create: { width: CELL * COLS, height: CELL * ROWS, channels: 3, background: k === "normal" ? "#8080ff" : "#808080" } })
      .composite(atlas[k])
      .png()
      .toBuffer();
  const mesh: Mesh = {
    positions: geo.pos,
    indices: geo.idx,
    normals: N,
    texture: { uv: U, baseColor: tex.base, metallicRoughness: tex.orm, normal: tex.normal, occlusion: 0.9, environment: true, repeat: false },
  } as unknown as Mesh;
  panels.push({ img: await shot(mesh, { fov: 38, position: [2.9, 1.7, 3.4], target: [0, 1.05, 0] }), text: `timber frame, ${state}: posts, beams, deck, carved post, thatch edge, lashing` });
  panels.push({ img: await shot(mesh, { fov: 40, position: [1.45, 1.75, 1.55], target: [0.6, 1.55, 0.45] }), text: `timber frame, ${state}: carved post, lashing, thatch edge at 1 m` });
}
for (const b of ["pole_wood", "carved_wood", "thatch"])
  if (existsSync(join(M3, `${b}.png`)))
    panels.push({ img: await sharp(join(M3, `${b}.png`)).resize(PW, PH, { fit: "contain", background: "#ffffff" }).png().toBuffer(), text: `before (M3 sheet ${b})` });
const cols = 2,
  rows = Math.ceil(panels.length / cols);
const img = await sharp({ create: { width: PW * cols, height: (PH + 28) * rows, channels: 4, background: "#fff" } })
  .composite(panels.flatMap((p, i) => [
    { input: label(p.text), left: (i % cols) * PW, top: Math.floor(i / cols) * (PH + 28) },
    { input: p.img, left: (i % cols) * PW, top: Math.floor(i / cols) * (PH + 28) + 28 },
  ]))
  .png()
  .toBuffer();
const f = join(OUT, "timber_frame.png");
writeFileSync(f, img);
copyFileSync(f, join(LOCAL, "timber_frame.png"));
if (final) copyFileSync(f, join(FINAL_SHEETS, "timber_frame.png"));
writeFileSync(join(OUT, "timber.txt"), lines.join("\n") + "\n");
console.log(lines.join("\n") + `\nsheet ${f}`);
await studio.close();
process.exit(0);
