// The surface's disk cache: an unwrap or a bake stored as one file, keyed by a hash of the mesh,
// the body owners and the statements that made it, so a new process (an agent's next call) reuses
// it instead of unwrapping and baking again.
//
// Folder: <home>/cache/surface, home from AGENT_ART_HOME, else ~/.agent-art. Files are
// `unwrap-<key>.bin` and `bake-<key>.bin`. The folder is kept under STORE_LIMIT bytes: the files
// used longest ago go first. A file that cannot be read (cut short, another version) is a miss.
//
// Format: "AASURF1\n", then two little-endian u32 (JSON length, table length), the JSON with every
// typed array replaced by { $ta: kind, i: index }, the table [[offset, bytes], ...], then the
// arrays' bytes, each starting on 8 bytes.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAGIC = "AASURF1\n";
/** The folder is kept under this many bytes (the oldest used files go first). */
export const STORE_LIMIT = 8 * 1024 ** 3;

type Typed =
  | Float32Array
  | Float64Array
  | Int32Array
  | Uint32Array
  | Int16Array
  | Uint16Array
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray;
type TypedCtor = {
  new (b: ArrayBuffer, o: number, n: number): Typed;
  BYTES_PER_ELEMENT: number;
};

const KINDS: Record<string, TypedCtor> = {
  Float32Array,
  Float64Array,
  Int32Array,
  Uint32Array,
  Int16Array,
  Uint16Array,
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
} as unknown as Record<string, TypedCtor>;

/** <home>/cache/surface: home from the argument, else AGENT_ART_HOME, else ~/.agent-art. */
export function surfaceStoreDir(home?: string): string {
  const h =
    home ?? process.env.AGENT_ART_HOME ?? path.join(os.homedir(), ".agent-art");
  return path.join(h, "cache", "surface");
}

const pad8 = (n: number) => (8 - (n % 8)) % 8;

/** Writes a value (plain data and typed arrays) to a file; returns its size in bytes. */
export function writeStore(file: string, value: unknown): number {
  const blobs: Typed[] = [];
  const json = JSON.stringify(value, (_k, v) => {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const name = (v as Typed).constructor.name;
      if (!KINDS[name]) throw new Error(`store: ${name} cannot be stored`);
      blobs.push(v as Typed);
      return { $ta: name, i: blobs.length - 1 };
    }
    return v;
  });
  const table: [number, number][] = [];
  let off = 0;
  for (const b of blobs) {
    table.push([off, b.byteLength]);
    off += b.byteLength + pad8(b.byteLength);
  }
  const enc = new TextEncoder();
  const jb = enc.encode(json);
  const tb = enc.encode(JSON.stringify(table));
  const head = new Uint8Array(16);
  head.set(enc.encode(MAGIC), 0);
  const dv = new DataView(head.buffer);
  dv.setUint32(8, jb.length, true);
  dv.setUint32(12, tb.length, true);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, "w");
  let size = 0;
  const put = (u: Uint8Array) => {
    // large arrays in pieces: one write call is limited to 2 GB
    for (let o = 0; o < u.length; o += 1 << 28) {
      const part = u.subarray(o, Math.min(u.length, o + (1 << 28)));
      let w = 0;
      while (w < part.length) w += fs.writeSync(fd, part, w, part.length - w);
    }
    size += u.length;
  };
  try {
    put(head);
    put(jb);
    put(tb);
    put(new Uint8Array(pad8(16 + jb.length + tb.length)));
    for (const b of blobs) {
      put(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
      put(new Uint8Array(pad8(b.byteLength)));
    }
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return size;
}

/** Reads a stored value; null when the file is missing or not readable as one. */
export function readStore<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  try {
    const buf = fs.readFileSync(file);
    if (buf.length < 16 || buf.subarray(0, 8).toString("latin1") !== MAGIC)
      return null;
    const jl = buf.readUInt32LE(8),
      tl = buf.readUInt32LE(12);
    const dec = new TextDecoder();
    const json = dec.decode(buf.subarray(16, 16 + jl));
    const table = JSON.parse(
      dec.decode(buf.subarray(16 + jl, 16 + jl + tl)),
    ) as [number, number][];
    const start = 16 + jl + tl + pad8(16 + jl + tl);
    const value = JSON.parse(json, (_k, v) => {
      if (v && typeof v === "object" && typeof v.$ta === "string") {
        const C = KINDS[v.$ta];
        const [o, n] = table[v.i];
        if (!C || start + o + n > buf.length) throw new Error("cut short");
        const at = buf.byteOffset + start + o;
        if (at % C.BYTES_PER_ELEMENT === 0)
          return new C(buf.buffer as ArrayBuffer, at, n / C.BYTES_PER_ELEMENT);
        const copy = new Uint8Array(n);
        copy.set(buf.subarray(start + o, start + o + n));
        return new C(copy.buffer, 0, n / C.BYTES_PER_ELEMENT);
      }
      return v;
    });
    // used now: the folder's trimming keeps the files used last
    const now = new Date();
    try {
      fs.utimesSync(file, now, now);
    } catch {
      // a read-only folder still reads
    }
    return value as T;
  } catch {
    return null;
  }
}

/** Keeps the folder under `limit` bytes: deletes its oldest used stored files first. */
export function trimStore(
  dir: string,
  limit = STORE_LIMIT,
  keep?: string,
): number {
  if (!fs.existsSync(dir)) return 0;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".bin"))
    .map((f) => {
      const p = path.join(dir, f);
      const s = fs.statSync(p);
      return { p, size: s.size, t: s.mtimeMs };
    })
    .sort((a, b) => a.t - b.t);
  let total = files.reduce((s, f) => s + f.size, 0);
  let removed = 0;
  for (const f of files) {
    if (total <= limit) break;
    if (f.p === keep) continue;
    fs.rmSync(f.p, { force: true });
    total -= f.size;
    removed++;
  }
  return removed;
}
