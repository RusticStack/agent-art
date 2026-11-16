// M3 proof (not product code), from the M2 proof: bakes the kit's material statements (kit.ts) and makes one check
// sheet each: the tile 3 x 3 from above, a ground at eye height (1.7 m, looking 5 m ahead and on to
// the horizon) in sun and in shade, a close view from 0.5 m, a sphere or a cylinder, and the M2
// sheet of the same slot. Foliage slots are card atlases: the atlas over a checker, crossed cards
// in sun and shade, a close view and the mips. Statements only (kit.ts); this file renders.
//
//   node proof.ts <round> [name ...] [--final]
//
// Maps and sheets go to C:\dev-overflow\claude-tmp\M2\evidence\<round>; with --final the maps are
// also written as the slot's files (kit\mat\<name>_c|_n|_orm|_h.png) and the sheet to final\sheets.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  bakeAtlas,
  bakeTileDoc,
  tilePngs,
} from "../../../../../src/core3d/surface/tile/index.ts";
import { KIT, ORDER } from "./kit.ts";

const args = process.argv.slice(2);
const final = args.includes("--final");
const [round, ...pick0] = args.filter((a) => a !== "--final");
if (!round)
  throw new Error("usage: node proof.ts <round> [name ...] [--final]");
const ROOT = "C:\\dev-overflow\\claude-tmp\\M3";
const OUT = join(ROOT, "evidence", round);
const LOCAL = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "..",
  "..",
  "evidence",
  "M3",
  round,
);
const FINAL_MAT = join(ROOT, "final", "kit", "mat");
const FINAL_SHEETS = join(ROOT, "final", "sheets");
const K2 = "C:\\dev-overflow\\claude-tmp\\M2\\final\\sheets";
for (const d of [OUT, LOCAL, ...(final ? [FINAL_MAT, FINAL_SHEETS] : [])])
  mkdirSync(d, { recursive: true });
const names = pick0.length ? pick0 : ORDER;
type V3 = [number, number, number];
type G = { pos: number[]; uv: number[]; nrm: number[]; idx: number[] };

/** A flat plane on y = 0 from -half to half, UVs in tiles (repeating). */
function plane(half: number, tileX: number, tileY: number, cells = 8): G {
  const g: G = { pos: [], uv: [], nrm: [], idx: [] };
  const s = (2 * half) / cells;
  for (let a = 0; a < cells; a++)
    for (let b = 0; b < cells; b++) {
      const x0 = -half + a * s,
        z0 = -half + b * s;
      const c: [number, number][] = [
        [x0, z0],
        [x0, z0 + s],
        [x0 + s, z0 + s],
        [x0 + s, z0],
      ];
      for (const t of [
        [0, 1, 2],
        [0, 2, 3],
      ])
        for (const k of t) {
          g.idx.push(g.pos.length / 3);
          g.pos.push(c[k][0], 0, c[k][1]);
          g.nrm.push(0, 1, 0);
          g.uv.push(c[k][0] / tileX, c[k][1] / tileY);
        }
    }
  return g;
}

/** A UV sphere whose circumference is one tile. */
function sphere(r: number, nu = 96, nv = 48): G {
  const g: G = { pos: [], uv: [], nrm: [], idx: [] };
  const P = (i: number, j: number): [V3, [number, number]] => {
    const th = (i / nu) * Math.PI * 2,
      ph = (j / nv) * Math.PI;
    return [
      [Math.sin(ph) * Math.cos(th), Math.cos(ph), -Math.sin(ph) * Math.sin(th)],
      [i / nu, j / nv / 2],
    ];
  };
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const q: [number, number][] = [
        [i, j],
        [i, j + 1],
        [i + 1, j + 1],
        [i + 1, j],
      ];
      for (const t of [
        [0, 1, 2],
        [0, 2, 3],
      ])
        for (const k of t) {
          const [n, u] = P(q[k][0], q[k][1]);
          g.idx.push(g.pos.length / 3);
          g.pos.push(n[0] * r, n[1] * r + r, n[2] * r);
          g.nrm.push(...n);
          g.uv.push(u[0], u[1]);
        }
    }
  return g;
}

/** An upright cylinder: once round is `circ` metres (u covers circ / tileU tiles), `len` tall. */
function cylinder(
  circ: number,
  len: number,
  tileU: number,
  tileV: number,
  uAlong = false,
  nu = 96,
  nv = 24,
): G {
  const g: G = { pos: [], uv: [], nrm: [], idx: [] };
  const r = circ / (2 * Math.PI);
  const P = (i: number, j: number): [V3, V3, [number, number]] => {
    const th = (i / nu) * Math.PI * 2;
    const n: V3 = [Math.cos(th), 0, -Math.sin(th)];
    const y = (j / nv) * len;
    const a = ((i / nu) * circ) / tileU,
      b = y / tileV;
    return [[n[0] * r, y, n[2] * r], n, uAlong ? [b, a] : [a, b]];
  };
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const q: [number, number][] = [
        [i, j],
        [i + 1, j],
        [i + 1, j + 1],
        [i, j + 1],
      ];
      for (const t of [
        [0, 1, 2],
        [0, 2, 3],
      ])
        for (const k of t) {
          const [p, n, u] = P(q[k][0], q[k][1]);
          g.idx.push(g.pos.length / 3);
          g.pos.push(...p);
          g.nrm.push(...n);
          g.uv.push(u[0], u[1]);
        }
    }
  return g;
}

const SUN = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: { preset: "bench" as const, strength: 0.45 },
  look: {
    preset: "hard_key" as const,
    dir: [-0.55, 0.45, -0.7] as V3,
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
const TILE = 600;
const shot = async (mm: Mesh, opts: object, camera: object) => {
  const s = await studio.sheet(mm, {
    ...opts,
    tile: 700,
    views: [{ name: "v", camera }],
    edges: false,
  } as never);
  const t = s.tiles[0];
  // the view's own picture (no caption), down to the sheet's tile
  return sharp(Buffer.from(s.png))
    .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
    .resize(TILE, TILE, { fit: "cover" })
    .png()
    .toBuffer();
};
const label = (name: string, s: string) =>
  Buffer.from(
    `<svg width="${TILE}" height="30"><rect width="100%" height="100%" fill="#1d232b"/><text x="8" y="21" font-family="Arial" font-size="16" fill="#fff">${name}: ${s}</text></svg>`,
  );
async function sheetOf(name: string, tiles: Buffer[], labels: string[]) {
  const sheet = await sharp({
    create: {
      width: TILE * 3,
      height: (TILE + 30) * 2,
      channels: 4,
      background: "#fff",
    },
  })
    .composite(
      tiles.flatMap((t, i) => [
        {
          input: label(name, labels[i]),
          left: (i % 3) * TILE,
          top: Math.floor(i / 3) * (TILE + 30),
        },
        {
          input: t,
          left: (i % 3) * TILE,
          top: Math.floor(i / 3) * (TILE + 30) + 30,
        },
      ]),
    )
    .png()
    .toBuffer();
  const f = join(OUT, `${name}.png`);
  writeFileSync(f, sheet);
  copyFileSync(f, join(LOCAL, `${name}.png`));
  await sharp(sheet)
    .resize(1200)
    .png()
    .toFile(join(OUT, `${name}_small.png`));
  if (final) copyFileSync(f, join(FINAL_SHEETS, `${name}.png`));
  return f;
}
const before = async (slot: string) =>
  sharp(join(K2, `${slot}.png`))
    .resize(TILE, TILE, { fit: "contain", background: "#ffffff" })
    .png()
    .toBuffer();

const stats: Record<string, unknown> = {};
for (const name of names) {
  const m = KIT[name];
  if (!m) throw new Error(`no material ${name}`);
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const t0 = performance.now();
  if (m.atlas) {
    const r = bakeAtlas(m.atlas);
    const ms = performance.now() - t0;
    const files: Record<string, Buffer> = {
      c: r.png.base,
      n: r.png.normal,
      orm: r.png.orm,
      h: r.png.height,
    };
    for (const [k, b] of Object.entries(files))
      writeFileSync(join(dir, `${name}_${k}.png`), b);
    const json = {
      size: [r.w, r.w],
      cards: r.cards.map((c) => ({
        id: c.id,
        kind: c.kind,
        rect: c.rect,
        uv: c.uv,
        pivot: c.pivot,
        pivotUv: c.pivotUv,
        size_m: c.size,
      })),
      note: "rect [x, y, w, h] in px from the top left; pivot = the root at the bottom middle; alpha test at 0.5",
    };
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(json, null, 2));
    writeFileSync(join(dir, `${name}_reply.txt`), r.lines.join("\n") + "\n");
    if (final) {
      for (const [k, b] of Object.entries(files))
        writeFileSync(join(FINAL_MAT, `${name}_${k}.png`), b);
      writeFileSync(
        join(FINAL_MAT, `${name}.json`),
        JSON.stringify(json, null, 2),
      );
    }
    stats[name] = {
      res: `${r.w} x ${r.w}`,
      ms: Math.round(ms),
      bytes: Object.fromEntries(
        Object.entries(files).map(([k, b]) => [k, b.length]),
      ),
      lines: r.lines,
    };
    // the sheet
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
    const cards = (
      list: {
        x: number;
        z: number;
        card: number;
        turn: number;
        scale: number;
      }[],
    ): G => {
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
    };
    let a = 7;
    const rnd = () => (a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const span = Math.max(...r.cards.map((c) => c.size[1])) * 5;
    const patch = Array.from({ length: 40 }, (_, i) => ({
      x: (rnd() - 0.5) * span,
      z: (rnd() - 0.5) * span,
      card: i % r.cards.length,
      turn: rnd() * Math.PI,
      scale: 0.8 + 0.4 * rnd(),
    }));
    const field = mesh(cards(patch));
    const tiles: Buffer[] = [];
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
    tiles.push(
      await sharp(
        await sharp(checker)
          .composite([{ input: r.png.base, blend: "over" }])
          .png()
          .toBuffer(),
      )
        .resize(TILE, TILE)
        .png()
        .toBuffer(),
    );
    const eye = {
      fov: 50,
      position: [0, span * 0.45, span * 0.8],
      target: [0, span * 0.06, 0],
    };
    tiles.push(await shot(field, SUN, eye));
    tiles.push(await shot(field, SHADE, eye));
    const c0 = r.cards[0];
    tiles.push(
      await shot(
        mesh(
          cards(
            r.cards.slice(0, 3).map((_, i) => ({
              x: (i - 1) * c0.size[0] * 0.6,
              z: -0.1 * i,
              card: i,
              turn: 0.3 + i * 0.9,
              scale: 1,
            })),
          ),
        ),
        SUN,
        {
          fov: 50,
          position: [0, c0.size[1] * 0.55, 0.5],
          target: [0, c0.size[1] * 0.5, 0],
        },
      ),
    );
    const mip = async (rgba: Uint8Array, level: number) => {
      const s = r.w >> level;
      const img = await sharp(Buffer.from(rgba), {
        raw: { width: r.w, height: r.w, channels: 4 },
      })
        .resize(s, s, { kernel: "cubic" })
        .raw()
        .toBuffer();
      for (let i = 0; i < s * s; i++) {
        const al = img[i * 4 + 3] >= 128 ? 255 : 0;
        if (!al) img[i * 4] = img[i * 4 + 1] = img[i * 4 + 2] = 150;
        img[i * 4 + 3] = 255;
      }
      return sharp(img, { raw: { width: s, height: s, channels: 4 } })
        .resize(TILE / 2, TILE / 2, { kernel: "nearest" })
        .png()
        .toBuffer();
    };
    tiles.push(
      await sharp({
        create: {
          width: TILE,
          height: TILE,
          channels: 4,
          background: "#969696",
        },
      })
        .composite([
          { input: await mip(r.rgba, 2), left: 0, top: 0 },
          { input: await mip(r.rgba, 3), left: TILE / 2, top: 0 },
          { input: await mip(r.rgbaUnfilled, 2), left: 0, top: TILE / 2 },
          {
            input: await mip(r.rgbaUnfilled, 3),
            left: TILE / 2,
            top: TILE / 2,
          },
        ])
        .png()
        .toBuffer(),
    );
    tiles.push(await before(m.before));
    const f = await sheetOf(name, tiles, [
      "atlas over checker, rects and pivots",
      "crossed cards, sun",
      "crossed cards, shade",
      "close, 0.5 m",
      "mips 2 | 3 cut at 0.5: filled / unfilled",
      "before (M2 sheet)",
    ]);
    console.log(`${name}: ${f}\n  ${r.lines.slice(0, 3).join("\n  ")}`);
    continue;
  }
  const doc = m.doc!;
  const r = bakeTileDoc(doc);
  const ms = performance.now() - t0;
  const png = tilePngs(r.maps);
  const files: Record<string, Buffer> = {
    c: png.base,
    n: png.normal,
    orm: png.orm,
    h: png.height,
  };
  for (const [k, b] of Object.entries(files))
    writeFileSync(join(dir, `${name}_${k}.png`), b);
  writeFileSync(join(dir, `${name}_reply.txt`), r.lines.join("\n") + "\n");
  if (final)
    for (const [k, b] of Object.entries(files))
      writeFileSync(join(FINAL_MAT, `${name}_${k}.png`), b);
  stats[name] = {
    res: `${r.maps.w} x ${r.maps.h}`,
    ms: Math.round(ms),
    bytes: Object.fromEntries(
      Object.entries(files).map(([k, b]) => [k, b.length]),
    ),
    lines: r.lines,
  };
  const [SX, SY] =
    typeof doc.size === "number" ? [doc.size, doc.size] : doc.size;
  const mesh = (g: G): Mesh => ({
    positions: new Float32Array(g.pos),
    indices: new Uint32Array(g.idx),
    normals: new Float32Array(g.nrm),
    texture: {
      uv: new Float32Array(g.uv),
      baseColor: png.base,
      metallicRoughness: png.orm,
      normal: png.normal,
      occlusion: 0.8,
      environment: true,
      repeat: true,
    },
  });
  const tiles: Buffer[] = [];
  const top = mesh(plane(1.5 * Math.max(SX, SY), SX, SY));
  tiles.push(
    await shot(top, SUN, {
      fov: 30,
      position: [
        0.001,
        (1.5 * Math.max(SX, SY)) / Math.tan((15 * Math.PI) / 180),
        0,
      ],
      target: [0, 0, 0],
    }),
  );
  const ground = mesh(plane(60, SX, SY, 24));
  const eye = { fov: 55, position: [0, 1.7, 2.5], target: [0, 0, -2.5] };
  tiles.push(await shot(ground, SUN, eye));
  tiles.push(await shot(ground, SHADE, eye));
  const body = m.body ?? "sphere";
  if (body === "trunk") {
    // a trunk: once round is one tile, close at 0.5 m
    const cyl = mesh(cylinder(SX, SY * 1.5, SX, SY));
    tiles.push(
      await shot(cyl, SUN, {
        fov: 50,
        position: [SX / (2 * Math.PI) + 0.5, 1.4, 0.15],
        target: [0, 1.3, 0],
      }),
    );
    tiles.push(
      await shot(cyl, SUN, {
        fov: 40,
        position: [2.6, 1.6, 2.0],
        target: [0, 1.5, 0],
      }),
    );
  } else {
    tiles.push(
      await shot(ground, SUN, {
        fov: 50,
        position: [0, 0.5, 0.35],
        target: [0, 0, -0.1],
      }),
    );
    if (body === "rope" || body === "pole") {
      // the tile's x along the rope or pole, y once round it
      const circ = SY;
      const cyl = mesh(cylinder(circ, SX * 1.5, SY, SX, true));
      const R = circ / (2 * Math.PI);
      tiles.push(
        await shot(cyl, SUN, {
          fov: 30,
          position: [R * 9, SX * 0.75, R * 5],
          target: [0, SX * 0.75, 0],
        }),
      );
    } else {
      const R = SX / (2 * Math.PI);
      tiles.push(
        await shot(mesh(sphere(R)), SUN, {
          fov: 30,
          position: [R * 3.2, R * 2.4, R * 3.2],
          target: [0, R, 0],
        }),
      );
    }
  }
  tiles.push(await before(m.before));
  const f = await sheetOf(name, tiles, [
    "3 x 3 from above",
    "eye height 1.7 m, sun",
    "eye height, shade",
    body === "trunk" ? "trunk, close 0.5 m" : "close, 0.5 m",
    body === "trunk" ? "trunk" : body === "sphere" ? "sphere" : `${body}`,
    "before (M2 sheet)",
  ]);
  console.log(
    `${name}: ${f} (${(ms / 1000).toFixed(1)} s)\n  ${r.lines.filter((l) => /^(tile|repetition|seam .*SEAM|macro|evened|albedo)/.test(l) || / ms\)$/.test(l)).join("\n  ")}`,
  );
}
writeFileSync(join(OUT, "stats.json"), JSON.stringify(stats, null, 2));
if (final)
  for (const [k, v] of Object.entries(stats))
    writeFileSync(
      join(ROOT, "final", `stats_${k}.json`),
      JSON.stringify(v, null, 2),
    );
await studio.close();
process.exit(0);
