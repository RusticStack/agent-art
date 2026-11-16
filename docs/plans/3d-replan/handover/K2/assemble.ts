// K2 (not product code): takes the maps the released tools exported, packs occlusion and roughness
// into the kit's ORM file (R occlusion, G roughness, B metallic 0), copies the colour and normal maps
// into the kit layout, and makes the check sheet: the colour and normal maps laid 3 x 3, and the
// material on a lit sphere and a 3 x 3 plane under a sun and in shade (the studio of the 3D toolset).
// It authors no texel: it moves channels and draws the check renders.
//
//   node assemble.ts <export dir> <kit mat dir> <sheet dir> <material ...>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";

const [expDir, matDir, sheetDir, ...names] = process.argv.slice(2);
const { RECIPES } = (await import("./recipes.mjs")) as {
  RECIPES: Record<string, { tile: number }>;
};
mkdirSync(matDir, { recursive: true });
mkdirSync(sheetDir, { recursive: true });

type V3 = [number, number, number];

const raw = async (f: string) => {
  const { data, info } = await sharp(f)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
};

/** UV sphere, circumference one tile; u once round, v pole to pole. */
function sphere(r: number, nu = 96, nv = 48) {
  const pos: number[] = [],
    uv: number[] = [],
    nrm: number[] = [],
    idx: number[] = [];
  const P = (i: number, j: number): [V3, [number, number]] => {
    const th = (i / nu) * Math.PI * 2,
      ph = (j / nv) * Math.PI;
    const n: V3 = [
      Math.sin(ph) * Math.cos(th),
      Math.cos(ph),
      -Math.sin(ph) * Math.sin(th),
    ];
    return [n, [i / nu, j / nv]];
  };
  const quads: [number, number][][] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++)
      quads.push([
        [i, j],
        [i, j + 1],
        [i + 1, j + 1],
        [i + 1, j],
      ]);
  for (const q of quads)
    for (const t of [
      [0, 1, 2],
      [0, 2, 3],
    ]) {
      for (const k of t) {
        const [n, u] = P(q[k][0], q[k][1]);
        idx.push(pos.length / 3);
        pos.push(n[0] * r, n[1] * r + r, n[2] * r);
        nrm.push(...n);
        uv.push(u[0], u[1]);
      }
    }
  return { pos, uv, nrm, idx };
}

/** 3 x 3 square tiles of side s on a gentle slope (off the studio floor), each with UVs 0..1 (v down, toward -z). */
const SLOPE = 0.3;
const lift = (z: number, s: number) => 0.02 + (z + 1.5 * s) * SLOPE;
function plane(s: number) {
  const pos: number[] = [],
    uv: number[] = [],
    nrm: number[] = [],
    idx: number[] = [];
  for (let a = -1; a <= 1; a++)
    for (let b = -1; b <= 1; b++) {
      const x0 = (a - 0.5) * s,
        z0 = (b - 0.5) * s;
      const c: [number, number, number, number][] = [
        [x0, z0 + s, 0, 1],
        [x0 + s, z0 + s, 1, 1],
        [x0 + s, z0, 1, 0],
        [x0, z0, 0, 0],
      ];
      for (const t of [
        [0, 1, 2],
        [0, 2, 3],
      ])
        for (const k of t) {
          idx.push(pos.length / 3);
          pos.push(c[k][0], lift(c[k][1], s), c[k][1]);
          nrm.push(0, 1 / Math.hypot(1, SLOPE), -SLOPE / Math.hypot(1, SLOPE));
          uv.push(c[k][2], c[k][3]);
        }
    }
  return { pos, uv, nrm, idx };
}

const SUN = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: { preset: "bench" as const, strength: 0.45 },
  look: { preset: "hard_key" as const, dir: [-0.55, 0.6, 0.45] as V3 },
};
const SHADE = {
  mode: "textured" as const,
  shading: "document" as const,
  environment: "bench" as const,
  look: { preset: "flat_studio" as const, key: 0.25, top: 0.5 },
};

const studio = new Studio();
for (const name of names) {
  const tileM = RECIPES[name].tile;
  const c = readFileSync(join(expDir, `${name}_c.png`));
  const n = readFileSync(join(expDir, `${name}_n.png`));
  const ao = await raw(join(expDir, `${name}_ao.png`));
  const ro = await raw(join(expDir, `${name}_rough.png`));
  const W = ao.w,
    H = ao.h;
  const orm = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    orm[i * 3] = ao.data[i * 4];
    orm[i * 3 + 1] = ro.data[i * 4];
    orm[i * 3 + 2] = 0;
  }
  const ormPng = await sharp(orm, { raw: { width: W, height: H, channels: 3 } })
    .png()
    .toBuffer();
  // kit files: colour sRGB RGB, normal RGB, orm RGB
  await sharp(c)
    .removeAlpha()
    .png()
    .toFile(join(matDir, `${name}_c.png`));
  await sharp(n)
    .removeAlpha()
    .png()
    .toFile(join(matDir, `${name}_n.png`));
  writeFileSync(join(matDir, `${name}_orm.png`), ormPng);
  // mr for the studio: R occlusion, G roughness, B metal (same layout)
  const mr = await sharp(orm, { raw: { width: W, height: H, channels: 3 } })
    .ensureAlpha()
    .png()
    .toBuffer();
  const tiles: Buffer[] = [];
  const third = 700;
  for (const f of [c, n]) {
    const t = await sharp(f)
      .resize(234, 234, { kernel: "lanczos3" })
      .toBuffer();
    tiles.push(
      await sharp({
        create: {
          width: third,
          height: third,
          channels: 4,
          background: "#fff",
        },
      })
        .composite(
          [0, 1, 2].flatMap((i) =>
            [0, 1, 2].map((j) => ({ input: t, left: i * 233, top: j * 233 })),
          ),
        )
        .png()
        .toBuffer(),
    );
  }
  // a full-resolution crop (one quarter of the tile) so the texels can be judged
  tiles.push(
    await sharp(c)
      .extract({
        left: 0,
        top: 0,
        width: Math.round(W / 4),
        height: Math.round(H / 4),
      })
      .resize(third, third, { kernel: "nearest" })
      .png()
      .toBuffer(),
  );
  const mesh = (g: {
    pos: number[];
    uv: number[];
    nrm: number[];
    idx: number[];
  }): Mesh => ({
    positions: new Float32Array(g.pos),
    indices: new Uint32Array(g.idx),
    normals: new Float32Array(g.nrm),
    texture: {
      uv: new Float32Array(g.uv),
      baseColor: c,
      metallicRoughness: mr,
      normal: n,
      occlusion: 0.8,
      environment: true,
    },
  });
  const sph = mesh(sphere(tileM / (2 * Math.PI)));
  const pl = mesh(plane(tileM));
  const shot = async (m: Mesh, opts: object, view: string, close?: object) =>
    Buffer.from(
      (
        await studio.sheet(m, {
          ...opts,
          tile: third,
          views: [view],
          edges: false,
          ...(close ? { close } : {}),
        } as never)
      ).png,
    );
  tiles.push(await shot(sph, SUN, "30,15"));
  tiles.push(await shot(sph, SHADE, "30,15"));
  tiles.push(await shot(pl, SUN, "20,35"));
  tiles.push(
    await shot(pl, SUN, "15,55", {
      box: [
        [-tileM / 2, lift(-tileM / 2, tileM), -tileM / 2],
        [tileM / 2, lift(tileM / 2, tileM), tileM / 2],
      ],
      pad: 0,
    }),
  );
  tiles.push(await shot(pl, SHADE, "20,35"));
  // 3 x 3 sheet
  const meta = await Promise.all(tiles.map((t) => sharp(t).metadata()));
  const cw = third,
    ch = Math.max(...meta.map((m) => m.height ?? third));
  const sheet = await sharp({
    create: { width: cw * 3, height: ch * 3, channels: 4, background: "#fff" },
  })
    .composite(
      tiles.map((t, i) => ({
        input: t,
        left: (i % 3) * cw,
        top: Math.floor(i / 3) * ch,
      })),
    )
    .png()
    .toBuffer();
  writeFileSync(join(sheetDir, `${name}.png`), sheet);
  console.log(
    `${name}: kit maps ${W} x ${H}; sheet ${join(sheetDir, `${name}.png`)}`,
  );
}
await studio.close();
process.exit(0);
