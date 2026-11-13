// Triangle meshes for the look service: the in-memory shape, readers for mesh files, facts.
import fs from "node:fs";
import path from "node:path";

/** Positions in metres (x, y, z per vertex), triangle indices, optional sRGB colour (0..1) per triangle. */
export type Mesh = {
  positions: Float32Array | number[];
  indices: Uint32Array | number[];
  faceColors?: Float32Array | number[] | null;
};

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
    return {
      positions: j.positions,
      indices: j.indices,
      faceColors: j.faceColors ?? null,
    };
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
  if (m.faceColors && m.faceColors.length !== m.indices.length) {
    throw new Error(
      `look: faceColors needs 3 values per triangle (${m.indices.length}), got ${m.faceColors.length}`,
    );
  }
}
