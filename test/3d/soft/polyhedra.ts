// Generated faceted bodies for facet body tests: convex and non-convex polyhedra as named corners
// and face loops, with the edges a viewer at a point sees (the edges of the faces turned toward it).
type V3 = [number, number, number];

export type Poly = { corners: Record<string, V3>; faces: string[][] };

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Newell normal and centroid of a face. */
export function faceNormal(P: Poly, f: string[]): { n: V3; c: V3 } {
  const pts = f.map((k) => P.corners[k]);
  const n: V3 = [0, 0, 0];
  const c: V3 = [0, 0, 0];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    for (let k = 0; k < 3; k++) c[k] += a[k] / pts.length;
  });
  return { n, c };
}

/** Faces turned toward an eye (perspective). */
export const seenFaces = (P: Poly, eye: V3) =>
  P.faces.filter((f) => {
    const { n, c } = faceNormal(P, f);
    return dot(n, sub(eye, c)) > 1e-9;
  });

/** The edges of the faces an eye sees, each once, as corner name pairs. */
export function seenEdges(P: Poly, eye: V3): string[][] {
  const out = new Map<string, string[]>();
  for (const f of seenFaces(P, eye))
    f.forEach((a, i) => {
      const b = f[(i + 1) % f.length];
      out.set(a < b ? `${a}|${b}` : `${b}|${a}`, [a, b]);
    });
  return [...out.values()];
}

/** A tapered n-sided prism along z (a pod): rings `r0` at z0 and `r1` at z1 round (cx, cy). */
export function pod(
  o: {
    n?: number;
    c?: [number, number];
    z0?: number;
    z1?: number;
    r0?: number;
    r1?: number;
    /** Turn of the corners, in corner steps (default 0.5: no corner on the axes). */
    phase?: number;
  } = {},
): Poly {
  const n = o.n ?? 8;
  const [cx, cy] = o.c ?? [2.5, -0.3];
  const ring = (z: number, r: number, tag: string) =>
    Array.from({ length: n }, (_, i) => {
      const a = ((i + (o.phase ?? 0.5)) / n) * 2 * Math.PI;
      return [
        `${tag}${i}`,
        [cx + r * Math.cos(a), cy + r * Math.sin(a), z] as V3,
      ] as const;
    });
  const A = ring(o.z0 ?? -2, o.r0 ?? 0.6, "r");
  const B = ring(o.z1 ?? 1, o.r1 ?? 0.45, "f");
  const corners = Object.fromEntries([...A, ...B]) as Record<string, V3>;
  const faces: string[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([`r${i}`, `r${j}`, `f${j}`, `f${i}`]);
  }
  faces.push(B.map(([k]) => k));
  faces.push(A.map(([k]) => k).reverse());
  return orient({ corners, faces });
}

/** An L-shaped block (not convex): its outline in x-z extruded in y from y0 to y1. */
export function lBlock(y0 = -0.3, y1 = 0.3): Poly {
  const L: [number, number][] = [
    [1, -2],
    [3, -2],
    [3, -1],
    [2, -1],
    [2, 1],
    [1, 1],
  ];
  const corners: Record<string, V3> = {};
  L.forEach(([x, z], i) => {
    corners[`b${i}`] = [x, y0, z];
    corners[`t${i}`] = [x, y1, z];
  });
  const n = L.length;
  // the top faces up; every side runs the top's edge the other way round
  let order = L.map((_, i) => i);
  const top = { corners, faces: [order.map((i) => `t${i}`)] };
  if (faceNormal(top, top.faces[0]).n[1] < 0) order = order.reverse();
  const faces: string[][] = [
    order.map((i) => `t${i}`),
    order.map((i) => `b${i}`).reverse(),
  ];
  for (let k = 0; k < n; k++) {
    const i = order[k];
    const j = order[(k + 1) % n];
    faces.push([`t${j}`, `t${i}`, `b${i}`, `b${j}`]);
  }
  return { corners, faces };
}

/**
 * The left half (x >= 0) of a faceted hull: a section (left half, top centre round to the keel
 * centre) at z = -3 and, scaled by `front`, at z = 3; closed by the centre plane.
 */
export function halfHull(front = 0.5): Poly {
  const S: [number, number][] = [
    [0, 0.5],
    [0.35, 0.45],
    [0.6, 0.3],
    [0.75, -0.05],
    [0.4, -0.4],
    [0, -0.45],
  ];
  const corners: Record<string, V3> = {};
  S.forEach(([x, y], i) => {
    corners[`a${i}`] = [x, y, -3];
    corners[`n${i}`] = [x * front, y * front, 3];
  });
  const m = S.length;
  const faces: string[][] = [
    S.map((_, i) => `n${i}`),
    S.map((_, i) => `a${i}`),
  ];
  for (let i = 0; i + 1 < m; i++)
    faces.push([`a${i}`, `a${i + 1}`, `n${i + 1}`, `n${i}`]);
  faces.push([`a${m - 1}`, `a0`, `n0`, `n${m - 1}`]);
  return orient({ corners, faces });
}

/**
 * A side body, symmetric about its own middle plane x = `cx`: a ridge on the middle plane, a top
 * falling to a shoulder, an outer side with a crease, a 45 degree chamfer down to a level belly at
 * `yb`. Three stations along z, each the middle one scaled about (cx, yb): the top ramps up from
 * the front, falls a little to the rear. Corners: `<station><k>` with station f, m, r and k = 0 the
 * ridge, 1..4 the near half (x > cx: shoulder, crease, low outer, chamfer foot), 5..8 their mirror
 * images. Faces: the strips between stations, the front and the rear.
 */
export function sideBody(
  o: { cx?: number; yb?: number; rear?: number } = {},
): Poly {
  const cx = o.cx ?? 2;
  const yb = o.yb ?? -0.5;
  const half: [number, number][] = [
    [0.35, 0.25],
    [0.55, -0.05],
    [0.6, yb + 0.15],
    [0.45, yb],
  ];
  const sec: [number, number][] = [
    [0, 0.35],
    ...half,
    ...half.map(([u, y]) => [-u, y] as [number, number]),
  ];
  // ring order round the section: ridge, near half down, far half up
  const ring = [0, 1, 2, 3, 4, 8, 7, 6, 5];
  const st: [string, number, number][] = [
    ["f", 1.6, 0.55],
    ["m", 0, 1],
    ["r", -2, o.rear ?? 0.9],
  ];
  const corners: Record<string, V3> = {};
  for (const [t, z, s] of st)
    sec.forEach(([u, y], k) => {
      corners[`${t}${k}`] = [cx + s * u, yb + s * (y - yb), z];
    });
  const faces: string[][] = [];
  for (let i = 0; i + 1 < st.length; i++)
    for (let k = 0; k < ring.length; k++) {
      const a = ring[k];
      const b = ring[(k + 1) % ring.length];
      const [p, q] = [st[i][0], st[i + 1][0]];
      faces.push([`${p}${a}`, `${p}${b}`, `${q}${b}`, `${q}${a}`]);
    }
  faces.push(ring.map((k) => `f${k}`));
  faces.push(ring.map((k) => `r${k}`));
  return orient({ corners, faces });
}

/** Turns every face outward (away from the centroid of all corners; the shapes here are star-shaped). */
function orient(P: Poly): Poly {
  const pts = Object.values(P.corners);
  const g: V3 = [0, 1, 2].map(
    (k) => pts.reduce((s, p) => s + p[k], 0) / pts.length,
  ) as V3;
  return {
    corners: P.corners,
    faces: P.faces.map((f) => {
      const { n, c } = faceNormal(P, f);
      return dot(n, sub(c, g)) < 0 ? f.slice().reverse() : f;
    }),
  };
}

/** Volume of a closed polyhedron given by its outward faces (fan per face). */
export function polyVolume(P: Poly): number {
  let v = 0;
  for (const f of P.faces) {
    const p = f.map((k) => P.corners[k]);
    for (let i = 1; i + 1 < p.length; i++)
      v += dot(p[0], cross(p[i], p[i + 1])) / 6;
  }
  return v;
}
