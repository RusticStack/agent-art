// M1 proof (not product code): the leaf card atlas. One sheet: the atlas over a checker, cards
// standing as crossed quads on a ground in sun and in shade, a close view, the mips with and
// without the edge fill, and the K2 sheet beside them.
//
//   node atlas-proof.ts <round>
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  bakeAtlas,
  type AtlasDoc,
} from "../../../../../src/core3d/surface/tile/index.ts";

export const LEAF_ATLAS: AtlasDoc = {
  resolution: 1024,
  padding_px: 8,
  seed: 3,
  cards: [
    { id: "spray", kind: "leaf_spray", size_mm: [300, 460] },
    {
      id: "spray_b",
      kind: "leaf_spray",
      size_mm: [260, 380],
      seed: 9,
      colours: ["#3a5220", "#4f6a2a", "#6a8034"],
    },
    { id: "fern", kind: "fern_frond", size_mm: [300, 560] },
    { id: "grass", kind: "grass_tuft", size_mm: [260, 300] },
    { id: "needles", kind: "needle_twig", size_mm: [260, 420] },
  ],
};

const round = process.argv[2];
if (!round) throw new Error("usage: node atlas-proof.ts <round>");
const OUT = join("C:\\dev-overflow\\claude-tmp\\M1\\evidence", round);
const LOCAL = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "..",
  "evidence",
  "M1",
  round,
);
mkdirSync(join(OUT, "leaf_atlas"), { recursive: true });
mkdirSync(LOCAL, { recursive: true });
const r = bakeAtlas(LEAF_ATLAS);
for (const [k, b] of Object.entries(r.png))
  writeFileSync(join(OUT, "leaf_atlas", `leaf_atlas_${k}.png`), b);
writeFileSync(
  join(OUT, "leaf_atlas", "leaf_atlas_reply.txt"),
  r.lines.join("\n") + "\n",
);
console.log(r.lines.join("\n"));

type G = { pos: number[]; uv: number[]; nrm: number[]; idx: number[] };
/** Two crossed upright quads per card, root on the ground at (x, z). */
function cards(
  list: { x: number; z: number; card: number; turn: number; scale: number }[],
): G {
  const g: G = { pos: [], uv: [], nrm: [], idx: [] };
  for (const p of list) {
    const c = r.cards[p.card];
    const [w, h] = [c.size[0] * p.scale, c.size[1] * p.scale];
    const [u0, v0, u1, v1] = c.uv;
    for (const a of [p.turn, p.turn + Math.PI / 2]) {
      const dx = (Math.cos(a) * w) / 2,
        dz = (Math.sin(a) * w) / 2;
      const nx = -Math.sin(a),
        nz = Math.cos(a);
      const q = [
        [p.x - dx, 0, p.z - dz, u0, v1],
        [p.x + dx, 0, p.z + dz, u1, v1],
        [p.x + dx, h, p.z + dz, u1, v0],
        [p.x - dx, h, p.z - dz, u0, v0],
      ];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        g.idx.push(g.pos.length / 3);
        g.pos.push(q[k][0], q[k][1], q[k][2]);
        g.nrm.push(nx, 0.25, nz);
        g.uv.push(q[k][3], q[k][4]);
      }
    }
  }
  return g;
}
const studio = new Studio();
const TILE = 700;
const mesh = (g: G): Mesh => ({
  positions: new Float32Array(g.pos),
  indices: new Uint32Array(g.idx),
  normals: new Float32Array(g.nrm),
  texture: {
    uv: new Float32Array(g.uv),
    baseColor: r.png.base,
    metallicRoughness: r.png.orm,
    normal: r.png.normal,
    occlusion: 0.8,
    environment: true,
    alphaTest: 0.5,
  },
});
type V3 = [number, number, number];
const SUN = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: { preset: "bench" as const, strength: 0.45 },
  look: {
    preset: "hard_key" as const,
    dir: [-0.55, 0.6, 0.5] as V3,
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
const shot = async (m: Mesh, opts: object, camera: object) =>
  Buffer.from(
    (
      await studio.sheet(m, {
        ...opts,
        tile: TILE,
        views: [{ name: "v", camera }],
        edges: false,
      } as never)
    ).png,
  );
const rr = (s: number) => {
  let a = s;
  return () => (a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
};
const rnd = rr(7);
const patch = Array.from({ length: 40 }, (_, i) => ({
  x: (rnd() - 0.5) * 2.4,
  z: (rnd() - 0.5) * 2.4,
  card: i % r.cards.length,
  turn: rnd() * Math.PI,
  scale: 0.8 + 0.4 * rnd(),
}));
const field = mesh(cards(patch));
const tiles: Buffer[] = [];
// 1: the atlas over a checker (alpha shows as the checker)
const checker = await sharp(
  Buffer.from(
    `<svg width="${r.w}" height="${r.w}"><defs><pattern id="c" width="32" height="32" patternUnits="userSpaceOnUse"><rect width="32" height="32" fill="#bbb"/><rect width="16" height="16" fill="#ddd"/><rect x="16" y="16" width="16" height="16" fill="#ddd"/></pattern></defs><rect width="100%" height="100%" fill="url(#c)"/>${r.cards
      .map(
        (c) =>
          `<rect x="${c.rect[0]}" y="${c.rect[1]}" width="${c.rect[2]}" height="${c.rect[3]}" fill="none" stroke="#e33" stroke-width="2"/><circle cx="${c.pivot[0]}" cy="${c.pivot[1]}" r="6" fill="#e33"/>`,
      )
      .join("")}</svg>`,
  ),
)
  .png()
  .toBuffer();
const atlasOver = await sharp(checker)
  .composite([{ input: r.png.base, blend: "over" }])
  .png()
  .toBuffer();
tiles.push(await sharp(atlasOver).resize(TILE, TILE).png().toBuffer());
// 2, 3: crossed cards at eye height in sun and shade
const eye = { fov: 50, position: [0, 1.7, 3.2], target: [0, 0.2, 0] };
tiles.push(await shot(field, SUN, eye));
tiles.push(await shot(field, SHADE, eye));
// 4: close, 0.5 m
tiles.push(
  await shot(
    mesh(
      cards([
        { x: 0, z: 0, card: 0, turn: 0.3, scale: 1 },
        { x: 0.2, z: -0.15, card: 2, turn: 1.2, scale: 1 },
        { x: -0.2, z: 0.05, card: 4, turn: 2, scale: 1 },
      ]),
    ),
    SUN,
    {
      fov: 50,
      position: [0, 0.35, 0.6],
      target: [0, 0.22, 0],
    },
  ),
);
// 5: mips 2 and 3 of the cut-out (alpha 0.5) over grey: with the fill (top) and without (bottom)
const mip = async (rgba: Uint8Array, level: number) => {
  const s = r.w >> level;
  const img = await sharp(Buffer.from(rgba), {
    raw: { width: r.w, height: r.w, channels: 4 },
  })
    .resize(s, s, { kernel: "cubic" })
    .raw()
    .toBuffer();
  // cut out at 0.5 as an alpha test does, over mid grey
  for (let i = 0; i < s * s; i++) {
    const a = img[i * 4 + 3] >= 128 ? 255 : 0;
    if (!a) img[i * 4] = img[i * 4 + 1] = img[i * 4 + 2] = 150;
    img[i * 4 + 3] = 255;
  }
  return sharp(img, { raw: { width: s, height: s, channels: 4 } })
    .resize(TILE / 2, TILE / 2, { kernel: "nearest" })
    .png()
    .toBuffer();
};
const mips = await sharp({
  create: { width: TILE, height: TILE, channels: 4, background: "#969696" },
})
  .composite([
    { input: await mip(r.rgba, 2), left: 0, top: 0 },
    { input: await mip(r.rgba, 3), left: TILE / 2, top: 0 },
    { input: await mip(r.rgbaUnfilled, 2), left: 0, top: TILE / 2 },
    { input: await mip(r.rgbaUnfilled, 3), left: TILE / 2, top: TILE / 2 },
  ])
  .png()
  .toBuffer();
tiles.push(mips);
tiles.push(
  await sharp(
    join(
      "C:\\dev-overflow\\claude-tmp\\K2\\final\\sheets",
      "canopy_leaves.png",
    ),
  )
    .resize(TILE, TILE, { fit: "contain", background: "#ffffff" })
    .png()
    .toBuffer(),
);
const labels = [
  "atlas over checker, rects and pivots (red)",
  "crossed cards, eye height, sun",
  "crossed cards, shade",
  "close, 0.5 m",
  "mips 2 | 3 cut at 0.5: filled (top), unfilled (bottom)",
  "before (K2 canopy_leaves sheet)",
];
const label = (s: string) =>
  Buffer.from(
    `<svg width="${TILE}" height="34"><rect width="100%" height="100%" fill="#1d232b"/><text x="10" y="23" font-family="Arial" font-size="18" fill="#fff">leaf_atlas: ${s}</text></svg>`,
  );
const sheet = await sharp({
  create: {
    width: TILE * 3,
    height: (TILE + 34) * 2,
    channels: 4,
    background: "#fff",
  },
})
  .composite(
    tiles.flatMap((t, i) => [
      {
        input: label(labels[i]),
        left: (i % 3) * TILE,
        top: Math.floor(i / 3) * (TILE + 34),
      },
      {
        input: t,
        left: (i % 3) * TILE,
        top: Math.floor(i / 3) * (TILE + 34) + 34,
      },
    ]),
  )
  .png()
  .toBuffer();
const f = join(OUT, "leaf_atlas.png");
writeFileSync(f, sheet);
copyFileSync(f, join(LOCAL, "leaf_atlas.png"));
console.log(f);
await studio.close();
process.exit(0);
