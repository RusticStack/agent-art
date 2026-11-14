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
import { loftRows, type LoftRow } from "../../../src/core3d/soft/fvloft.ts";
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

/**
 * The second craft's truth: a thick swept wing that runs out of the hull's flank into the pod
 * (lens section, thinner and lower at the pod, a stepped trailing edge), and a pod with a recessed
 * intake front and a nozzle that stands off its rear.
 */
export const TRUTH2 = {
  wing: {
    // span stations x, leading edge z, trailing edge z, thickness, middle y
    root: { x: 0.9, le: 1.4, te: -3.0, thick: 0.36, mid: -0.1 },
    step: { x: 2.0, te: -2.4 },
    tip: { x: 3.0, le: 0.0, te: -2.4, thick: 0.24, mid: -0.25 },
  },
  pod: {
    x: 3.2,
    y: -0.2,
    half: 0.42,
    height: 0.8,
    shell: [-3.6, 1.8] as V2,
    intake: { inset: 0.08, depth: 0.3 },
    nozzle: { inset: 0.12, depth: 0.45 },
  },
};

/** Lens half-thickness at chord fraction t. */
const lensH = (t: number) => Math.sin(Math.PI * t);

/** The second craft's wing (truth): rows along x, chord along z, built with the station loft. */
function wing2(): SoftBody {
  const W = TRUTH2.wing;
  const ts = [0, 0.15, 0.35, 0.5, 0.65, 0.85, 1];
  const names = ts.map((t, i) =>
    i === 0 ? "le" : i === ts.length - 1 ? "te" : `c${Math.round(t * 100)}`,
  );
  const at = (x: number) => {
    const f = (x - W.root.x) / (W.tip.x - W.root.x);
    const le = W.root.le + f * (W.tip.le - W.root.le);
    const te = x < W.step.x ? W.root.te : W.tip.te;
    const th = W.root.thick + f * (W.tip.thick - W.root.thick);
    const mid = W.root.mid + f * (W.tip.mid - W.root.mid);
    return { le, te, th, mid };
  };
  const row = (x: number, cutAt?: number): LoftRow => {
    const a = at(x);
    const te = cutAt === undefined ? a.te : W.root.te;
    let pts: V2[] = ts.map((t) => [
      (lensH(t) * a.th) / 2,
      a.le - t * (a.le - te),
    ]);
    if (cutAt !== undefined) {
      // the outboard side of the step: the inboard section cut at the new trailing edge
      const uc = (lensH((a.le - cutAt) / (a.le - W.root.te)) * a.th) / 2;
      let first = true;
      pts = pts.map((p) => {
        if (p[1] >= cutAt) return p;
        const q: V2 = [first ? uc : Math.min(p[0], uc), cutAt];
        first = false;
        return q;
      });
      pts[pts.length - 1] = [0, cutAt];
    }
    return { z: x, c: a.mid, pts, names, sharp: ts.map(() => true) };
  };
  const rows: LoftRow[] = [
    row(W.root.x),
    row(1.45),
    row(W.step.x - 1e-9),
    row(W.step.x, W.step.te),
    row(2.5),
    row(W.tip.x),
  ];
  rows[2].z = W.step.x;
  const b = loftRows("wing", rows, { start: "flat", end: "flat" });
  const P = b.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    const [x, y, z] = [P[i], P[i + 1], P[i + 2]];
    P[i] = z;
    P[i + 1] = x;
    P[i + 2] = y;
  }
  return b;
}

/** The second craft's pod (truth): hexagonal shell, recessed intake in front, a nozzle at the rear. */
function pod2(section?: V2[]): SoftBody {
  const p = TRUTH2.pod;
  const shape: V2[] = section ?? [
    [0, 1],
    [1, 0.5],
    [1, -0.5],
    [0, -1],
  ];
  const names = shape.map((_, i) => `p${i}`);
  const row = (z: number, a: number, b: number): LoftRow => ({
    z,
    c: p.x,
    pts: shape.map(([u, v]) => [u * a, p.y + v * b] as V2),
    names,
    sharp: shape.map(() => true),
  });
  const [z0, z1] = p.shell;
  const A = (k: number) => p.half * k;
  const B = (k: number) => (p.height / 2) * k;
  const front = 0.6;
  const nz = p.nozzle;
  const it = p.intake;
  const rows: LoftRow[] = [
    // nozzle, standing off the rear
    row(z0 - nz.depth, A(0.7) - nz.inset, B(0.7) - nz.inset),
    row(z0, A(0.7) - nz.inset, B(0.7) - nz.inset),
    // shell
    row(z0, A(0.7), B(0.7)),
    row(z0 + 0.8, A(1), B(1)),
    row(z1 - 1.2, A(1), B(1)),
    row(z1, A(front), B(front)),
    // intake: the rim steps in, then the inner wall runs back into the pod
    row(z1, A(front) - it.inset, B(front) - it.inset),
    row(z1 - it.depth, A(front) - it.inset, B(front) - it.inset),
  ];
  return loftRows("pod", rows, { start: "flat", end: "flat" });
}

/**
 * The third craft's truth: the second craft's wing and pod (the pod with a rounded, non-box
 * section), a hull with a hollow (concave) flank under the shoulder, two canted fins standing on
 * the hull's rear deck and two nacelles standing on the wing.
 */
export const TRUTH3 = {
  /** Hollow flank: the point between shoulder and chine, pulled in (u, v as fractions). */
  hollow: [0.8, 0.42] as V2,
  fin: {
    x: 0.55,
    cant: 15,
    root: { y: 0.28, le: -3.7, te: -5.6, thick: 0.14 },
    tip: { y: 1.3, le: -4.75, te: -5.4, thick: 0.05 },
  },
  nacelle: {
    x: 2.0,
    z: [-2.6, 0.4] as V2,
    half: 0.22,
    height: 0.3,
    sink: 0.03,
  },
  /** Pod section, half path (u, v) of the half width and half height, from the top round the +x side. */
  podSection: [
    [0, 1],
    [0.55, 0.85],
    [0.95, 0.35],
    [1, -0.3],
    [0.7, -0.85],
    [0, -0.95],
  ] as V2[],
};

/** The second craft's wing top surface height at (x, z) (lens, piecewise linear like its rows). */
export function wing2Top(x: number, z: number): number {
  const W = TRUTH2.wing;
  const f = (x - W.root.x) / (W.tip.x - W.root.x);
  const le = W.root.le + f * (W.tip.le - W.root.le);
  const te = x < W.step.x ? W.root.te : W.tip.te;
  const th = W.root.thick + f * (W.tip.thick - W.root.thick);
  const mid = W.root.mid + f * (W.tip.mid - W.root.mid);
  const ts = [0, 0.15, 0.35, 0.5, 0.65, 0.85, 1];
  const t = Math.min(1, Math.max(0, (le - z) / (le - te)));
  let h = 0;
  for (let i = 1; i < ts.length; i++)
    if (t <= ts[i]) {
      const g = (t - ts[i - 1]) / (ts[i] - ts[i - 1]);
      h = lensH(ts[i - 1]) + g * (lensH(ts[i]) - lensH(ts[i - 1]));
      break;
    }
  return mid + (h * th) / 2;
}

/** The third craft's fin (truth): a wedge standing on the hull's rear deck, canted out. */
function fin3(): SoftBody {
  const F = TRUTH3.fin;
  const ts = [0, 0.2, 1];
  const hs = [0, 1, 0];
  const names = ["le", "c20", "te"];
  const cant = Math.tan((F.cant * Math.PI) / 180);
  const cos = Math.cos((F.cant * Math.PI) / 180);
  const row = (k: number): LoftRow => {
    const y = F.root.y + k * (F.tip.y - F.root.y);
    const le = F.root.le + k * (F.tip.le - F.root.le);
    const te = F.root.te + k * (F.tip.te - F.root.te);
    const half = (F.root.thick + k * (F.tip.thick - F.root.thick)) / 2 / cos;
    return {
      z: y,
      c: F.x + cant * (y - F.root.y),
      pts: ts.map((t, i) => [hs[i] * half, le - t * (le - te)] as V2),
      names,
      sharp: [true, true, true],
    };
  };
  const b = loftRows("fin", [row(0), row(0.5), row(1)], {
    start: "flat",
    end: "flat",
  });
  const P = b.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    const [y, z] = [P[i + 1], P[i + 2]];
    P[i + 1] = z;
    P[i + 2] = y;
  }
  const T = b.mesh.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const x = T[t + 1];
    T[t + 1] = T[t + 2];
    T[t + 2] = x;
  }
  return b;
}

/** The third craft's nacelle (truth): a lens body whose base follows the wing's top surface. */
function nacelle3(): SoftBody {
  const N = TRUTH3.nacelle;
  const names = ["top", "upper", "edge", "lower", "keel"];
  const zs = [N.z[0], N.z[0] + 0.4, -1.1, N.z[1] - 0.7, N.z[1] - 0.25];
  const k = [0.8, 1, 1, 0.8, 0.35];
  const rows: LoftRow[] = zs.map((z, i) => {
    const a = N.half * k[i];
    const yb = wing2Top(N.x, z) - N.sink;
    const H = N.sink + N.height * k[i];
    return {
      z,
      c: N.x,
      pts: [
        [0, yb + H],
        [0.6 * a, yb + 0.86 * H],
        [a, yb + 0.5 * H],
        [0.6 * a, yb + 0.14 * H],
        [0, yb],
      ] as V2[],
      names,
      sharp: names.map(() => true),
    };
  });
  return loftRows("nacelle", rows, {
    start: "flat",
    end: {
      kind: "point",
      length: 0.25,
      apex: [N.x, wing2Top(N.x, N.z[1]) + 0.05],
    },
  });
}

/** The parts of the craft (each its own body). `v2`: the second craft (swept thick wing, stepped pod). */
export function craftParts(
  opts: { fin?: number; podY?: number; v2?: boolean; v3?: boolean } = {},
): Record<string, SoftBody> {
  const T = TRUTH;
  const hs = T.hull.stations;
  const half = spineHalf(T.hull.shoulder, T.hull.spine);
  if (opts.v3)
    half.splice(4, 0, [TRUTH3.hollow[0], TRUTH3.hollow[1] * T.hull.shoulder]);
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
  if (opts.v3)
    return {
      hull,
      canopy,
      pod: pod2(TRUTH3.podSection),
      wing: wing2(),
      fin: fin3(),
      nacelle: nacelle3(),
    };
  if (opts.v2) return { hull, canopy, pod: pod2(), wing: wing2(), fin };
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
    /** The second craft (TRUTH2): adds `front_wing`, `back_nozzle`, `front_intake`. */
    v2?: boolean;
    /**
     * The third craft (TRUTH3, implies v2): adds `<view>_fin` and `<view>_nacelle` in every view,
     * and the pod's outlines are the pod alone.
     */
    v3?: boolean;
  } = {},
): CraftSet {
  const v2 = opts.v2 || opts.v3;
  const parts = craftParts({
    fin: opts.fin,
    podY: opts.podY,
    v2,
    v3: opts.v3,
  });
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
        ...(opts.v3 ? both("nacelle") : []),
      ],
      hull: [m("hull")],
      canopy: [m("canopy")],
      pod:
        (view === "front" || view === "back") && !opts.v3
          ? [m("pod"), m("fin")]
          : [m("pod")],
    };
    if (opts.v3) {
      sets.fin = [m("fin")];
      sets.nacelle = [m("nacelle")];
    }
    if (view === "top") sets.wing = [m("wing")];
    if (v2 && view === "front") {
      sets.wing = [m("wing")];
      sets.intake = [regionsOf(m("pod"), ["pod:nose"])];
    }
    if (v2 && view === "back") {
      // the nozzle alone: the pod's rear end and the band behind the shell
      sets.nozzle = [regionsOf(m("pod"), ["pod:tail"])];
    }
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

/** The triangles of the named regions only (for an outline of one part of a body). */
export function regionsOf(m: RegionMesh, names: string[]): RegionMesh {
  const want = new Set(
    m.regions
      .map((r, i) => (names.includes(r.name) ? i : -1))
      .filter((i) => i >= 0),
  );
  const tri: number[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (want.has(m.region[t]))
      tri.push(
        m.triangles[t * 3],
        m.triangles[t * 3 + 1],
        m.triangles[t * 3 + 2],
      );
  return {
    ...m,
    triangles: Uint32Array.from(tri),
    region: new Uint32Array(tri.length / 3),
  };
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
