// P6.1 (use package, not product code): the model through each picture's own view, rendered at
// k times the picture's pixels, once in clay with feature edges and once in its colours or texture,
// each written as its own PNG of the same size as the picture scaled by k. Also every body's box in
// picture pixels, so per-part crops can be cut. No picture is named here: the caller passes files.
//
//   import { renderViews } from "./views.ts";
//   await renderViews(studio, { clay, colour, colourOpts }, views, out, { k: 2, bodies });
//
// views: [{ name, file, flat: { view, mpp, origin } } | { name, file, basis }]
//   (basis: a solved point camera: P, r, u, f, F, cx, cy; the picture's own pixels)
// Writes <out>/<name>/pic.png, clay.png, col.png, meta.json ({ k, width, height, picture size,
// bodies: { name: [x, y, w, h] picture px, visible share } }).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { lookCameraOf } from "../../../../../src/core3d/surface/guide.ts";
import {
  viewAngles,
  viewBasis,
} from "../../../../../src/core3d/compare/project.ts";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

type V3 = [number, number, number];
export type Basis = {
  P: V3;
  r: V3;
  u: V3;
  f: V3;
  F: number;
  cx: number;
  cy: number;
};
export type PicView = {
  name: string;
  file: string;
  flat?: {
    view: string;
    mpp: number;
    origin: [number, number];
    flip?: boolean;
  };
  basis?: Basis;
  /** far plane distance for the perspective camera, metres (default 0.4: a weapon) */
  distance?: number;
  /** sheet options for this view's colour render only (light, look), merged over the shared ones */
  colourExtra?: Record<string, unknown>;
};

const dot = (a: number[], b: number[]) =>
  a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** A point in metres to picture pixels through the view. Flat views: world axes as the sheet's. */
export function project(v: PicView, p: V3): [number, number] | null {
  if (v.basis) {
    const B = v.basis;
    const d = [p[0] - B.P[0], p[1] - B.P[1], p[2] - B.P[2]];
    const z = dot(d, B.f);
    if (z <= 1e-6) return null;
    return [B.cx + (B.F * dot(d, B.r)) / z, B.cy - (B.F * dot(d, B.u)) / z];
  }
  // the flat views as the picture sheet projects them (compare/project.ts)
  const f = v.flat!;
  const ang = viewAngles(f.view as never);
  if (!ang) throw new Error(`views: no flat view "${f.view}"`);
  const { right, up } = viewBasis(ang[0], ang[1]);
  const s = f.flip ? -1 : 1;
  return [
    f.origin[0] + (s * dot(p, right)) / f.mpp,
    f.origin[1] - dot(p, up) / f.mpp,
  ];
}

/** Every body's box in picture pixels: from its vertices, kept when it is at least minPx wide or tall. */
export function bodyBoxes(
  v: PicView,
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  triBody: string[],
  minPx = 10,
): Record<string, [number, number, number, number]> {
  const box = new Map<string, number[]>();
  for (let t = 0; t < triangles.length / 3; t++) {
    const b = triBody[t]!;
    let a = box.get(b);
    if (!a) box.set(b, (a = [Infinity, Infinity, -Infinity, -Infinity]));
    for (let c = 0; c < 3; c++) {
      const i = triangles[t * 3 + c]! * 3;
      const q = project(v, [
        positions[i]!,
        positions[i + 1]!,
        positions[i + 2]!,
      ]);
      if (!q) continue;
      a[0] = Math.min(a[0]!, q[0]);
      a[1] = Math.min(a[1]!, q[1]);
      a[2] = Math.max(a[2]!, q[0]);
      a[3] = Math.max(a[3]!, q[1]);
    }
  }
  const out: Record<string, [number, number, number, number]> = {};
  for (const [b, a] of box)
    if (
      Number.isFinite(a[0]!) &&
      Math.max(a[2]! - a[0]!, a[3]! - a[1]!) >= minPx
    )
      out[b] = [a[0]!, a[1]!, a[2]! - a[0]!, a[3]! - a[1]!].map(
        (x) => Math.round(x * 10) / 10,
      ) as [number, number, number, number];
  return out;
}

type StudioLike = {
  sheet(
    mesh: unknown,
    opts: Record<string, unknown>,
  ): Promise<{
    png: Uint8Array;
    tiles: { name: string; x: number; y: number; w: number; h: number }[];
  }>;
};

export async function renderViews(
  studio: StudioLike,
  meshes: {
    clay: unknown;
    colour: unknown;
    colourOpts: Record<string, unknown>;
    clayOpts?: Record<string, unknown>;
  },
  views: PicView[],
  out: string,
  opts: {
    k?: number;
    bodies?: {
      positions: ArrayLike<number>;
      triangles: ArrayLike<number>;
      triBody: string[];
    };
  } = {},
) {
  const k = opts.k ?? 2;
  const done: string[] = [];
  for (const v of views) {
    const meta = await sharp(v.file).metadata();
    const W = meta.width as number;
    const H = meta.height as number;
    const dir = path.join(out, v.name);
    fs.mkdirSync(dir, { recursive: true });
    const view = v.basis
      ? (() => {
          const c = lookCameraOf(v.basis as never, W, H, v.distance ?? 0.4);
          return {
            name: v.name,
            camera: {
              fov: c.fov,
              matrix: c.matrix,
              projection: c.projection,
              aspect: c.aspect,
            },
          };
        })()
      : v.flat!.view;
    const reference = {
      file: v.file,
      view,
      overlay: false,
      gap: false,
      ...(v.flat
        ? {
            mpp: v.flat.mpp,
            origin: v.flat.origin,
            ...(v.flat.flip ? { flip: true } : {}),
          }
        : {}),
    };
    const tile = Math.round(H * k);
    const shots: [string, unknown, Record<string, unknown>][] = [
      [
        "clay",
        meshes.clay,
        { mode: "clay", edges: "feature", ...(meshes.clayOpts ?? {}) },
      ],
      [
        "col",
        meshes.colour,
        { ...meshes.colourOpts, ...(v.colourExtra ?? {}) },
      ],
    ];
    for (const [i, [label, mesh, o]] of shots.entries()) {
      const s = await studio.sheet(mesh, { ...o, tile, views: [], reference });
      const ref = s.tiles.find((t) => t.name === "reference")!;
      const mod = s.tiles.find(
        (t) => t.name !== "reference" && t.name !== "overlay",
      )!;
      const buf = Buffer.from(s.png);
      if (i === 0)
        await sharp(buf)
          .extract({ left: ref.x, top: ref.y, width: ref.w, height: ref.h })
          .png()
          .toFile(path.join(dir, "pic.png"));
      await sharp(buf)
        .extract({ left: mod.x, top: mod.y, width: mod.w, height: mod.h })
        .png()
        .toFile(path.join(dir, `${label}.png`));
      if (i === 0) {
        const boxes = opts.bodies
          ? bodyBoxes(
              v,
              opts.bodies.positions,
              opts.bodies.triangles,
              opts.bodies.triBody,
            )
          : {};
        fs.writeFileSync(
          path.join(dir, "meta.json"),
          JSON.stringify(
            {
              k: ref.w / W,
              width: ref.w,
              height: ref.h,
              picture: [W, H],
              bodies: boxes,
            },
            null,
            1,
          ),
        );
      }
    }
    done.push(`${v.name}: ${dir} (${Math.round(W * k)} x ${tile} px)`);
    console.log(done[done.length - 1]);
  }
  return done;
}
