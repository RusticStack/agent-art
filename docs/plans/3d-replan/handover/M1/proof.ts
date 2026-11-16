// M1 proof (not product code): bakes the stated tile materials and makes one check sheet each:
// the tile 3 x 3 from above (sun), a ground plane at eye height (1.7 m, looking 5 m ahead) in sun
// and in shade, a close view from 0.5 m, a sphere (or a cylinder for bark and rope), and the K2
// sheet of the same slot beside them. Statements only (materials.ts).
//
//   node proof.ts <round> [name ...]      (sheets and maps under C:\dev-overflow\claude-tmp\M1\evidence\<round>)
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import {
  bakeTileDoc,
  tilePngs,
} from "../../../../../src/core3d/surface/tile/index.ts";
import { MATERIALS } from "./materials.ts";

const [round, ...pick] = process.argv.slice(2);
if (!round) throw new Error("usage: node proof.ts <round> [name ...]");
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
const K2 = "C:\\dev-overflow\\claude-tmp\\K2\\final\\sheets";
mkdirSync(OUT, { recursive: true });
mkdirSync(LOCAL, { recursive: true });
const names = pick.length ? pick : Object.keys(MATERIALS);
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

/** An upright cylinder: once round is one tile across (u), its height `len` metres of tile (v). */
function cylinder(
  circ: number,
  len: number,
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
    const a = i / nu,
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
  // a low sun from ahead and to the left: rakes across the ground so relief shows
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
const TILE = 700;
const report: string[] = [];
for (const name of names) {
  const m = MATERIALS[name];
  if (!m) throw new Error(`no material ${name}`);
  const r = bakeTileDoc(m.doc);
  const files = tilePngs(r.maps);
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  for (const [k, b] of Object.entries(files))
    writeFileSync(join(dir, `${name}_${k}.png`), b);
  writeFileSync(join(dir, `${name}_reply.txt`), r.lines.join("\n") + "\n");
  report.push(`## ${name}`, ...r.lines, "");
  const [SX, SY] =
    typeof m.doc.size === "number" ? [m.doc.size, m.doc.size] : m.doc.size;
  const mesh = (g: G, repeat = true): Mesh => ({
    positions: new Float32Array(g.pos),
    indices: new Uint32Array(g.idx),
    normals: new Float32Array(g.nrm),
    texture: {
      uv: new Float32Array(g.uv),
      baseColor: files.base,
      metallicRoughness: files.orm,
      normal: files.normal,
      occlusion: 0.8,
      environment: true,
      repeat,
    },
  });
  const shot = async (mm: Mesh, opts: object, camera: object) =>
    Buffer.from(
      (
        await studio.sheet(mm, {
          ...opts,
          tile: TILE,
          views: [{ name: "v", camera }],
          edges: false,
        } as never)
      ).png,
    );
  const tiles: Buffer[] = [];
  // 1: the tile 3 x 3 from above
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
  // 2, 3: eye height, 5 m ahead, sun and shade
  const ground = mesh(plane(60, SX, SY, 24));
  const eye = { fov: 55, position: [0, 1.7, 2.5], target: [0, 0, -2.5] };
  tiles.push(await shot(ground, SUN, eye));
  tiles.push(await shot(ground, SHADE, eye));
  // 4: close view from 0.5 m
  tiles.push(
    await shot(ground, SUN, {
      fov: 50,
      position: [0, 0.5, 0.35],
      target: [0, 0, -0.1],
    }),
  );
  // 5: a sphere, or a cylinder (bark: a trunk; rope: the rope)
  if (m.body === "cylinder") {
    const ropeLike = SX < 0.5 || SY < 0.2;
    if (ropeLike) {
      const cyl = mesh(cylinder(SY, SX * 1.5, SX, true));
      tiles.push(
        await shot(cyl, SUN, {
          fov: 30,
          position: [0.22, SX * 0.75, 0.12],
          target: [0, SX * 0.75, 0],
        }),
      );
    } else {
      const cyl = mesh(cylinder(SX, SY * 1.5, SY));
      tiles.push(
        await shot(cyl, SUN, {
          fov: 40,
          position: [2.6, 1.6, 2.0],
          target: [0, 1.5, 0],
        }),
      );
    }
  } else {
    const sph = mesh(sphere(SX / (2 * Math.PI)));
    const R = SX / (2 * Math.PI);
    tiles.push(
      await shot(sph, SUN, {
        fov: 30,
        position: [R * 3.2, R * 2.4, R * 3.2],
        target: [0, R, 0],
      }),
    );
  }
  // 6: the K2 sheet of the same slot (before)
  tiles.push(
    await sharp(join(K2, `${m.before}.png`))
      .resize(TILE, TILE, { fit: "contain", background: "#ffffff" })
      .png()
      .toBuffer(),
  );
  const labels = [
    "3 x 3 from above",
    "eye height 1.7 m, sun",
    "eye height, shade",
    "close, 0.5 m",
    m.body === "cylinder" ? "cylinder" : "sphere",
    "before (K2 sheet)",
  ];
  const label = (s: string) =>
    Buffer.from(
      `<svg width="${TILE}" height="34"><rect width="100%" height="100%" fill="#1d232b"/><text x="10" y="23" font-family="Arial" font-size="18" fill="#fff">${name}: ${s}</text></svg>`,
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
  const f = join(OUT, `${name}.png`);
  writeFileSync(f, sheet);
  copyFileSync(f, join(LOCAL, `${name}.png`));
  console.log(`${name}: ${f}\n  ${r.lines.slice(0, 3).join("\n  ")}`);
}
writeFileSync(join(OUT, "replies.md"), report.join("\n"));
await studio.close();
process.exit(0);
