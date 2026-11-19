// Mesh settings per body: a built part meshed with one chord tolerance and angle for the whole
// build, and other settings stated for bodies by name (or pattern), so a gear and a flat plate
// need not share one setting.
//   meshBodies(cad, part, { tolerance, angle, bodies: [{ match: "gear*", tolerance?, angle? }] },
//              bodyOf?)
// A face belongs to the body its name starts with (`<op>:...`), or the body `bodyOf(op)` gives
// (a feature's faces go to the body it was cut into). The library meshes afresh on every call and
// keeps no earlier triangulation, so the part is meshed once per setting in use, each face takes
// its triangles from its own setting's mesh, and where two settings meet the coarser side's edge
// is split at the finer side's points, so bodies of different settings meet without gaps. A
// part with a free-form face (a B-spline) is meshed at half the angle, as `Part.mesh` does.
// The reply lists triangles per body and names every pattern that matched nothing, with the
// nearest body names. Chamfer and round strips (`<step>:chamfer.<edge>`, `<step>:fillet.<edge>`)
// are entries of their own, `<body>/chamfer` and `<body>/round`, by the body of the edge.

import type { Cad } from "../backends/cad.ts";
import { PointWeld } from "../backends/mesh.ts";
import { nearestNames } from "../kernel/exact/errors.ts";
import type { Part } from "../kernel/exact/part.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";

export interface MeshRule {
  /** Body names or patterns ("*" any run of characters); one or a list. */
  match: string | string[];
  /** Chord tolerance, metres. */
  tolerance?: number;
  /** Angle between facets, radians. */
  angle?: number;
  /** The statement that carries the rule, for the reply. */
  from?: string;
}

export interface MeshSettings {
  tolerance: number;
  angle: number;
  bodies?: MeshRule[];
}

export interface BodyMesh {
  mesh: RegionMesh;
  /** Triangles per body, most first. */
  perBody: {
    body: string;
    triangles: number;
    tolerance: number;
    angle: number;
  }[];
  /** Reply lines: the settings, triangles per body, patterns that matched nothing. */
  lines: string[];
}

const FREE = new Set([
  "BEZIER_SURFACE",
  "BSPLINE_SURFACE",
  "OFFSET_SURFACE",
  "OTHER_SURFACE",
]);

/** A pattern with "*" as a test on names. */
export function patternTest(p: string): (s: string) => boolean {
  if (!p.includes("*")) return (s) => s === p;
  const re = new RegExp(
    `^${p
      .split("*")
      .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  );
  return (s) => re.test(s);
}

export function meshBodies(
  cad: Cad,
  part: Part,
  settings: MeshSettings,
  bodyOf: (op: string) => string = (op) => op,
): BodyMesh {
  const { tolerance, angle } = settings;
  if (!(tolerance > 0 && angle > 0))
    throw new Error(
      `mesh: tolerance ${tolerance} m and angle ${angle} rad must be above 0; give { tolerance: 0.0002, angle: 0.3 }`,
    );
  const names = part.names();
  const items = part.faces({}).items;
  const bodyOfFace = stripBodies(part, names, bodyOf);
  const bodies = [...new Set(bodyOfFace)];
  const lines: string[] = [];
  // each face's setting: the last rule (in the order given) that matches its body wins
  const setOf = names.map(() => ({ tolerance, angle, rule: -1 }));
  (settings.bodies ?? []).forEach((r, k) => {
    const pats = Array.isArray(r.match) ? r.match : [r.match];
    for (const p of pats) {
      const t = patternTest(p);
      const hit = bodies.filter(t);
      if (!hit.length) {
        lines.push(
          `mesh rule ${k} "${p}" matches no body: nothing set by it; nearest bodies ${nearestNames(p.replace(/\*/g, ""), bodies).join(", ")}${r.from ? `; stated on "${r.from}"` : ""}`,
        );
        continue;
      }
      bodyOfFace.forEach((b, i) => {
        if (t(b))
          setOf[i] = {
            tolerance: r.tolerance ?? tolerance,
            angle: r.angle ?? angle,
            rule: k,
          };
      });
    }
  });
  const anyRule = setOf.some((s) => s.rule >= 0);
  // no rule in force: the part's own mesh, as `Part.mesh` makes it
  const m = !anyRule
    ? part.mesh(tolerance, angle)
    : meshBySetting(cad, part, items, setOf);
  // regions as partMesh makes them: one per face name
  const index = new Map<string, number>();
  const regions: { name: string; op: string }[] = [];
  const faceRegion = names.map((n) => {
    if (!index.has(n)) {
      index.set(n, regions.length);
      regions.push({ name: n, op: n.split(":")[0]! });
    }
    return index.get(n)!;
  });
  const T = m.faceOfTriangle.length;
  const region = new Uint32Array(T);
  const count = new Map<string, number>();
  for (let t = 0; t < T; t++) {
    const f = Math.max(0, m.faceOfTriangle[t]!);
    region[t] = faceRegion[f]!;
    const b = bodyOfFace[f]!;
    count.set(b, (count.get(b) ?? 0) + 1);
  }
  const perBody = bodies
    .map((b) => {
      const i = bodyOfFace.indexOf(b);
      return {
        body: b,
        triangles: count.get(b) ?? 0,
        tolerance: setOf[i]!.tolerance,
        angle: setOf[i]!.angle,
      };
    })
    .sort((a, b) => b.triangles - a.triangles);
  lines.unshift(
    `mesh: ${T} triangles; ${fmtMm(tolerance)} chord, ${angle} rad for the build${(settings.bodies ?? []).length ? `, ${settings.bodies!.length} rule(s) by body` : ""}; per body: ${perBody
      .map(
        (b) =>
          `${b.body} ${b.triangles}${b.tolerance !== tolerance || b.angle !== angle ? ` (${fmtMm(b.tolerance)}, ${b.angle} rad)` : ""}`,
      )
      .join(", ")}`,
  );
  return {
    mesh: {
      positions: m.positions,
      triangles: m.triangles,
      region,
      regions,
      hardEdges: new Uint32Array(0),
    } as unknown as RegionMesh,
    perBody,
    lines,
  };
}

const fmtMm = (m: number) => `${+(m * 1000).toFixed(3)} mm`;

/** A chamfer or round strip's face (`<step>:chamfer.<edge>`, `<step>:fillet.<edge>`): its kind. */
function stripKind(name: string): "chamfer" | "round" | null {
  const role = name.slice(name.indexOf(":") + 1);
  return role.startsWith("chamfer.")
    ? "chamfer"
    : role.startsWith("fillet.")
      ? "round"
      : null;
}

/**
 * The body each face belongs to. A chamfer or round strip (a finish's, or any step's) belongs to
 * `<body>/chamfer` or `<body>/round`, the body being the one of the faces its edge ran between
 * (`chamfer.<face a>|<face b>`); a corner patch (`chamfer.corner#k`) takes the body of a strip
 * or face it meets. Every other face: `bodyOf` of its statement.
 */
function stripBodies(
  part: Part,
  names: string[],
  bodyOf: (op: string) => string,
): string[] {
  const opOf = (n: string) => n.split(":")[0]!;
  const out = names.map((n) => {
    const k = stripKind(n);
    if (!k) return bodyOf(opOf(n));
    const edge = n.slice(n.indexOf(".") + 1);
    if (!edge.includes("|")) return "";
    return `${bodyOf(opOf(edge.split("|")[0]!))}/${k}`;
  });
  if (!out.includes("")) return out;
  // corner patches: by the faces they meet (a strip first)
  const byName = new Map<string, string>();
  names.forEach((n, i) => {
    if (out[i]) byName.set(n, out[i]!);
  });
  const meets = new Map<string, string[]>();
  for (const e of part.edges({}).items) {
    const [a, b] = e.faces;
    if (a === undefined || b === undefined || a === b) continue;
    meets.getOrInsertComputed(a, () => []).push(b);
    meets.getOrInsertComputed(b, () => []).push(a);
  }
  return out.map((b, i) => {
    if (b) return b;
    const n = names[i]!;
    const k = stripKind(n)!;
    const near = (meets.get(n) ?? [])
      .map((m) => byName.get(m))
      .filter((x): x is string => !!x);
    const strip = near.find((x) => x.endsWith(`/${k}`));
    if (strip) return strip;
    const any = near[0];
    return any
      ? `${any.replace(/\/(chamfer|round)$/, "")}/${k}`
      : `${bodyOf(opOf(n))}/${k}`;
  });
}

interface FlatMesh {
  positions: Float64Array;
  triangles: Uint32Array;
  faceOfTriangle: Int32Array;
}

/**
 * The part meshed once per setting (the library meshes a whole shape per call and keeps no
 * earlier mesh), each face's triangles taken from its own setting's mesh, and the seams between
 * faces of different settings closed: an edge of the two sides is cut at the other side's points
 * on it (both sides then share one polyline; the inserted points lie on the edge's curve, within
 * the two chords of the straight side).
 */
function meshBySetting(
  cad: Cad,
  part: Part,
  items: { surface?: string }[],
  setOf: { tolerance: number; angle: number }[],
): FlatMesh {
  // as `Part.mesh`: a part with any free-form face is meshed at half the angle everywhere (per
  // face it would split one body into two meshes, and the seams round a free-form corner patch
  // do not close)
  const free = items.some((f) => FREE.has(f.surface ?? ""));
  const key = (i: number) => {
    const s = setOf[i]!;
    return `${s.tolerance}|${free ? s.angle / 2 : s.angle}`;
  };
  const keys = [...new Set(setOf.map((_, i) => key(i)))];
  const meshes = keys.map((k) => {
    const [t, a] = k.split("|").map(Number);
    return part.scope.run(() => {
      cad.clean(part.shape);
      const m = cad.mesh(part.shape, t!, a!);
      cad.clean(part.shape);
      return m;
    });
  });
  // the combined mesh, vertices welded by position
  const pos: number[] = [];
  const at = new PointWeld(
    meshes.reduce((s, m) => s + m.positions.length / 3, 0),
  );
  const vid = (x: number, y: number, z: number) => {
    const n = at.size;
    const v = at.add(x, y, z);
    if (v === n) pos.push(x, y, z);
    return v;
  };
  const tris: number[] = [];
  const face: number[] = [];
  const mask: number[] = [];
  meshes.forEach((m, g) => {
    const map = new Int32Array(m.positions.length / 3).fill(-1);
    for (let t = 0; t < m.faceOfTriangle.length; t++) {
      const f = m.faceOfTriangle[t]!;
      if (f < 0 || key(f) !== keys[g]) continue;
      for (let k = 0; k < 3; k++) {
        const v = m.triangles[t * 3 + k]!;
        if (map[v]! < 0) {
          map[v] = vid(
            m.positions[v * 3]!,
            m.positions[v * 3 + 1]!,
            m.positions[v * 3 + 2]!,
          );
        }
        tris.push(map[v]!);
        // the settings whose mesh holds this point
        mask[map[v]!] = (mask[map[v]!] ?? 0) | (1 << g);
      }
      face.push(f);
    }
  });
  closeSeams(
    pos,
    tris,
    face,
    mask,
    (f) => keys.indexOf(key(f)),
    keys.map((k) => Number(k.split("|")[0])),
  );
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tris),
    faceOfTriangle: Int32Array.from(face),
  };
}

/**
 * Open edges (used by one triangle) cut at the open-edge points of another setting that lie on
 * them (within twice the coarser of the two settings' chords of the segment, strictly between its
 * ends, and nearer the edge than a third of the triangle's height over it, so a point across a
 * narrow strip is not taken): the triangle is split into a fan from its third corner. Repeated
 * until no edge takes a point.
 */
function closeSeams(
  pos: number[],
  tris: number[],
  face: number[],
  mask: number[],
  gOf: (face: number) => number,
  tols: number[],
): void {
  const reach = 2 * Math.max(...tols) + 1e-7;
  // the coarsest chord among the settings whose mesh holds a point
  const tolOf = (v: number) => {
    let t = 0;
    for (let g = 0; g < tols.length; g++)
      if ((mask[v]! & (1 << g)) !== 0) t = Math.max(t, tols[g]!);
    return t;
  };
  for (let round = 0; round < 4; round++) {
    const use = new Map<string, number[]>();
    const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    for (let t = 0; t < tris.length / 3; t++)
      for (let k = 0; k < 3; k++) {
        const e = ek(tris[t * 3 + k]!, tris[t * 3 + ((k + 1) % 3)]!);
        const u = use.get(e);
        if (u) u.push(t);
        else use.set(e, [t]);
      }
    const openV = new Set<number>();
    const open: { t: number; k: number }[] = [];
    for (const [e, ts] of use)
      if (ts.length === 1) {
        const [a, b] = e.split(",").map(Number);
        openV.add(a!);
        openV.add(b!);
        const t = ts[0]!;
        for (let k = 0; k < 3; k++) {
          const p = tris[t * 3 + k]!;
          const q = tris[t * 3 + ((k + 1) % 3)]!;
          if (ek(p, q) === e) open.push({ t, k });
        }
      }
    if (!open.length) return;
    // a grid of the open vertices
    const cell = Math.max(reach * 4, 0.002);
    const grid = new Map<string, number[]>();
    const gk = (x: number, y: number, z: number) =>
      `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (const v of openV) {
      const k = gk(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!);
      const g = grid.get(k);
      if (g) g.push(v);
      else grid.set(k, [v]);
    }
    const splits = new Map<number, { k: number; pts: number[] }>();
    for (const { t, k } of open) {
      if (splits.has(t)) continue;
      const a = tris[t * 3 + k]!;
      const b = tris[t * 3 + ((k + 1) % 3)]!;
      const A = [pos[a * 3]!, pos[a * 3 + 1]!, pos[a * 3 + 2]!];
      const B = [pos[b * 3]!, pos[b * 3 + 1]!, pos[b * 3 + 2]!];
      const d = [B[0]! - A[0]!, B[1]! - A[1]!, B[2]! - A[2]!];
      const L2 = d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2;
      if (L2 < 1e-24) continue;
      // the triangle's height over this edge, and this edge's setting's chord
      const c = tris[t * 3 + ((k + 2) % 3)]!;
      const C = [
        pos[c * 3]! - A[0]!,
        pos[c * 3 + 1]! - A[1]!,
        pos[c * 3 + 2]! - A[2]!,
      ];
      const sc = (C[0]! * d[0]! + C[1]! * d[1]! + C[2]! * d[2]!) / L2;
      const height = Math.hypot(
        C[0]! - d[0]! * sc,
        C[1]! - d[1]! * sc,
        C[2]! - d[2]! * sc,
      );
      const tolE = tols[gOf(face[t]!)] ?? 0;
      const lo = [0, 1, 2].map((i) => Math.min(A[i]!, B[i]!) - reach);
      const hi = [0, 1, 2].map((i) => Math.max(A[i]!, B[i]!) + reach);
      const found: [number, number][] = [];
      for (
        let x = Math.floor(lo[0]! / cell);
        x <= Math.floor(hi[0]! / cell);
        x++
      )
        for (
          let y = Math.floor(lo[1]! / cell);
          y <= Math.floor(hi[1]! / cell);
          y++
        )
          for (
            let z = Math.floor(lo[2]! / cell);
            z <= Math.floor(hi[2]! / cell);
            z++
          )
            for (const v of grid.get(`${x},${y},${z}`) ?? []) {
              if (v === a || v === b || (mask[v]! & (1 << gOf(face[t]!))) !== 0)
                continue;
              const P = [
                pos[v * 3]! - A[0]!,
                pos[v * 3 + 1]! - A[1]!,
                pos[v * 3 + 2]! - A[2]!,
              ];
              const s = (P[0]! * d[0]! + P[1]! * d[1]! + P[2]! * d[2]!) / L2;
              if (s <= 1e-6 || s >= 1 - 1e-6) continue;
              const q = [
                P[0]! - d[0]! * s,
                P[1]! - d[1]! * s,
                P[2]! - d[2]! * s,
              ];
              const off = Math.hypot(q[0]!, q[1]!, q[2]!);
              if (
                off > 2 * Math.max(tolE, tolOf(v)) + 1e-7 ||
                (off > 1e-7 && off > height / 3)
              )
                continue;
              found.push([s, v]);
            }
      if (found.length)
        splits.set(t, {
          k,
          pts: found.sort((p, q) => p[0] - q[0]).map((f) => f[1]),
        });
    }
    if (!splits.size) return;
    const keep: number[] = [];
    const keepF: number[] = [];
    for (let t = 0; t < tris.length / 3; t++) {
      const sp = splits.get(t);
      if (!sp) {
        keep.push(tris[t * 3]!, tris[t * 3 + 1]!, tris[t * 3 + 2]!);
        keepF.push(face[t]!);
        continue;
      }
      const a = tris[t * 3 + sp.k]!;
      const b = tris[t * 3 + ((sp.k + 1) % 3)]!;
      const c = tris[t * 3 + ((sp.k + 2) % 3)]!;
      const chain = [a, ...sp.pts, b];
      for (const p of sp.pts) mask[p] = (mask[p] ?? 0) | (1 << gOf(face[t]!));
      for (let i = 0; i + 1 < chain.length; i++) {
        keep.push(chain[i]!, chain[i + 1]!, c);
        keepF.push(face[t]!);
      }
    }
    // copied by a loop: a spread of a mesh-sized list overflows the call stack
    tris.length = keep.length;
    for (let i = 0; i < keep.length; i++) tris[i] = keep[i]!;
    face.length = keepF.length;
    for (let i = 0; i < keepF.length; i++) face[i] = keepF[i]!;
  }
}

/**
 * The body each statement belongs to: up its chain of first inputs to the first statement of the
 * form stage (a feature's faces go to the body it was cut into). For `meshBodies`' bodyOf.
 */
export function bodyOfOps(
  ops: { id: string; stage?: string; inputs?: string[] }[],
): (op: string) => string {
  const by = new Map(ops.map((o) => [o.id, o]));
  return (id) => {
    // a statement that makes several pieces names them "<id>.<n>" (teeth, pattern copies)
    let o = by.get(id) ?? by.get(id.replace(/\.\d+$/, ""));
    for (
      let g = 0;
      o && o.stage !== "form" && o.inputs?.length && g < 1000;
      g++
    )
      o = by.get(o.inputs[0]!);
    return o?.id ?? id;
  };
}
