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
//
// Files are written packed: "AASURC1\n", the codec's name in 8 bytes ("zstd", zero padded), the
// plain record's length as a little-endian u64, then the plain record compressed (zstd level 3).
// Plain records (older files) still read. A record whose codec is unknown or that does not
// decode is a miss. `encodeRecord` / `decodeRecord` give the plain form in memory (the CAD
// workers hand parts and meshes across in it).

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { threadId } from "node:worker_threads";
import zlib from "node:zlib";

const MAGIC = "AASURF1\n";
const PACKED = "AASURC1\n";
/** zstd level of stored records (measured on a weapon store: level 3 is the knee). */
export const STORE_ZSTD_LEVEL = 3;
const PACKED_HEAD = 24;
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

/** A value (plain data and typed arrays) as one plain record (the "AASURF1" bytes). */
export function encodeRecord(value: unknown): Uint8Array {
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
  const lead = 16 + jb.length + tb.length;
  let total = lead + pad8(lead);
  for (const b of blobs) total += b.byteLength + pad8(b.byteLength);
  const out = new Uint8Array(total);
  out.set(head, 0);
  out.set(jb, 16);
  out.set(tb, 16 + jb.length);
  let at = lead + pad8(lead);
  for (const b of blobs) {
    out.set(new Uint8Array(b.buffer, b.byteOffset, b.byteLength), at);
    at += b.byteLength + pad8(b.byteLength);
  }
  return out;
}

/** A plain record back as its value; typed arrays view `buf` where aligned. Throws when not one. */
export function decodeRecord<T>(buf: Uint8Array): T {
  const dec = new TextDecoder();
  if (buf.length < 16 || dec.decode(buf.subarray(0, 8)) !== MAGIC)
    throw new Error("store: not a record");
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const jl = dv.getUint32(8, true),
    tl = dv.getUint32(12, true);
  const json = dec.decode(buf.subarray(16, 16 + jl));
  const table = JSON.parse(dec.decode(buf.subarray(16 + jl, 16 + jl + tl))) as [
    number,
    number,
  ][];
  const start = 16 + jl + tl + pad8(16 + jl + tl);
  return JSON.parse(json, (_k, v) => {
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
  }) as T;
}

/** The packed file bytes of a plain record: header naming the codec, then the zstd stream. */
function packRecord(plain: Uint8Array): Uint8Array[] {
  const z = zlib.zstdCompressSync(plain, {
    params: { [zlib.constants.ZSTD_c_compressionLevel]: STORE_ZSTD_LEVEL },
  });
  const head = new Uint8Array(PACKED_HEAD);
  const enc = new TextEncoder();
  head.set(enc.encode(PACKED), 0);
  head.set(enc.encode("zstd"), 8);
  new DataView(head.buffer).setBigUint64(16, BigInt(plain.length), true);
  return [head, z];
}

/** A file's bytes as the plain record: unpacked when packed. Throws when neither. */
export function plainRecord(buf: Uint8Array): Uint8Array {
  const dec = new TextDecoder();
  const magic = dec.decode(buf.subarray(0, 8));
  if (magic === MAGIC) return buf;
  if (magic !== PACKED || buf.length < PACKED_HEAD)
    throw new Error("store: not a record");
  const codec = dec.decode(buf.subarray(8, 16)).replace(/\0+$/, "");
  if (codec !== "zstd") throw new Error(`store: codec ${codec} not known`);
  const n = Number(
    new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getBigUint64(
      16,
      true,
    ),
  );
  const plain = zlib.zstdDecompressSync(buf.subarray(PACKED_HEAD), {
    maxOutputLength: n,
  });
  if (plain.length !== n) throw new Error("store: cut short");
  return plain;
}

/**
 * Writes a value (plain data and typed arrays) to a file, packed unless `packed` is false.
 * Returns the plain record's size in bytes (what the replies report, packed or not).
 */
export function writeStore(
  file: string,
  value: unknown,
  o: { packed?: boolean } = {},
): number {
  const plain = encodeRecord(value);
  const pieces = o.packed === false ? [plain] : packRecord(plain);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${threadId}.tmp`;
  const fd = fs.openSync(tmp, "w");
  const put = (u: Uint8Array) => {
    // large arrays in pieces: one write call is limited to 2 GB
    for (let o = 0; o < u.length; o += 1 << 28) {
      const part = u.subarray(o, Math.min(u.length, o + (1 << 28)));
      let w = 0;
      while (w < part.length) w += fs.writeSync(fd, part, w, part.length - w);
    }
  };
  try {
    for (const p of pieces) put(p);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
  return plain.length;
}

/** Reads a stored value; null when the file is missing or not readable as one. */
export function readStore<T>(file: string): T | null {
  if (!fs.existsSync(file)) return null;
  try {
    const value = decodeRecord<T>(plainRecord(fs.readFileSync(file)));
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
