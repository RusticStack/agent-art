// Generated shapes for the form measure: a pod extruded along z from a closed section (a designed
// section, or a dense superellipse), flat ends; optional seeded noise on the side's vertices along
// the section's normal. And a reference set of one picture per flat view made from a mesh's
// silhouettes, as the tracing service stores them. Metres; Y up, faces +Z, its left is +X.
import fs from "node:fs";
import path from "node:path";
import { createDoc, type AssetDoc } from "../../../src/core3d/doc/index.ts";
import {
  addOutline,
  addPicture,
  refsOf,
  segsFromPx,
  setScale,
  setViewFacts,
  type References,
} from "../../../src/core3d/ref/refset.ts";
import {
  designedHalf,
  type DesignParams,
} from "../../../src/core3d/soft/designed.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";
import {
  MPP,
  ORIGIN,
  SIZE,
  VIEWS,
  maskOutline,
  silhouetteMask,
} from "../soft/viewcraft.ts";

type V2 = [number, number];

/** A closed section (counter-clockwise seen from the front) from designed numbers, metres. */
export function designedSection(
  p: Partial<DesignParams>,
  at: { xc: number; w: number; yb: number; H: number },
  step = 0.02,
): V2[] {
  const half = designedHalf(p).pts;
  // the half runs from the top centre round the +u side to the bottom centre
  const right = half.map(
    ([u, v]) => [at.xc + u * at.w, at.yb + v * at.H] as V2,
  );
  const left = half
    .slice(1, -1)
    .reverse()
    .map(([u, v]) => [at.xc - u * at.w, at.yb + v * at.H] as V2);
  // clockwise as listed (top, out, down, back): reverse for counter-clockwise
  return densify([...right, ...left].reverse(), step);
}

/** A superellipse section |x/a|^n + |y/b|^n = 1 round (xc, yc), `k` points, counter-clockwise. */
export function superSection(
  xc: number,
  yc: number,
  a: number,
  b: number,
  n: number,
  k: number,
): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < k; i++) {
    const t = (2 * Math.PI * i) / k;
    const c = Math.cos(t);
    const s = Math.sin(t);
    out.push([
      xc + a * Math.sign(c) * Math.abs(c) ** (2 / n),
      yc + b * Math.sign(s) * Math.abs(s) ** (2 / n),
    ]);
  }
  return out;
}

function densify(loop: V2[], step: number): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    const n = Math.max(
      1,
      Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step),
    );
    for (let s = 0; s < n; s++)
      out.push([
        a[0] + ((b[0] - a[0]) * s) / n,
        a[1] + ((b[1] - a[1]) * s) / n,
      ]);
  }
  return out;
}

/** Seeded uniform numbers in [-1, 1]. */
export function noise(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return (s / 2 ** 32) * 2 - 1;
  };
}

/** The section extruded from z0 to z1 in `rings` steps, flat ends; `jitter` m of seeded noise on the side. */
export function extrude(
  sec: V2[],
  z0: number,
  z1: number,
  rings: number,
  opts: { jitter?: number; seed?: number; name?: string } = {},
): RegionMesh {
  const n = sec.length;
  const rnd = noise(opts.seed ?? 7);
  // section normals (outward for a counter-clockwise loop)
  const nrm = sec.map((_, i) => {
    const a = sec[(i - 1 + n) % n];
    const b = sec[(i + 1) % n];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const l = Math.hypot(ex, ey) || 1;
    return [ey / l, -ex / l] as V2;
  });
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const z = z0 + ((z1 - z0) * r) / rings;
    const inner = r > 0 && r < rings;
    for (let i = 0; i < n; i++) {
      const d = inner && opts.jitter ? opts.jitter * rnd() : 0;
      pos.push(sec[i][0] + d * nrm[i][0], sec[i][1] + d * nrm[i][1], z);
    }
  }
  for (let r = 0; r < rings; r++)
    for (let i = 0; i < n; i++) {
      const a = r * n + i;
      const b = r * n + ((i + 1) % n);
      const c = (r + 1) * n + ((i + 1) % n);
      const d = (r + 1) * n + i;
      tri.push(a, b, c, a, c, d);
      reg.push(0, 0);
    }
  // ends: a fan from the section's centre
  let cx = 0;
  let cy = 0;
  for (const p of sec) ((cx += p[0] / n), (cy += p[1] / n));
  const back = pos.length / 3;
  pos.push(cx, cy, z0);
  const front = pos.length / 3;
  pos.push(cx, cy, z1);
  for (let i = 0; i < n; i++) {
    tri.push(back, (i + 1) % n, i);
    reg.push(1);
    tri.push(front, rings * n + i, rings * n + ((i + 1) % n));
    reg.push(1);
  }
  const nm = opts.name ?? "pod";
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: [`${nm}:side`, `${nm}:ends`],
  });
}

/** One picture per flat view with the mesh's silhouette as outline "silhouette" (pictures "pic_<view>"). */
export function referencesOfMesh(dir: string, truth: RegionMesh): References {
  return refsOf(docOfMesh(dir, truth));
}

/** The tracing document behind `referencesOfMesh`. */
export function docOfMesh(dir: string, truth: RegionMesh): AssetDoc {
  let doc = createDoc({ name: "form" }).doc;
  fs.mkdirSync(dir, { recursive: true });
  for (const view of VIEWS) {
    const pic = `pic_${view}`;
    doc = addPicture(doc, {
      name: pic,
      file: path.join(dir, `${pic}.png`),
      view,
      size_px: SIZE,
    }).doc;
    doc = setScale(doc, pic, [0, 0], [100, 0], 100 * MPP).doc;
    doc = setViewFacts(doc, pic, { origin_px: ORIGIN[view] }).doc;
    doc = addOutline(doc, {
      name: "silhouette",
      picture: pic,
      closed: true,
      made_by: "mask",
      simplify_px: 1,
      segments: segsFromPx(maskOutline(silhouetteMask([truth], view))),
    }).result.doc;
  }
  return doc;
}

const AT = { xc: 3, w: 0.6, yb: -0.5, H: 1 };

/** Pictures of a pod between a lump and a box, and those two pods (x 2.4 to 3.6, z -2 to 2 m). */
export function podPair(dir: string): {
  refs: References;
  lump: RegionMesh;
  box: RegionMesh;
  pic: RegionMesh;
} {
  const pod = (p: Partial<DesignParams>) =>
    extrude(designedSection(p, AT), -2, 2, 8);
  const pic = pod({ n: 2.3, top: 0.15, belly: 0.15, side: 0.06 });
  const lump = pod({ n: 2, top: 0.05, belly: 0.05, side: 0.02 });
  const box = pod({ n: 10, top: 0.6, belly: 0.5, side: 0.4 });
  return { refs: referencesOfMesh(dir, pic), lump, box, pic };
}

/** Pictures of a smooth skin, the skin clean and with 8 mm of seeded noise (x -0.6 to 0.6, z -1 to 1 m). */
export function skinPair(dir: string): {
  refs: References;
  clean: RegionMesh;
  noisy: RegionMesh;
} {
  const sec = superSection(0, 0, 0.6, 0.45, 3, 96);
  const clean = extrude(sec, -1, 1, 50);
  const noisy = extrude(sec, -1, 1, 50, { jitter: 0.008, seed: 11 });
  return { refs: referencesOfMesh(dir, clean), clean, noisy };
}
