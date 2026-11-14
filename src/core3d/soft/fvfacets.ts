// The faceted look on view-driven bodies: a `from_views` body, a bridge or a whole craft given as
// flat facets of irregular triangles and quads between kept lines, sized by a stated edge length,
// instead of long strips along the stations. The body is meshed finer first when its own edges are
// too long, then faceted by the seeded method with its named creases (and every edge sharper than
// `crease` degrees, and every border between bodies) kept as lines. The reply gives the facets, the
// smallest angle, how far the kept lines and the surface moved.
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import { nearestOnMesh } from "./weld.ts";
import { finerFor } from "./facet-body.ts";
import { seededFacetBody } from "./join.ts";
import type { SoftBody } from "./types.ts";

/** `facets: { method: "seeded", size, ... }` on a from_views body, a bridge or a craft. */
export interface SeededLook {
  method: "seeded";
  /** Facet edge length, metres. */
  size: number;
  /** 0 even .. 1 uneven facet sizes (default 0.5). */
  uneven?: number;
  seed?: number;
  /** Edges sharper than this many degrees stay creases (default 30). */
  crease?: number;
}

/**
 * `facets: { method: "panels", size, tolerance }` on a from_views body or a bridge: flat faces
 * between straight creases. Each panel between two kept corner lines and two kept stations is one
 * or two flat faces; a station or a corner line stays where the surface bends more than
 * `tolerance` metres (default 3 % of the size) or where the panel would grow past `size`.
 */
export interface PanelLook {
  method: "panels";
  /** Panel length along the body, metres. */
  size: number;
  /** Largest gap allowed between a flat face and the smooth body, metres. */
  tolerance?: number;
}

export function isPanelLook(f: unknown): f is PanelLook {
  return (
    typeof f === "object" &&
    f !== null &&
    (f as { method?: string }).method === "panels"
  );
}

/** The loft's facet options for a from_views `facets` value (not the seeded look). */
export function facetOpts(
  f: number | { size: number; tol?: number } | PanelLook,
): { size: number; tol?: number; panels?: boolean } {
  if (typeof f === "number") return { size: f };
  if (isPanelLook(f))
    return {
      size: f.size,
      ...(f.tolerance !== undefined ? { tol: f.tolerance } : {}),
      panels: true,
    };
  return f;
}

export function isSeededLook(f: unknown): f is SeededLook {
  return (
    typeof f === "object" &&
    f !== null &&
    (f as { method?: string }).method === "seeded"
  );
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** The body as seeded facets (see the module comment). */
export function seededLook(
  op: string,
  body: SoftBody,
  look: SeededLook,
): { body: SoftBody; words: string[]; ok: boolean } {
  if (!(look.size > 0))
    return {
      body,
      ok: false,
      words: [
        `facets: size must be over 0 m: { "method": "seeded", "size": 0.3 }`,
      ],
    };
  const kept = body.lines
    .filter((l) => l.kind === "crease" && l.points.length >= 2)
    .map((l) => ({ name: l.name, points: l.points }));
  const fine = finerFor(body, look.size);
  let r: ReturnType<typeof seededFacetBody>;
  try {
    r = seededFacetBody(null, fine.body, {
      size: look.size,
      uneven: look.uneven ?? 0.5,
      seed: look.seed ?? 1,
      creaseDeg: look.crease ?? 30,
      ...(kept.length ? { lines: kept } : {}),
    });
  } catch (e) {
    const tris = fine.body.mesh.triangles.length / 3;
    const big = /call stack/i.test((e as Error).message);
    return {
      body,
      ok: false,
      words: [
        `facets (seeded, size ${look.size} m) refused, the body is kept as lofted: ${(e as Error).message}${big ? ` (the skin meshed finer for this size has ${tris} triangles, more than the seeded method takes in one piece: state the facets on each body instead, { "facets": { "method": "seeded", "size": ${look.size} } } in its spec, or a larger size)` : ""}`,
      ],
    };
  }
  const ok = r.mesh.check?.ok ?? false;
  // the kept lines: how far their points are from the faceted surface
  let lineGap = 0;
  for (const l of kept)
    for (const p of l.points)
      lineGap = Math.max(lineGap, nearestOnMesh(r.mesh, p).d);
  const rep = r.facet;
  const words = [
    `facets (seeded, size ${look.size} m, uneven ${look.uneven ?? 0.5}): ${rep.facets} flat facets, ${rep.triangles} triangles, smallest angle ${rep.smallestAngle.toFixed(1)} deg, ${ok ? "closed and valid" : `NOT valid: ${r.mesh.check?.message ?? ""}`}; surface moved at most ${r3(rep.deviation.max)} m (mean ${r3(rep.deviation.mean)} m); ${kept.length} named crease line(s) kept (largest gap ${r3(lineGap)} m), every edge sharper than ${look.crease ?? 30} deg kept`,
    ...(fine.words ? [fine.words] : []),
  ];
  if (!ok) return { body, ok, words };
  const out: SoftBody = {
    ...body,
    mesh: r.mesh,
    report: body.report,
  };
  delete out.structure;
  delete out.param;
  void op;
  return { body: out, ok, words };
}
