// Test bodies for seeded faceting, generated here (no downloads): a box with chamfers, a hull
// of straight-sided sections joined by union, a smooth blob, a bent tapered tube, a hand-like
// body (palm block and five tapered tubes) and a thin plate.
import { MeshKernel, makeMesh } from "../../../src/core3d/kernel/mesh/index.ts";
import type {
  RegionMesh,
  Vec3,
} from "../../../src/core3d/kernel/mesh/index.ts";

export const k = await MeshKernel.load();

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** Splits the longest edge first until no edge is longer than h (closed meshes stay closed). */
export function refine(
  P: number[],
  T: number[],
  h: number,
): { P: number[]; T: number[] } {
  const pos = P.slice();
  const tris = T.slice();
  const key = (a: number, b: number) =>
    a < b ? a * 4194304 + b : b * 4194304 + a;
  const L = (a: number, b: number) =>
    Math.hypot(
      pos[a * 3] - pos[b * 3],
      pos[a * 3 + 1] - pos[b * 3 + 1],
      pos[a * 3 + 2] - pos[b * 3 + 2],
    );
  const et = new Map<number, number[]>();
  const addT = (t: number) => {
    for (let i = 0; i < 3; i++) {
      const kk = key(tris[t * 3 + i], tris[t * 3 + ((i + 1) % 3)]);
      const l = et.get(kk);
      if (l) l.push(t);
      else et.set(kk, [t]);
    }
  };
  const remT = (t: number) => {
    for (let i = 0; i < 3; i++) {
      const kk = key(tris[t * 3 + i], tris[t * 3 + ((i + 1) % 3)]);
      const l = et.get(kk);
      if (!l) continue;
      l.splice(l.indexOf(t), 1);
      if (!l.length) et.delete(kk);
    }
  };
  for (let t = 0; t < tris.length / 3; t++) addT(t);
  // max-heap by length (negated keys in a simple array heap)
  const hk: number[] = [];
  const hv: number[] = [];
  const push = (k2: number, v: number) => {
    let i = hk.length;
    hk.push(k2);
    hv.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hk[p] >= k2) break;
      hk[i] = hk[p];
      hv[i] = hv[p];
      i = p;
    }
    hk[i] = k2;
    hv[i] = v;
  };
  const pop = () => {
    const top = hv[0];
    const lk = hk.pop() as number;
    const lv = hv.pop() as number;
    if (hk.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= hk.length) break;
        if (c + 1 < hk.length && hk[c + 1] > hk[c]) c++;
        if (hk[c] <= lk) break;
        hk[i] = hk[c];
        hv[i] = hv[c];
        i = c;
      }
      hk[i] = lk;
      hv[i] = lv;
    }
    return top;
  };
  for (const kk of et.keys()) {
    const a = Math.floor(kk / 4194304);
    const b = kk % 4194304;
    const l = L(a, b);
    if (l > h) push(l, kk);
  }
  while (hk.length) {
    const kk = pop();
    const ts = et.get(kk);
    if (!ts || ts.length !== 2) continue;
    const a = Math.floor(kk / 4194304);
    const b = kk % 4194304;
    const m = pos.length / 3;
    pos.push(
      (pos[a * 3] + pos[b * 3]) / 2,
      (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2,
      (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2,
    );
    for (const t of ts.slice()) {
      let i = 0;
      while (!(
        (tris[t * 3 + i] === a || tris[t * 3 + i] === b) &&
        (tris[t * 3 + ((i + 1) % 3)] === a || tris[t * 3 + ((i + 1) % 3)] === b)
      ))
        i++;
      const x = tris[t * 3 + i];
      const y = tris[t * 3 + ((i + 1) % 3)];
      const z = tris[t * 3 + ((i + 2) % 3)];
      remT(t);
      tris[t * 3] = x;
      tris[t * 3 + 1] = m;
      tris[t * 3 + 2] = z;
      const t2 = tris.length / 3;
      tris.push(m, y, z);
      addT(t);
      addT(t2);
      for (const [p, q] of [
        [x, m],
        [m, y],
        [m, z],
      ]) {
        const l = L(p, q);
        if (l > h) push(l, key(p, q));
      }
    }
  }
  return { P: pos, T: tris };
}

/** A convex polyhedron from its faces' outward directions: face = points furthest along it. */
function convexFromDirections(
  points: Vec3[],
  dirs: Vec3[],
): { P: number[]; T: number[] } {
  const T: number[] = [];
  for (const d0 of dirs) {
    const d = norm(d0);
    const m = Math.max(...points.map((p) => dot(p, d)));
    const face = points
      .map((p, i) => [p, i] as [Vec3, number])
      .filter(([p]) => dot(p, d) > m - 1e-9);
    if (face.length < 3) continue;
    const c = face.reduce(
      (s, [p]) =>
        [
          s[0] + p[0] / face.length,
          s[1] + p[1] / face.length,
          s[2] + p[2] / face.length,
        ] as Vec3,
      [0, 0, 0] as Vec3,
    );
    const u = norm(sub(face[0][0], c));
    const v = cross(d, u);
    face.sort((x, y) => {
      const ax = Math.atan2(dot(sub(x[0], c), v), dot(sub(x[0], c), u));
      const ay = Math.atan2(dot(sub(y[0], c), v), dot(sub(y[0], c), u));
      return ax - ay;
    });
    for (let i = 1; i + 1 < face.length; i++)
      T.push(face[0][1], face[i][1], face[i + 1][1]);
  }
  return { P: points.flat(), T };
}

/** Box of half size a with every edge chamfered by c, skin edges about h. Region "box:body". */
export function chamferBox(a = 0.5, c = 0.08, h = 0.03): RegionMesh {
  const b = a - c;
  const pts: Vec3[] = [];
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1]) {
        pts.push(
          [sx * a, sy * b, sz * b],
          [sx * b, sy * a, sz * b],
          [sx * b, sy * b, sz * a],
        );
      }
  const dirs: Vec3[] = [];
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1])
      for (const z of [-1, 0, 1]) if (x || y || z) dirs.push([x, y, z]);
  const cv = convexFromDirections(pts, dirs);
  const r = refine(cv.P, cv.T, h);
  return makeMesh({
    positions: r.P,
    triangles: r.T,
    regionNames: ["box:body"],
  });
}

/** Thin plate: width x thickness x depth, thickness below every facet size used. */
export function thinPlate(w = 1.0, t = 0.03, d = 0.8, h = 0.04): RegionMesh {
  const pts: Vec3[] = [];
  for (const x of [-w / 2, w / 2])
    for (const y of [-t / 2, t / 2])
      for (const z of [-d / 2, d / 2]) pts.push([x, y, z]);
  const cv = convexFromDirections(pts, [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ]);
  const r = refine(cv.P, cv.T, h);
  return makeMesh({
    positions: r.P,
    triangles: r.T,
    regionNames: ["plate:body"],
  });
}

/** A closed loft through straight-sided sections (same corner count), flat caps. */
export function loft(sections: Vec3[][], name: string, h: number): RegionMesh {
  const n = sections[0].length;
  const P: number[] = [];
  for (const s of sections) for (const p of s) P.push(...p);
  const T: number[] = [];
  const S = sections.length;
  for (let i = 0; i + 1 < S; i++)
    for (let j = 0; j < n; j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      const c = (i + 1) * n + ((j + 1) % n);
      const d = (i + 1) * n + j;
      T.push(a, b, c, a, c, d);
    }
  for (const [i, flip] of [
    [0, true],
    [S - 1, false],
  ] as [number, boolean][]) {
    const c = sections[i].reduce(
      (s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n] as Vec3,
      [0, 0, 0] as Vec3,
    );
    const ci = P.length / 3;
    P.push(...c);
    for (let j = 0; j < n; j++) {
      const a = i * n + j;
      const b = i * n + ((j + 1) % n);
      if (flip) T.push(ci, b, a);
      else T.push(ci, a, b);
    }
  }
  // outward: positive volume
  let vol = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = P.slice(T[t] * 3, T[t] * 3 + 3) as Vec3;
    const b = P.slice(T[t + 1] * 3, T[t + 1] * 3 + 3) as Vec3;
    const c = P.slice(T[t + 2] * 3, T[t + 2] * 3 + 3) as Vec3;
    vol += dot(a, cross(b, c));
  }
  if (vol < 0)
    for (let t = 0; t < T.length; t += 3)
      [T[t + 1], T[t + 2]] = [T[t + 2], T[t + 1]];
  const r = refine(P, T, h);
  return makeMesh({ positions: r.P, triangles: r.T, regionNames: [name] });
}

/** Hull-like body: a wedge-nosed hood, a wing, a dorsal pod, from sections, joined by union. Symmetric about x = 0. */
export function hullBody(h = 0.05): RegionMesh {
  const hex = (z: number, w: number, top: number, keel: number): Vec3[] => [
    [0, top, z],
    [-w * 0.7, top * 0.85, z],
    [-w, top * 0.2, z],
    [-w * 0.55, -keel, z],
    [w * 0.55, -keel, z],
    [w, top * 0.2, z],
    [w * 0.7, top * 0.85, z],
  ];
  const hood = loft(
    [
      hex(-2, 0.75, 0.5, 0.45),
      hex(-0.5, 0.7, 0.5, 0.45),
      hex(1.2, 0.45, 0.35, 0.3),
      hex(2.4, 0.08, 0.12, 0.1),
    ],
    "hull:hood",
    h,
  );
  const wingSec = (x: number, chord: number, th: number): Vec3[] => [
    [x, th - 0.22, -1.4],
    [x, th * 0.6 - 0.22, -1.4 + chord],
    [x, -th * 0.6 - 0.22, -1.4 + chord],
    [x, -th - 0.22, -1.4],
  ];
  const wing = loft(
    [wingSec(-2.2, 0.9, 0.06), wingSec(0, 1.9, 0.16), wingSec(2.2, 0.9, 0.06)],
    "hull:wing",
    h,
  );
  const podSec = (z: number, w: number, y0: number, y1: number): Vec3[] => [
    [-w, y0, z],
    [-w * 0.6, y1, z],
    [w * 0.6, y1, z],
    [w, y0, z],
    [0, y0 - 0.05, z],
  ];
  const pod = loft(
    [
      podSec(-1.8, 0.3, 0.35, 0.72),
      podSec(-0.4, 0.28, 0.35, 0.68),
      podSec(0.4, 0.12, 0.35, 0.5),
    ],
    "hull:pod",
    h,
  );
  return k.combineMany("union", [hood, wing, pod], "hull");
}

/** Smooth blob from a distance field (three blended primitives). */
export function blob(resolution = 0.05): RegionMesh {
  return k.field({
    op: "blob",
    primitives: [
      { kind: "sphere", name: "core", center: [0, 0, 0], radius: 0.7 },
      {
        kind: "ellipsoid",
        name: "lobe",
        center: [0.6, 0.3, 0.1],
        radii: [0.5, 0.35, 0.4],
      },
      { kind: "sphere", name: "knob", center: [-0.4, 0.5, -0.3], radius: 0.35 },
    ],
    smoothness: 0.25,
    resolution,
  });
}

/** Swept tube along a centre line with radius r(u), round ends (or an open start sunk into a body). */
export function sweptTube(
  centre: (u: number) => Vec3,
  radius: (u: number) => number,
  name: string,
  rings = 60,
  around = 40,
  capStart = true,
): RegionMesh {
  const P: number[] = [];
  const T: number[] = [];
  const C = (u: number) => centre(Math.max(0, Math.min(1, u)));
  const tangent = (u: number) => norm(sub(C(u + 1e-4), C(u - 1e-4)));
  let ref: Vec3 = [0, 1, 0];
  const t0 = tangent(0);
  if (Math.abs(dot(ref, t0)) > 0.9) ref = [1, 0, 0];
  let uAx = norm(cross(t0, ref));
  const ringAt = (u: number, r: number, along: number) => {
    const t = tangent(u);
    uAx = norm(
      sub(uAx, [t[0] * dot(uAx, t), t[1] * dot(uAx, t), t[2] * dot(uAx, t)]),
    );
    const v = cross(t, uAx);
    const c = C(u);
    const base = P.length / 3;
    for (let j = 0; j < around; j++) {
      const th = (2 * Math.PI * j) / around;
      const d: Vec3 = [
        uAx[0] * Math.cos(th) + v[0] * Math.sin(th),
        uAx[1] * Math.cos(th) + v[1] * Math.sin(th),
        uAx[2] * Math.cos(th) + v[2] * Math.sin(th),
      ];
      P.push(
        c[0] + d[0] * r + t[0] * along,
        c[1] + d[1] * r + t[1] * along,
        c[2] + d[2] * r + t[2] * along,
      );
    }
    return base;
  };
  const capRings = 8;
  const ringIds: number[] = [];
  if (capStart)
    for (let i = capRings; i >= 1; i--) {
      const phi = (Math.PI / 2) * (i / (capRings + 1));
      ringIds.push(
        ringAt(0, radius(0) * Math.cos(phi), -radius(0) * Math.sin(phi)),
      );
    }
  for (let i = 0; i <= rings; i++)
    ringIds.push(ringAt(i / rings, radius(i / rings), 0));
  for (let i = 1; i <= capRings; i++) {
    const phi = (Math.PI / 2) * (i / (capRings + 1));
    ringIds.push(
      ringAt(1, radius(1) * Math.cos(phi), radius(1) * Math.sin(phi)),
    );
  }
  for (let i = 0; i + 1 < ringIds.length; i++)
    for (let j = 0; j < around; j++) {
      const a = ringIds[i] + j;
      const b = ringIds[i] + ((j + 1) % around);
      const c = ringIds[i + 1] + ((j + 1) % around);
      const d = ringIds[i + 1] + j;
      T.push(a, b, c, a, c, d);
    }
  const endPole = (ring: number, u: number, along: number, flip: boolean) => {
    const c = C(u);
    const t = tangent(u);
    const id = P.length / 3;
    P.push(c[0] + t[0] * along, c[1] + t[1] * along, c[2] + t[2] * along);
    for (let j = 0; j < around; j++) {
      const a = ring + j;
      const b = ring + ((j + 1) % around);
      if (flip) T.push(id, b, a);
      else T.push(id, a, b);
    }
  };
  if (capStart) endPole(ringIds[0], 0, -radius(0), true);
  else {
    // flat start
    const c = C(0);
    const id = P.length / 3;
    P.push(...c);
    for (let j = 0; j < around; j++)
      T.push(id, ringIds[0] + ((j + 1) % around), ringIds[0] + j);
  }
  endPole(ringIds[ringIds.length - 1], 1, radius(1), false);
  let vol = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = P.slice(T[t] * 3, T[t] * 3 + 3) as Vec3;
    const b = P.slice(T[t + 1] * 3, T[t + 1] * 3 + 3) as Vec3;
    const c = P.slice(T[t + 2] * 3, T[t + 2] * 3 + 3) as Vec3;
    vol += dot(a, cross(b, c));
  }
  if (vol < 0)
    for (let t = 0; t < T.length; t += 3)
      [T[t + 1], T[t + 2]] = [T[t + 2], T[t + 1]];
  return makeMesh({ positions: P, triangles: T, regionNames: [name] });
}

/** Bent tapered tube: an arc of 100 degrees, radius 0.12 tapering to 0.06. */
export const BENT = {
  centre: (u: number): Vec3 => {
    const phi = (u * (100 * Math.PI)) / 180;
    return [0.9 * Math.sin(phi), 0, 0.9 * (1 - Math.cos(phi))];
  },
  radius: (u: number) => 0.12 * (1 - 0.5 * u),
};
export function bentTube(rings = 70, around = 40): RegionMesh {
  return sweptTube(BENT.centre, BENT.radius, "tube:body", rings, around);
}
/** The bent tube's axis as stated stations (inside the tube, base past the start cap). */
export function bentAxis(stations = 7): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < stations; i++)
    out.push(BENT.centre(0.06 + (0.9 * i) / (stations - 1)));
  return out;
}

/** Hand-like body: a palm block and five tapered tubes, joined by union. Metres. */
export const HAND = {
  fingers: [
    {
      name: "hand:finger1",
      base: [-0.033, 0, 0.045],
      dir: [-0.05, 0, 1],
      length: 0.068,
      r0: 0.0085,
      r1: 0.0068,
    },
    {
      name: "hand:finger2",
      base: [-0.011, 0, 0.048],
      dir: [-0.01, 0, 1],
      length: 0.08,
      r0: 0.009,
      r1: 0.007,
    },
    {
      name: "hand:finger3",
      base: [0.011, 0, 0.048],
      dir: [0.02, 0, 1],
      length: 0.076,
      r0: 0.0088,
      r1: 0.0069,
    },
    {
      name: "hand:finger4",
      base: [0.032, 0, 0.044],
      dir: [0.07, 0, 1],
      length: 0.062,
      r0: 0.008,
      r1: 0.0062,
    },
    {
      name: "hand:thumb",
      base: [-0.048, -0.002, 0.0],
      dir: [-0.8, -0.1, 0.6],
      length: 0.06,
      r0: 0.0105,
      r1: 0.008,
    },
  ] as {
    name: string;
    base: Vec3;
    dir: Vec3;
    length: number;
    r0: number;
    r1: number;
  }[],
};
export function handBody(h = 0.004, around = 28): RegionMesh {
  const palm = chamferBoxed([0.05, 0.016, 0.05], 0.004, h, "hand:palm");
  const parts: RegionMesh[] = [palm];
  for (const f of HAND.fingers) {
    const d = norm(f.dir);
    const start: Vec3 = [
      f.base[0] - d[0] * 0.012,
      f.base[1] - d[1] * 0.012,
      f.base[2] - d[2] * 0.012,
    ];
    const L = f.length + 0.012;
    parts.push(
      sweptTube(
        (u) => [
          start[0] + d[0] * L * u,
          start[1] + d[1] * L * u,
          start[2] + d[2] * L * u,
        ],
        (u) => f.r0 + (f.r1 - f.r0) * u,
        f.name,
        Math.ceil(L / (h * 0.8)),
        around,
        false,
      ),
    );
  }
  return k.combineMany("union", parts, "hand");
}
/** Axis of each finger: from just beyond the palm to inside the tip. */
export function handAxes(stations = 4): { name: string; points: Vec3[] }[] {
  return HAND.fingers.map((f) => {
    const d = norm(f.dir);
    const pts: Vec3[] = [];
    const a = 0.014;
    const b = f.length - 0.7 * f.r1;
    for (let i = 0; i < stations; i++) {
      const s = a + ((b - a) * i) / (stations - 1);
      pts.push([
        f.base[0] + d[0] * s,
        f.base[1] + d[1] * s,
        f.base[2] + d[2] * s,
      ]);
    }
    return { name: f.name, points: pts };
  });
}

/** Box with half sizes `half` and chamfer c, one region. */
export function chamferBoxed(
  half: Vec3,
  c: number,
  h: number,
  name: string,
): RegionMesh {
  const pts: Vec3[] = [];
  const [a, b, d] = half;
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1])
        pts.push(
          [sx * a, sy * (b - c), sz * (d - c)],
          [sx * (a - c), sy * b, sz * (d - c)],
          [sx * (a - c), sy * (b - c), sz * d],
        );
  const dirs: Vec3[] = [];
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1])
      for (const z of [-1, 0, 1]) if (x || y || z) dirs.push([x, y, z]);
  const cv = convexFromDirections(pts, dirs);
  const r = refine(cv.P, cv.T, h);
  return makeMesh({ positions: r.P, triangles: r.T, regionNames: [name] });
}
