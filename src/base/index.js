// Index of a folder of JSON records (canvases, models): per file its size, mtime and sha1, plus
// the fields a caller extracts from it, kept in one file under <home>/cache. The record file is
// always the truth: an entry is used only while its file still has the same size and mtime, or,
// when only the mtime moved (a copy, a touch), the same sha1. Anything else is read again.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { threadId } from 'node:worker_threads';

/** @typedef {{ size: number, mtimeMs: number, sha1: string, data: any }} IndexEntry */

const sha1 = (/** @type {Buffer} */ buf) => crypto.createHash('sha1').update(buf).digest('hex');

export class FileIndex {
  /**
   * @param {string} file the index file
   * @param {number} version bump when the extracted fields change; older indexes are ignored
   */
  constructor(file, version) {
    this.file = file;
    this.version = version;
    /** @type {Record<string, IndexEntry>} */
    this.entries = {};
    this.dirty = false;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (j && j.version === version && j.entries && typeof j.entries === 'object') this.entries = j.entries;
    } catch { /* missing or unreadable: start empty */ }
  }

  /**
   * Every `.json` file of `dir` in directory order, each with its extracted data: from the
   * index when the entry is fresh, else from `build(buf, file)` (which may throw: the error
   * message is kept as `{ bad }`, and the file is read again next time only if it changes).
   * Entries of files that are gone are dropped.
   * @param {string} dir
   * @param {(buf: Buffer, file: string) => any} build
   * @returns {{ file: string, size: number, mtimeMs: number, data: any }[]}
   */
  scan(dir, build) {
    const out = [];
    const seen = new Set();
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      seen.add(f);
      let st;
      try { st = fs.statSync(path.join(dir, f)); } catch { continue; }
      const e = this.entries[f];
      if (e && e.size === st.size && e.mtimeMs === st.mtimeMs) {
        out.push({ file: f, size: st.size, mtimeMs: st.mtimeMs, data: e.data });
        continue;
      }
      let buf;
      try { buf = fs.readFileSync(path.join(dir, f)); } catch (err) {
        out.push({ file: f, size: st.size, mtimeMs: st.mtimeMs, data: { bad: /** @type {Error} */ (err).message } });
        continue;
      }
      const h = sha1(buf);
      let data;
      if (e && e.size === buf.length && e.sha1 === h) data = e.data;
      else {
        try { data = build(buf, f); } catch (err) { data = { bad: /** @type {Error} */ (err).message }; }
      }
      this.entries[f] = { size: buf.length, mtimeMs: st.mtimeMs, sha1: h, data };
      this.dirty = true;
      out.push({ file: f, size: buf.length, mtimeMs: st.mtimeMs, data });
    }
    for (const f of Object.keys(this.entries)) if (!seen.has(f)) { delete this.entries[f]; this.dirty = true; }
    return out;
  }

  /**
   * Whether `file` (name in the folder) still matches its entry by size and mtime.
   * @param {string} file
   * @param {fs.Stats} st
   */
  fresh(file, st) {
    const e = this.entries[file];
    return !!e && e.size === st.size && e.mtimeMs === st.mtimeMs;
  }

  /**
   * Record a file just written with these bytes.
   * @param {string} dir
   * @param {string} file
   * @param {Buffer | string} bytes
   * @param {any} data
   */
  put(dir, file, bytes, data) {
    try {
      const buf = typeof bytes === 'string' ? Buffer.from(bytes) : bytes;
      const st = fs.statSync(path.join(dir, file));
      this.entries[file] = { size: st.size, mtimeMs: st.mtimeMs, sha1: sha1(buf), data };
    } catch {
      delete this.entries[file];
    }
    this.dirty = true;
  }

  /** @param {string} file */
  drop(file) {
    if (file in this.entries) { delete this.entries[file]; this.dirty = true; }
  }

  /** Write the index when it changed. Best effort: a failure only costs a re-read next time. */
  save() {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.${threadId}.tmp`; // broker threads share the pid
      fs.writeFileSync(tmp, JSON.stringify({ version: this.version, entries: this.entries }));
      fs.renameSync(tmp, this.file);
      this.dirty = false;
    } catch { /* ignore */ }
  }
}

/** A record that is known (from the folder and its index) but not read yet. */
export class Stub {
  /** @param {Record<string, any>} fields */
  constructor(fields) { Object.assign(this, fields); }
}

/**
 * A Map whose values may be stubs, read on first real use by `load(key, stub)` (which returns
 * the value, or null when the file can no longer be read: the key is then dropped). Order,
 * size, has and keys never read anything; get, values, entries and forEach read what they hand out.
 * @template V
 * @extends {Map<any, V>}
 */
export class LazyMap extends Map {
  /** @param {(key: any, stub: Stub) => V | null} load */
  constructor(load) {
    super();
    this.load = load;
    /** @type {Map<any, number>} key -> use counter, for least recently used order */
    this.uses = new Map();
    this.clock = 0;
  }
  /** @param {any} key @param {Stub} stub */
  stub(key, stub) { super.set(key, /** @type {any} */ (stub)); return this; }
  /** The stored value without reading: a stub or a value. @param {any} key */
  raw(key) { return super.get(key); }
  /** @param {any} key @param {any} v */
  real(key, v) {
    if (!(v instanceof Stub)) return v;
    const r = this.load(key, v);
    if (r == null) { super.delete(key); return undefined; }
    super.set(key, r);
    return r;
  }
  /** @override @param {any} key */
  get(key) {
    const v = super.get(key);
    if (v !== undefined) this.uses.set(key, ++this.clock);
    return this.real(key, v);
  }
  /** @override @param {any} key @param {V} v */
  set(key, v) { this.uses.set(key, ++this.clock); return super.set(key, v); }
  /** @override @param {any} key */
  delete(key) { this.uses.delete(key); return super.delete(key); }
  /** @returns {Generator<[any, V]>} */
  *readEntries() {
    for (const [k, v] of super.entries()) {
      const r = this.real(k, v);
      if (r !== undefined) { this.uses.set(k, ++this.clock); yield /** @type {[any, V]} */ ([k, r]); }
    }
  }
  /** @override @returns {MapIterator<[any, V]>} */
  entries() { return /** @type {any} */ (this.readEntries()); }
  /** @override @returns {MapIterator<V>} */
  values() { const it = this.readEntries(); return /** @type {any} */ ((function* () { for (const [, v] of it) yield v; })()); }
  /** @override @returns {MapIterator<[any, V]>} */
  [Symbol.iterator]() { return this.entries(); }
  /** @override @param {(v: V, k: any, m: Map<any, V>) => void} fn @param {any} [self] */
  forEach(fn, self) { for (const [k, v] of this.readEntries()) fn.call(self, v, k, this); }
  /** Every stored value, stubs included, in order, without reading. */
  *rawEntries() { yield* super.entries(); }
  /** Only the values already read, in order. */
  *loadedValues() { for (const v of super.values()) if (!(v instanceof Stub)) yield /** @type {V} */ (v); }
  /** Whether `key` is held as a stub. @param {any} key */
  isStub(key) { return super.get(key) instanceof Stub; }
  /** Put a read value back to a stub (eviction). @param {any} key @param {Stub} stub */
  evict(key, stub) { if (super.has(key)) super.set(key, /** @type {any} */ (stub)); }
}
