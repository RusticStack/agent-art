// Triangle meshes for the look service: the in-memory shape, readers for mesh files, facts.
import fs from "node:fs";
import path from "node:path";

/**
 * Positions in metres (x, y, z per vertex), triangle indices, optional sRGB colour (0..1) per
 * triangle. Optional: a region per triangle with its names (for close-ups and marks), hard edges
 * as vertex pairs, and the glTF bytes it came from (for the textured mode).
 */
export type Mesh = {
  positions: Float32Array | Float64Array | number[];
  indices: Uint32Array | number[];
  faceColors?: Float32Array | number[] | null;
  region?: Uint32Array | number[];
  regionNames?: string[];
  hardEdges?: Uint32Array | number[];
  /** Folds the document calls soft, vertex pairs (a rails body's `rails.soft`): smooth with `shading: "document"`. */
  softEdges?: Uint32Array | number[];
  /**
   * Shading normals per triangle corner (9 numbers per triangle). With them the sheet shades
   * smoothly inside each face (an exact solid's own normals); without them every facet is flat.
   */
  normals?: Float32Array | number[];
  /**
   * Material per region name, e.g. `{ "gl:pane": "glass" }` (the hard kinds' `regionMaterials`).
   * "glass" is drawn tinted and see-through; other names keep the region's colour.
   */
  regionMaterials?: Record<string, string>;
  glb?: Uint8Array;
  textured?: boolean;
  /**
   * The surface layer's maps for the textured mode, without a glTF file: UVs per triangle corner
   * (6 numbers per triangle, v down as in glTF) and PNG files of the base colour and, when given,
   * the metallic-roughness (G roughness, B metallic) and emissive maps.
   */
  texture?: {
    uv: Float32Array | number[];
    baseColor: Uint8Array;
    metallicRoughness?: Uint8Array;
    emissive?: Uint8Array;
    /** Strength 0 to 1 of the baked occlusion (the metallic-roughness map's R) on the indirect light (default 0). */
    occlusion?: number;
    /** The studio environment metal and gloss reflect (default true; textured mode only). */
    environment?: boolean;
    /** Relief as a grey PNG (0 lowest, 255 highest) over `heightRange` metres: drawn as a bump so the light catches it. */
    height?: Uint8Array;
    heightRange?: number;
    /** The relief as a tangent-space normal map PNG (glTF: X +u, Y toward -v): drawn instead of the bump. */
    normal?: Uint8Array;
    /**
     * Tangents per triangle corner (12 numbers per triangle: x, y, z, w) for the stated normals in
     * `normals`: the normal map is read in this frame (the one the bake and the export use) instead
     * of the studio's screen-derivative frame.
     */
    tangents?: Float32Array | number[];
    /** The maps repeat outside 0..1 (a tiling material laid over a large plane). Default off. */
    repeat?: boolean;
    /** Cut out where the base colour's alpha is under this (card leaves). Default none. */
    alphaTest?: number;
  };
};

/** The kernel's mesh shape, as far as the look service reads it. */
export type RegionMeshLike = {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
  region: ArrayLike<number>;
  regions: { name: string }[];
  hardEdges: ArrayLike<number>;
  tone?: ArrayLike<number>;
};

/**
 * A kernel mesh for the look service. `colour`: "clay" (default), "region" (a colour per region)
 * or "tone" (the facet tones as given, grey 0.2 to 1.0, nothing smoothed).
 */
export function fromRegionMesh(
  m: RegionMeshLike,
  colour: "clay" | "region" | "tone" = "clay",
): Mesh {
  const T = m.triangles.length / 3;
  let faceColors: Float32Array | null = null;
  if (colour === "region") {
    faceColors = new Float32Array(T * 3);
    const pal = m.regions.map((_, i) => hue((i * 0.61803398875) % 1));
    for (let t = 0; t < T; t++)
      faceColors.set(pal[m.region[t]] ?? [0.7, 0.7, 0.7], t * 3);
  } else if (colour === "tone") {
    if (!m.tone)
      throw new Error(
        'look: colour "tone" was asked for, but the mesh has no tone; facet it first or use "clay"',
      );
    faceColors = new Float32Array(T * 3);
    for (let t = 0; t < T; t++) {
      const g = 0.2 + 0.8 * Math.max(0, Math.min(1, m.tone[t]));
      faceColors[t * 3] = faceColors[t * 3 + 1] = faceColors[t * 3 + 2] = g;
    }
  }
  return {
    positions: Float32Array.from(m.positions),
    indices: Uint32Array.from(m.triangles),
    faceColors,
    region: Uint32Array.from(m.region),
    regionNames: m.regions.map((r) => r.name),
    hardEdges: Uint32Array.from(m.hardEdges),
  };
}

function hue(h: number): [number, number, number] {
  const s = 0.55,
    l = 0.62;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

/**
 * Whether region `r` is named by `n`: the name itself, a body's op prefix (`n:`), a prefix up to
 * a dot (`pod:left` for `pod:left.span1.top`), a face's pieces (`n#k`, as a face cut into
 * pieces is named) or the region with a material on it (`n~material`).
 */
export function regionMatches(r: string, n: string): boolean {
  if (r === n) return true;
  if (!r.startsWith(n)) return false;
  const c = r[n.length];
  return c === ":" || c === "." || c === "#" || c === "~";
}

/** Triangles whose region is named by one of `names` (`regionMatches`). */
export function regionTriangles(m: Mesh, names: string[]): number[] {
  if (!m.region || !m.regionNames)
    throw new Error(
      "look: a close-up or mark by region needs a mesh with regions (use fromRegionMesh)",
    );
  const want = new Set<number>();
  for (const n of names) {
    let hit = false;
    m.regionNames.forEach((r, i) => {
      if (regionMatches(r, n)) {
        want.add(i);
        hit = true;
      }
    });
    if (!hit)
      throw new Error(
        `look: no region "${n}". Regions: ${m.regionNames.slice(0, 12).join(", ")}${m.regionNames.length > 12 ? ` (+${m.regionNames.length - 12} more)` : ""}`,
      );
  }
  const out: number[] = [];
  for (let t = 0; t < m.region.length; t++)
    if (want.has(m.region[t])) out.push(t);
  return out;
}

/** Bounding box of some triangles, metres. */
export function trianglesBox(
  m: Mesh,
  tris: number[],
): [[number, number, number], [number, number, number]] {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const t of tris)
    for (let k = 0; k < 3; k++) {
      const v = m.indices[t * 3 + k] * 3;
      for (let a = 0; a < 3; a++) {
        const c = m.positions[v + a];
        if (c < lo[a]) lo[a] = c;
        if (c > hi[a]) hi[a] = c;
      }
    }
  return [lo, hi];
}

/** Reads Wavefront OBJ: `v` and `f` lines (polygons are fanned, negative indices allowed). */
export function parseObj(text: string): Mesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("v ")) {
      const p = line.split(/\s+/);
      pos.push(Number(p[1]), Number(p[2]), Number(p[3]));
    } else if (line.startsWith("f ")) {
      const n = pos.length / 3;
      const vs = line
        .split(/\s+/)
        .slice(1)
        .map((tok) => {
          const i = parseInt(tok.split("/")[0], 10);
          return i < 0 ? n + i : i - 1;
        });
      for (let k = 1; k + 1 < vs.length; k++) idx.push(vs[0], vs[k], vs[k + 1]);
    }
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Reads binary or ASCII STL. */
export function parseStl(buf: Uint8Array): Mesh {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  const pos: number[] = [];
  if (buf.byteLength === 84 + count * 50) {
    for (let t = 0; t < count; t++) {
      const o = 84 + t * 50 + 12;
      for (let k = 0; k < 9; k++) pos.push(dv.getFloat32(o + k * 4, true));
    }
  } else {
    const text = new TextDecoder().decode(buf);
    for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g))
      pos.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  const idx = new Uint32Array(pos.length / 3);
  for (let i = 0; i < idx.length; i++) idx[i] = i;
  return { positions: new Float32Array(pos), indices: idx };
}

/** Kind of mesh file by extension; `.glb` is decoded by the renderer backend. */
export function meshKind(file: string): "obj" | "stl" | "glb" | "json" | null {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".obj") return "obj";
  if (ext === ".stl") return "stl";
  if (ext === ".glb") return "glb";
  if (ext === ".json") return "json";
  return null;
}

/** Reads `.obj`, `.stl` or `.json` ({positions, indices, faceColors?}). `.glb` needs the renderer. */
export function readMeshFile(file: string): Mesh {
  const kind = meshKind(file);
  if (kind === "obj") return parseObj(fs.readFileSync(file, "utf8"));
  if (kind === "stl") return parseStl(new Uint8Array(fs.readFileSync(file)));
  if (kind === "json") {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    // the kernel's saved form (meshToJSON): triangles, region, regions, hardEdges, tone
    let m: Mesh;
    if (j.triangles && j.regions) m = fromRegionMesh(j, "clay");
    else
      m = {
        positions: j.positions,
        indices: j.indices,
        faceColors: j.faceColors ?? null,
      };
    if (Array.isArray(j.normals)) m.normals = j.normals;
    const mats = j.regionMaterials ?? j.materials;
    if (mats && typeof mats === "object") m.regionMaterials = mats;
    return m;
  }
  throw new Error(
    `look: cannot read ${path.basename(file)} here; use .obj, .stl, .json or .glb`,
  );
}

export type MeshFacts = {
  triangles: number;
  size: [number, number, number];
  min: [number, number, number];
};

export function meshFacts(m: Mesh): MeshFacts {
  const p = m.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i] * 3;
    for (let k = 0; k < 3; k++) {
      const c = p[v + k];
      if (c < lo[k]) lo[k] = c;
      if (c > hi[k]) hi[k] = c;
    }
  }
  return {
    triangles: Math.floor(m.indices.length / 3),
    size: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]],
    min: [lo[0], lo[1], lo[2]],
  };
}

/** Checks the mesh is usable; throws a message that says what is wrong. */
export function checkMesh(m: Mesh): void {
  const n = m.positions.length / 3;
  if (!Number.isInteger(n) || n < 3)
    throw new Error("look: the mesh has fewer than 3 vertices");
  if (m.indices.length < 3 || m.indices.length % 3)
    throw new Error(
      "look: the mesh has no triangles (indices must come in threes)",
    );
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i];
    if (!(v >= 0 && v < n))
      throw new Error(
        `look: triangle ${Math.floor(i / 3)} points at vertex ${v}, but the mesh has ${n}`,
      );
  }
  for (let i = 0; i < m.positions.length; i++) {
    if (!Number.isFinite(m.positions[i]))
      throw new Error(
        `look: vertex ${Math.floor(i / 3)} has a coordinate that is not a number`,
      );
  }
  if (m.region) {
    if (m.region.length * 3 !== m.indices.length)
      throw new Error(
        `look: region needs one value per triangle (${m.indices.length / 3}), got ${m.region.length}`,
      );
    const names = m.regionNames?.length ?? 0;
    for (let t = 0; t < m.region.length; t++)
      if (!(m.region[t] < names))
        throw new Error(
          `look: triangle ${t} has region ${m.region[t]}, but only ${names} region names are given`,
        );
  }
  if (m.hardEdges)
    for (let i = 0; i < m.hardEdges.length; i++)
      if (!(m.hardEdges[i] >= 0 && m.hardEdges[i] < n))
        throw new Error(
          `look: hard edge ${Math.floor(i / 2)} points at vertex ${m.hardEdges[i]}, but the mesh has ${n}`,
        );
  if (m.normals) {
    if (m.normals.length !== m.indices.length * 3)
      throw new Error(
        `look: normals needs 9 values per triangle (one per corner, ${m.indices.length * 3}), got ${m.normals.length}`,
      );
    for (let i = 0; i < m.normals.length; i++)
      if (!Number.isFinite(m.normals[i]))
        throw new Error(
          `look: normal of triangle ${Math.floor(i / 9)} is not a number`,
        );
  }
  if (m.faceColors && m.faceColors.length !== m.indices.length) {
    throw new Error(
      `look: faceColors needs 3 values per triangle (${m.indices.length}), got ${m.faceColors.length}`,
    );
  }
}
