// Lines drawn on the panels, not built: a crease, spine, step, character line or sculpt outline
// stated with `as: "drawn"` never enters the panel layout and never cuts a cell. It is laid on the
// built panels as a 3D polyline (kernel/mesh/drape.ts), broken at facet edges with the triangle
// per stretch, with its kind (a seam, or raised / sunk by a stated height) for the surface stage to
// draw or emboss later. A craft lays them again on its joined mesh, on the body's own triangles.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { drapeLine, type DrapeStretch } from "../kernel/mesh/drape.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import type { V2 } from "./planform-field.ts";
import { thinFaces } from "../kernel/mesh/face-angles.ts";
import { roughness } from "../compare/form.ts";

/** A line drawn on a body's panels. */
export interface DrawnLine {
  /** `<op>:<statement> <name>` (the mirror copy ends `_r`). */
  name: string;
  /** A seam, or a line the surface stage raises or sinks by `by` metres. */
  kind: "seam" | "raised" | "sunk";
  by?: number;
  surface: "top" | "bottom";
  /** The plan line it was laid from, [x, z] metres (as stated, its side). */
  plan: V2[];
  /** On the facets: a stretch per triangle. */
  stretches: DrapeStretch[];
  /** Plan length that found no panel under it, metres. */
  missed: number;
}

/** The triangles of the regions named `<prefix>:...` (a body's own, in a joined mesh). */
export function regionFilter(
  mesh: RegionMesh,
  prefix: string,
): (t: number) => boolean {
  const own = mesh.regions.map((r) => r.name.startsWith(`${prefix}:`));
  return (t) => own[mesh.region[t]];
}

/**
 * Lays the stated plan lines on the mesh: each with its mirror (x negated) when `mirror` and the
 * line leaves the centre plane.
 */
export function drawLines(
  mesh: RegionMesh,
  stated: {
    name: string;
    kind: DrawnLine["kind"];
    by?: number;
    surface: "top" | "bottom";
    plan: V2[];
    mirror: boolean;
  }[],
  only?: (t: number) => boolean,
): DrawnLine[] {
  const out: DrawnLine[] = [];
  for (const s of stated) {
    const copies: [string, V2[]][] = [[s.name, s.plan]];
    if (s.mirror && s.plan.some((p) => Math.abs(p[0]) > 1e-6))
      copies.push([`${s.name}_r`, s.plan.map((p) => [-p[0], p[1]] as V2)]);
    for (const [name, plan] of copies) {
      const r = drapeLine(mesh, plan, s.surface, only);
      out.push({
        name,
        kind: s.kind,
        ...(s.by !== undefined ? { by: s.by } : {}),
        surface: s.surface,
        plan,
        stretches: r.stretches,
        missed: r.missed,
      });
    }
  }
  return out;
}

/** The same lines laid again on another mesh (a craft's joined one). */
export function redraw(
  mesh: RegionMesh,
  lines: DrawnLine[],
  only?: (t: number) => boolean,
): DrawnLine[] {
  return lines.map((d) => {
    const r = drapeLine(mesh, d.plan, d.surface, only);
    return { ...d, stretches: r.stretches, missed: r.missed };
  });
}

/**
 * The drawn lines as polylines (one per run of joined stretches), for a sheet; with a mesh each
 * stretch stands `lift` metres off its triangle (so a renderer draws it over the face it lies on).
 */
export function drawnPolylines(
  lines: DrawnLine[],
  mesh?: RegionMesh,
  lift = 0,
): Vec3[][] {
  const out: Vec3[][] = [];
  const off = (t: number): Vec3 => {
    if (!mesh || !lift) return [0, 0, 0];
    const P = mesh.positions;
    const T = mesh.triangles;
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const L = Math.hypot(n[0], n[1], n[2]) || 1;
    return [(n[0] / L) * lift, (n[1] / L) * lift, (n[2] / L) * lift];
  };
  for (const d of lines) {
    let cur: Vec3[] = [];
    for (const s0 of d.stretches) {
      const o = off(s0.tri);
      const s = {
        pts: s0.pts.map((p) => [p[0] + o[0], p[1] + o[1], p[2] + o[2]] as Vec3),
      };
      const a = s.pts[0];
      const last = cur[cur.length - 1];
      if (
        last &&
        Math.hypot(last[0] - a[0], last[1] - a[1], last[2] - a[2]) <
          Math.max(1e-6, 3 * lift)
      )
        cur.push(...s.pts.slice(1));
      else {
        if (cur.length > 1) out.push(cur);
        cur = s.pts.slice();
      }
    }
    if (cur.length > 1) out.push(cur);
  }
  return out;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

function nearLine(q: V2, l: V2[]): number {
  let d = Infinity;
  for (let i = 0; i + 1 < l.length; i++) {
    const a = l[i];
    const b = l[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const L = dx * dx + dz * dz || 1e-12;
    const t = Math.max(
      0,
      Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L),
    );
    d = Math.min(d, Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dz));
  }
  return d;
}

/**
 * Reply lines: each built line (by name, its +x half) with the flat faces under 10 degrees along it
 * and the roughness of the top facets within a band of it against the whole top; then the drawn
 * lines. So a caller sees which line to draw instead of building.
 */
export function lineCosts(
  mesh: RegionMesh,
  built: { name: string; pts: V2[] }[],
  drawn: DrawnLine[],
  size: number,
): string[] {
  const P = mesh.positions;
  const T = mesh.triangles;
  const up: number[] = [];
  const cen: V2[] = [];
  for (let t = 0; t < T.length / 3; t++) {
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const ny =
      (P[c] - P[a]) * (P[b + 2] - P[a + 2]) -
      (P[b] - P[a]) * (P[c + 2] - P[a + 2]);
    const x = (P[a] + P[b] + P[c]) / 3;
    if (ny <= 0 || x < -1e-6) continue;
    up.push(t);
    cen.push([x, (P[a + 2] + P[b + 2] + P[c + 2]) / 3]);
  }
  const radius = Math.max(0.2, Math.min(0.4, size / 4));
  const band = Math.max(0.15, size / 2);
  const whole = roughness(mesh, up, up, radius);
  const thin = thinFaces(P, T, 10).filter((f) => f.at[0] >= -1e-6);
  const groups = new Map<string, V2[][]>();
  for (const b of built) {
    const g = groups.get(b.name);
    if (g) g.push(b.pts);
    else groups.set(b.name, [b.pts]);
  }
  const parts: string[] = [];
  for (const [name, ls] of groups) {
    const d = (q: V2) => Math.min(...ls.map((l) => nearLine(q, l)));
    const nThin = thin.filter((f) => d([f.at[0], f.at[2]]) < 0.05).length;
    const tris = up.filter((_, k) => d(cen[k]) < band);
    const r = roughness(mesh, tris, up, radius);
    parts.push(
      `${name}: ${nThin} face${nThin === 1 ? "" : "s"} under 10 deg along it, roughness ${r ? r2(r.deg) : 0} deg within ${r2(band)} m of it`,
    );
  }
  const out: string[] = [];
  if (built.length || drawn.length)
    out.push(
      `lines: ${groups.size} built, ${new Set(drawn.map((d) => d.name.replace(/_r$/, ""))).size} drawn (laid on the panels, not built)${groups.size ? `; the whole top's roughness ${whole ? r2(whole.deg) : 0} deg (mean facet off a smooth fit within ${r2(radius)} m); built: ${parts.join("; ")}; a line that adds faces or roughness can be drawn instead: "as": "drawn"` : ""}`,
    );
  if (drawn.length)
    out.push(
      `drawn: ${drawn
        .filter((d) => !d.name.endsWith("_r"))
        .map(
          (d) =>
            `${d.name} (${d.kind}${d.by !== undefined ? ` ${r2(d.by)} m` : ""}, ${d.stretches.length} stretches on the ${d.surface} facets${d.missed > 1e-3 ? `, ${r2(d.missed)} m off the panels` : ""})`,
        )
        .join("; ")}`,
    );
  return out;
}
