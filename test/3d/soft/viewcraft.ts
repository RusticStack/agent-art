// A generated craft-like body for the view-driven bodies: a hull with a raised spine and shoulders,
// a canopy bubble on it, an outboard pod with a fin, and a wing plate between hull and pod. Its
// four orthographic renders (top, left, front, back) are rasterised silhouettes, and their mask
// borders become the accepted outlines of a reference set, as the tracing service stores them.
// Metres; Y up, faces +Z, its left is +X.
import fs from "node:fs";
import path from "node:path";
import { createDoc, type AssetDoc } from "../../../src/core3d/doc/index.ts";
import {
  orthoProjector,
  fillTriangles,
  viewAngles,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import {
  addOutline,
  addPicture,
  refsOf,
  segsFromPx,
  setScale,
  setViewFacts,
  type References,
} from "../../../src/core3d/ref/refset.ts";
import { maskLoops, simplifyLoop } from "../../../src/core3d/ref/maskborder.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import type { SoftBody } from "../../../src/core3d/soft/types.ts";
import {
  makeMesh,
  type RegionMesh,
} from "../../../src/core3d/kernel/mesh/types.ts";

type V2 = [number, number];
type V3 = [number, number, number];

/** True values of the generated craft, for the error numbers. */
export const TRUTH = {
  length: 12,
  hull: {
    // z, half width, bottom, top (spine top)
    stations: [
      [-6, 0.9, -0.5, 0.7],
      [-3, 1.25, -0.75, 1.0],
      [1, 1.2, -0.75, 1.05],
      [4, 0.75, -0.55, 0.7],
      [5.6, 0.3, -0.25, 0.25],
    ] as [number, number, number, number][],
    shoulder: 0.6,
    spine: 0.25,
    nose: 6,
  },
  canopy: { z: [-0.6, 2.6] as V2, half: 0.4, rise: 0.5 },
  pod: { x: 3.2, y: -0.2, z: [-3.6, 1.8] as V2, half: 0.42, height: 0.8 },
  fin: { tilt: 20, root: [3.2, 0.2] as V2 },
  wing: { y: -0.15, thick: 0.18 },
};

/** Half shape of the spine family, as fromviews.ts states it (shoulder s, spine w). */
function spineHalf(s: number, w: number): V2[] {
  const deck = s + 0.15 * (1 - s);
  return [
    [0, 1],
    [w, 1],
    [w + 0.08, deck],
    [1, s],
    [1, 0.35 * s],
    [0.4, 0],
    [0, 0],
  ];
}

function fullSection(half: V2[], hw: number, b: number, t: number, cx = 0) {
  const pts: V2[] = half.map(([u, v]) => [cx + u * hw, b + v * (t - b)]);
  for (let i = half.length - 2; i >= 1; i--)
    pts.push([cx - half[i][0] * hw, b + half[i][1] * (t - b)]);
  return pts;
}

/** The parts of the craft (each its own body). */
export function craftParts(
  opts: { fin?: number; podY?: number } = {},
): Record<string, SoftBody> {
  const T = TRUTH;
  const hs = T.hull.stations;
  const half = spineHalf(T.hull.shoulder, T.hull.spine);
  const hull = buildSkin("hull", {
    spine: {
      start: [0, 0, hs[0][0]],
      dir: [0, 0, 1],
      length: hs[hs.length - 1][0] - hs[0][0],
    },
    sections: hs.map(([z, hw, b, t]) => ({
      at: z - hs[0][0],
      points: fullSection(half, hw, b, t),
    })),
    ends: {
      start: "flat",
      end: {
        kind: "point",
        length: T.hull.nose - hs[hs.length - 1][0],
        apex: [0, 0],
      },
    },
    detail: 0.1,
  });
  // canopy: a lens bubble whose foot sits below the hull's top surface
  const c = T.canopy;
  const zc = [
    c.z[0],
    c.z[0] + 0.6,
    (c.z[0] + c.z[1]) / 2,
    c.z[1] - 0.5,
    c.z[1],
  ];
  const hc = [0.08, 0.32, c.half, 0.3, 0.06];
  const rc = [0.05, 0.42, c.rise, 0.35, 0.05];
  const canopy = buildSkin("canopy", {
    spine: { start: [0, 0, zc[0]], dir: [0, 0, 1], length: zc[4] - zc[0] },
    sections: zc.map((z, i) => {
      const base = 0.85;
      return {
        at: z - zc[0],
        points: [
          [0, base + 0.2 + rc[i]],
          [hc[i] * 0.6, base + 0.2 + rc[i] * 0.8],
          [hc[i], base],
          [hc[i] * 0.5, base - 0.15],
          [0, base - 0.2],
          [-hc[i] * 0.5, base - 0.15],
          [-hc[i], base],
          [-hc[i] * 0.6, base + 0.2 + rc[i] * 0.8],
        ] as V2[],
      };
    }),
    detail: 0.08,
  });
  const p = T.pod;
  const py = opts.podY ?? p.y;
  const zp = [p.z[0], p.z[0] + 0.8, p.z[1] - 1.2, p.z[1]];
  const sp = [0.7, 1, 1, 0.45];
  const pod = buildSkin("pod", {
    spine: { start: [0, 0, zp[0]], dir: [0, 0, 1], length: zp[3] - zp[0] },
    sections: zp.map((z, i) => {
      const a = p.half * sp[i];
      const b = (p.height / 2) * sp[i];
      return {
        at: z - zp[0],
        points: [
          [p.x, py + b],
          [p.x + a, py + b * 0.5],
          [p.x + a, py - b * 0.5],
          [p.x, py - b],
          [p.x - a, py - b * 0.5],
          [p.x - a, py + b * 0.5],
        ] as V2[],
      };
    }),
    ends: { end: { kind: "point", length: 0.5, apex: [p.x, py] } },
    detail: 0.08,
  });
  const wy = T.wing.y;
  const wing = buildSkin("wing", {
    sections: [],
    plate: {
      outline: [
        [0.8, wy, 1.6],
        [p.x - 0.2, wy, 0.4],
        [p.x - 0.2, wy, -2.6],
        [0.8, wy, -3.2],
      ],
      thickness: T.wing.thick,
      edge: { taper: 0.05 },
    },
  });
  const tilt = ((opts.fin ?? T.fin.tilt) * Math.PI) / 180;
  const [rx, ry] = T.fin.root;
  const L = 1.0;
  const fin = buildSkin("fin", {
    sections: [],
    plate: {
      outline: [
        [rx, ry, -3.2],
        [rx + L * Math.sin(tilt), ry + L * Math.cos(tilt), -3.0],
        [rx + L * Math.sin(tilt), ry + L * Math.cos(tilt), -2.5],
        [rx, ry, -1.6],
      ],
      thickness: 0.08,
    },
  });
  return { hull, canopy, pod, wing, fin };
}

/** Mirror a body's mesh to -x (positions only, for silhouettes). */
export function mirrored(m: RegionMesh): RegionMesh {
  const pos = Float64Array.from(m.positions);
  for (let i = 0; i < pos.length; i += 3) pos[i] = -pos[i];
  const tri = Uint32Array.from(m.triangles);
  for (let i = 0; i < tri.length; i += 3) {
    const t = tri[i + 1];
    tri[i + 1] = tri[i + 2];
    tri[i + 2] = t;
  }
  return { ...m, positions: pos, triangles: tri };
}

export const VIEWS = ["top", "left", "front", "back"] as const;
export const MPP = 0.01;
export const SIZE: V2 = [1600, 1500];
export const ORIGIN: Record<string, P2> = {
  top: [800, 750],
  left: [800, 750],
  front: [800, 750],
  back: [800, 750],
};

/** A mask (0/255) of several meshes in a view, at the picture's pixels. */
export function silhouetteMask(
  meshes: RegionMesh[],
  view: string,
  opts: { elevation?: number } = {},
): Uint8Array {
  const [az, el] = viewAngles(view) as [number, number];
  const pr = orthoProjector(
    az,
    el + (opts.elevation ?? 0),
    MPP,
    ORIGIN[view],
    false,
  );
  const g = { x0: 0, y0: 0, k: 1, w: SIZE[0], h: SIZE[1] };
  const tris: P2[][] = [];
  for (const m of meshes) {
    const P = m.positions;
    const T = m.triangles;
    for (let t = 0; t < T.length; t += 3)
      tris.push(
        [0, 1, 2].map((k) => {
          const v = T[t + k];
          return pr.px([P[v * 3], P[v * 3 + 1], P[v * 3 + 2]] as V3);
        }),
      );
  }
  const m = fillTriangles(g, tris);
  for (let i = 0; i < m.length; i++) m[i] = m[i] ? 255 : 0;
  return m;
}

/** The mask's largest border as stored outline segments (px). */
export function maskOutline(mask: Uint8Array, tolPx = 0.6): number[][] {
  const loops = maskLoops({ width: SIZE[0], height: SIZE[1], a: mask });
  if (!loops.length) throw new Error("empty mask");
  const sides = simplifyLoop(loops[0].pts, tolPx);
  return sides.map((s) =>
    s.through
      ? [s.from[0], s.from[1], s.to[0], s.to[1], s.through[0], s.through[1]]
      : [s.from[0], s.from[1], s.to[0], s.to[1]],
  );
}

export type CraftSet = {
  doc: AssetDoc;
  refs: References;
  parts: Record<string, SoftBody>;
  state: string;
};

/**
 * The reference set: one picture per view (names "pic_<view>"), outlines "silhouette" and
 * `<view>_hull`, `<view>_canopy`, `<view>_pod`, `top_wing`. `origin`: store the world origin (else the tools find it).
 */
export function craftReferences(
  dir: string,
  opts: {
    origin?: boolean;
    elevation?: number;
    /** false: render front and back from above but do not state it on the pictures. */
    stateElevation?: boolean;
    fin?: number;
    podY?: number;
  } = {},
): CraftSet {
  const parts = craftParts({ fin: opts.fin, podY: opts.podY });
  const m = (n: string) => parts[n].mesh;
  const both = (n: string) => [m(n), mirrored(m(n))];
  let doc = createDoc({ name: "viewcraft" }).doc;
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
    const el = view === "front" || view === "back" ? opts.elevation : undefined;
    if (opts.origin)
      doc = setViewFacts(doc, pic, { origin_px: ORIGIN[view] }).doc;
    if (el && opts.stateElevation !== false)
      doc = setViewFacts(doc, pic, { elevation: el }).doc;
    const sets: Record<string, RegionMesh[]> = {
      all: [
        m("hull"),
        m("canopy"),
        ...both("pod"),
        ...both("wing"),
        ...both("fin"),
      ],
      hull: [m("hull")],
      canopy: [m("canopy")],
      pod:
        view === "front" || view === "back" ? [m("pod"), m("fin")] : [m("pod")],
    };
    if (view === "top") sets.wing = [m("wing")];
    for (const [name, meshes] of Object.entries(sets)) {
      // in the side view only the near pod is seen; its outline is the pod's
      const segs = maskOutline(silhouetteMask(meshes, view, { elevation: el }));
      doc = addOutline(doc, {
        name: name === "all" ? "silhouette" : `${view}_${name}`,
        picture: pic,
        closed: true,
        made_by: "mask",
        simplify_px: 1,
        segments: segsFromPx(segs),
      }).result.doc;
    }
  }
  const docFile = path.join(dir, "trace.asset.json");
  fs.writeFileSync(docFile, JSON.stringify(doc));
  const state = path.join(dir, "trace.json");
  fs.writeFileSync(state, JSON.stringify({ doc: docFile }));
  return { doc, refs: refsOf(doc), parts, state };
}

/** Several meshes as one (regions kept, not joined): the whole craft with mirrored copies. */
export function wholeCraft(parts: Record<string, SoftBody>): RegionMesh {
  const list: RegionMesh[] = [];
  for (const [n, b] of Object.entries(parts)) {
    list.push(b.mesh);
    if (n !== "hull" && n !== "canopy") list.push(mirrored(b.mesh));
  }
  return concat(list);
}

export function concat(list: RegionMesh[]): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const names: string[] = [];
  for (const m of list) {
    const base = pos.length / 3;
    const r0 = names.length;
    for (const v of m.positions) pos.push(v);
    for (const t of m.triangles) tri.push(t + base);
    for (const r of m.region) reg.push(r + r0);
    names.push(...m.regions.map((r) => r.name));
  }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}
