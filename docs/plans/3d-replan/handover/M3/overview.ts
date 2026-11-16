// M3 proof (not product code): the family overviews. All ground materials tiled side by side as
// strips on one plane at eye height (1.7 m), in a low sun and in shade; all woods on one row of
// posts with a board in front of each, in the same light. Maps from a round's folder or the final
// kit folder. An optional picture (a look reference kept outside the repository) is put beside the
// ground views, scaled to the same height; it is never copied anywhere else.
//
//   node overview.ts <round | final> [--beside <picture>]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import { KIT } from "./kit.ts";

const args = process.argv.slice(2);
const round = args[0];
const bi = args.indexOf("--beside");
const beside = bi >= 0 ? args[bi + 1] : undefined;
const ROOT = "C:\\dev-overflow\\claude-tmp\\M3";
const OUT = join(ROOT, round === "final" ? "final" : join("evidence", round));
mkdirSync(OUT, { recursive: true });
const mapOf = (name: string, k: string) =>
  round === "final"
    ? join(ROOT, "final", "kit", "mat", `${name}_${k}.png`)
    : join(ROOT, "evidence", round, name, `${name}_${k}.png`);
const sizeOf = (name: string): [number, number] => {
  const s = KIT[name].doc!.size;
  return typeof s === "number" ? [s, s] : s;
};

const GROUND = [
  "forest_floor",
  "forest_floor_b",
  "trail_dirt",
  "trail_dirt_b",
  "bank_earth",
  "moss_ground",
  "moss_ground_b",
  "mud",
  "stream_bed",
];
/** Woods: the tile axis the grain runs along. */
const WOODS: [string, "x" | "y"][] = [
  ["giant_bark", "y"],
  ["giant_bark_grey", "y"],
  ["bark", "y"],
  ["pole_wood", "x"],
  ["planks", "x"],
  ["carved_wood", "y"],
];
const PPM = 160; // texels a metre in the composed textures

/** One region: `w` x `h` metres of the material, tiled from its maps at PPM, grain turned to run along the region's v when `turn`. */
async function region(
  name: string,
  k: string,
  w: number,
  h: number,
  turn: boolean,
) {
  const [sx, sy] = sizeOf(name);
  const [tw, th] = turn ? [sy, sx] : [sx, sy];
  let img = sharp(mapOf(name, k));
  if (turn) img = img.rotate(90);
  const tile = await img
    .resize(
      Math.max(8, Math.round(tw * PPM)),
      Math.max(8, Math.round(th * PPM)),
    )
    .removeAlpha()
    .png()
    .toBuffer();
  const W = Math.round(w * PPM),
    H = Math.round(h * PPM);
  const tm = await sharp(tile).metadata();
  const parts: sharp.OverlayOptions[] = [];
  for (let y = 0; y < H; y += tm.height!)
    for (let x = 0; x < W; x += tm.width!)
      parts.push({ input: tile, left: x, top: y });
  const big = await sharp({
    create: {
      width: W + tm.width!,
      height: H + tm.height!,
      channels: 3,
      background: "#000",
    },
  })
    .composite(parts)
    .png()
    .toBuffer();
  return sharp(big)
    .extract({ left: 0, top: 0, width: W, height: H })
    .png()
    .toBuffer();
}
async function compose(
  regions: {
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    turn: boolean;
  }[],
  W: number,
  H: number,
) {
  const out: Record<string, Buffer> = {};
  for (const k of ["c", "n", "orm"]) {
    const parts: sharp.OverlayOptions[] = [];
    for (const r of regions)
      parts.push({
        input: await region(r.name, k, r.w, r.h, r.turn),
        left: Math.round(r.x * PPM),
        top: Math.round(r.y * PPM),
      });
    out[k] = await sharp({
      create: {
        width: Math.round(W * PPM),
        height: Math.round(H * PPM),
        channels: 3,
        background: k === "n" ? "#8080ff" : "#808080",
      },
    })
      .composite(parts)
      .png()
      .toBuffer();
  }
  return out;
}

type G = { pos: number[]; uv: number[]; nrm: number[]; idx: number[] };
const quad = (g: G, p: number[][], n: number[], uv: number[][]) => {
  for (const t of [
    [0, 1, 2],
    [0, 2, 3],
  ])
    for (const k of t) {
      g.idx.push(g.pos.length / 3);
      g.pos.push(...p[k]);
      g.nrm.push(...n);
      g.uv.push(...uv[k]);
    }
};
const meshOf = (g: G, m: Record<string, Buffer>): Mesh => ({
  positions: new Float32Array(g.pos),
  indices: new Uint32Array(g.idx),
  normals: new Float32Array(g.nrm),
  texture: {
    uv: new Float32Array(g.uv),
    baseColor: m.c,
    metallicRoughness: m.orm,
    normal: m.n,
    occlusion: 0.8,
    environment: true,
    repeat: false,
  },
});

const LOW_SUN = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: { preset: "bench" as const, strength: 0.35 },
  look: {
    preset: "hard_key" as const,
    dir: [-0.8, 0.32, -0.5] as [number, number, number],
    ground: false as const,
  },
};
const SHADE = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: { preset: "bench" as const, strength: 0.6 },
  look: {
    preset: "flat_studio" as const,
    key: 0.12,
    top: 0.3,
    ground: false as const,
  },
};
const studio = new Studio();
const shot = async (
  mm: Mesh,
  opts: object,
  camera: object,
  w = 900,
  h = 600,
) => {
  const s = await studio.sheet(mm, {
    ...opts,
    tile: 900,
    views: [{ name: "v", camera }],
    edges: false,
  } as never);
  const t = s.tiles[0];
  return sharp(Buffer.from(s.png))
    .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
    .resize(w, h, { fit: "cover" })
    .png()
    .toBuffer();
};
const label = (s: string, w: number) =>
  Buffer.from(
    `<svg width="${w}" height="26"><rect width="100%" height="100%" fill="#1d232b"/><text x="8" y="18" font-family="Arial" font-size="15" fill="#fff">${s}</text></svg>`,
  );

// ---- ground: strips along -z, 1.4 m wide, 20 m deep
const SW = 1.4,
  DEPTH = 20;
const gW = GROUND.length * SW;
const gm = await compose(
  GROUND.map((name, i) => ({
    name,
    x: i * SW,
    y: 0,
    w: SW,
    h: DEPTH,
    turn: false,
  })),
  gW,
  DEPTH,
);
const g: G = { pos: [], uv: [], nrm: [], idx: [] };
const steps = 20;
for (let a = 0; a < steps; a++)
  for (let b = 0; b < steps; b++) {
    const x0 = (a / steps) * gW,
      x1 = ((a + 1) / steps) * gW,
      z0 = (b / steps) * DEPTH,
      z1 = ((b + 1) / steps) * DEPTH;
    const P = (x: number, z: number) => [x - gW / 2, 0, -z];
    const U = (x: number, z: number) => [x / gW, z / DEPTH];
    quad(
      g,
      [P(x0, z0 - 8), P(x1, z0 - 8), P(x1, z1 - 8), P(x0, z1 - 8)],
      [0, 1, 0],
      [U(x0, z0), U(x1, z0), U(x1, z1), U(x0, z1)],
    );
  }
const ground = meshOf(g, gm);
const eye = { fov: 62, position: [0, 1.7, 7.5], target: [0, 0, -3] };
const gSun = await shot(ground, LOW_SUN, eye, 1200, 600);
const gShade = await shot(ground, SHADE, eye, 1200, 600);
const names = Buffer.from(
  `<svg width="1200" height="26"><rect width="100%" height="100%" fill="#2a313b"/>${GROUND.map((n, i) => `<text x="${8 + (i * 1200) / GROUND.length}" y="18" font-family="Arial" font-size="12" fill="#fff">${n}</text>`).join("")}</svg>`,
);
const top = await shot(
  ground,
  LOW_SUN,
  { fov: 40, position: [0, 11, 8.5], target: [0, 0, 6] },
  1200,
  400,
);
const gParts: sharp.OverlayOptions[] = [
  {
    input: label(
      "ground, eye height 1.7 m, low sun (strips left to right as named below)",
      1200,
    ),
    left: 0,
    top: 0,
  },
  { input: gSun, left: 0, top: 26 },
  { input: label("ground, eye height, shade", 1200), left: 0, top: 626 },
  { input: gShade, left: 0, top: 652 },
  { input: names, left: 0, top: 1252 },
  { input: top, left: 0, top: 1278 },
];
let gWidth = 1200;
if (beside) {
  const ref = await sharp(beside).resize({ height: 600 }).png().toBuffer();
  const rm = await sharp(ref).metadata();
  gParts.push(
    {
      input: label("look reference (not in the repository)", rm.width!),
      left: 1200,
      top: 0,
    },
    { input: ref, left: 1200, top: 26 },
  );
  gWidth += rm.width!;
}
await sharp({
  create: { width: gWidth, height: 1678, channels: 3, background: "#fff" },
})
  .composite(gParts)
  .png()
  .toFile(join(OUT, "overview_ground_eye.png"));
console.log(join(OUT, "overview_ground_eye.png"));

// ---- woods: a post (0.75 m round, 2 m tall) and a board (0.3 x 1.8 m) in front of each
const CIRC = 0.75,
  TALL = 2,
  BW = 0.3,
  BL = 1.8;
const RW = Math.max(CIRC, BW),
  RH = Math.max(TALL, BL);
const wm = await compose(
  WOODS.flatMap(([name, along], i) => [
    { name, x: i * RW * 2, y: 0, w: RW, h: RH, turn: along === "x" },
    { name, x: i * RW * 2 + RW, y: 0, w: RW, h: RH, turn: along === "x" },
  ]),
  WOODS.length * RW * 2,
  RH,
);
const AW = WOODS.length * RW * 2;
const w: G = { pos: [], uv: [], nrm: [], idx: [] };
const gap = 0.95;
WOODS.forEach((_, i) => {
  const cx = (i - (WOODS.length - 1) / 2) * gap;
  const r = CIRC / (2 * Math.PI);
  const u0 = (i * RW * 2) / AW;
  const nu = 32;
  for (let k = 0; k < nu; k++)
    for (let j = 0; j < 8; j++) {
      const a0 = (k / nu) * Math.PI * 2,
        a1 = ((k + 1) / nu) * Math.PI * 2;
      const y0 = (j / 8) * TALL,
        y1 = ((j + 1) / 8) * TALL;
      const P = (a: number, y: number) => [
        cx + Math.cos(a) * r,
        y,
        -1 - Math.sin(a) * r,
      ];
      const U = (a: number, y: number) => [
        u0 + ((a / (Math.PI * 2)) * CIRC) / AW,
        1 - y / RH,
      ];
      const nm = [Math.cos((a0 + a1) / 2), 0, -Math.sin((a0 + a1) / 2)];
      quad(w, [P(a0, y0), P(a1, y0), P(a1, y1), P(a0, y1)], nm, [
        U(a0, y0),
        U(a1, y0),
        U(a1, y1),
        U(a0, y1),
      ]);
    }
  // the board lies on the ground in front, its length toward the camera (grain along it)
  const bu0 = (i * RW * 2 + RW) / AW;
  const bx0 = cx - BW / 2,
    bx1 = cx + BW / 2,
    z0 = -0.6,
    z1 = -0.6 + BL;
  const B = (x: number, z: number) => [x, 0.04, z];
  const BU = (x: number, z: number) => [bu0 + (x - bx0) / AW, (z - z0) / RH];
  quad(
    w,
    [B(bx0, z1), B(bx1, z1), B(bx1, z0), B(bx0, z0)],
    [0, 1, 0],
    [BU(bx0, z1), BU(bx1, z1), BU(bx1, z0), BU(bx0, z0)],
  );
});
const woods = meshOf(w, wm);
const wcam = { fov: 55, position: [0.3, 1.6, 5.2], target: [0, 0.8, -0.6] };
const wSun = await shot(woods, LOW_SUN, wcam, 1200, 700);
const wShade = await shot(woods, SHADE, wcam, 1200, 700);
const wnames = Buffer.from(
  `<svg width="1200" height="26"><rect width="100%" height="100%" fill="#2a313b"/><text x="8" y="18" font-family="Arial" font-size="13" fill="#fff">left to right: ${WOODS.map((x) => x[0]).join(", ")} (post 0.75 m round; board 0.3 x 1.8 m, grain along it)</text></svg>`,
);
await sharp({
  create: {
    width: 1200,
    height: 26 * 3 + 1400,
    channels: 3,
    background: "#fff",
  },
})
  .composite([
    {
      input: label("woods on posts and boards, low sun", 1200),
      left: 0,
      top: 0,
    },
    { input: wSun, left: 0, top: 26 },
    { input: label("woods, shade", 1200), left: 0, top: 726 },
    { input: wShade, left: 0, top: 752 },
    { input: wnames, left: 0, top: 1452 },
  ])
  .png()
  .toFile(join(OUT, "overview_woods.png"));
console.log(join(OUT, "overview_woods.png"));
await studio.close();
process.exit(0);
