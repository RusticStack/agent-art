// Storage for documents by key. Callers name documents by key ("canvases/hero.json"), never by
// local path, so a hosted service can swap the folder for another backend later.
// One implementation here: a folder on disk, with atomic writes.
import fs from 'node:fs';
import path from 'node:path';

/**
 * @typedef {object} Store
 * @property {(key: string) => Uint8Array | null} readBytes null when absent
 * @property {(key: string, bytes: Uint8Array) => void} writeBytes replaces the document
 * @property {(key: string) => any} readJSON null when absent; throws naming the key when not JSON
 * @property {(key: string, value: any) => void} writeJSON replaces the document
 * @property {(key: string) => boolean} has
 * @property {(prefix?: string) => string[]} list keys starting with prefix, sorted
 * @property {(key: string) => boolean} remove true when something was removed
 */

/** Names of the Store methods, in interface order. */
export const STORE_METHODS = ['readBytes', 'writeBytes', 'readJSON', 'writeJSON', 'has', 'list', 'remove'];

const SEGMENT = /^[A-Za-z0-9_\-][A-Za-z0-9_\-.]{0,127}$/;

/**
 * Check a store key: segments of letters, digits, _ - . joined by "/", none empty, "." or "..".
 * @param {string} key
 * @returns {string} the key
 */
export function checkKey(key) {
  const ok = typeof key === 'string' && key.length <= 512 && key.split('/').every((s) => SEGMENT.test(s) && !/^\.+$/.test(s));
  if (!ok) throw new Error(`store key ${JSON.stringify(key)} must be names of letters, digits, _ - . joined by "/" (no path, no "..")`);
  return key;
}

/**
 * A Store over one folder. The folder is created on first write.
 * @param {string} dir
 * @returns {Store}
 */
export function folderStore(dir) {
  const root = path.resolve(dir);
  const fileOf = (key) => path.join(root, ...checkKey(key).split('/'));
  const read = (key) => {
    try { return fs.readFileSync(fileOf(key)); } catch (e) { if (e.code === 'ENOENT' || e.code === 'EISDIR') return null; throw e; }
  };
  const write = (key, data) => {
    const file = fileOf(key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  };
  return {
    readBytes(key) {
      const b = read(key);
      return b ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null;
    },
    writeBytes(key, bytes) { write(key, bytes); },
    readJSON(key) {
      const b = read(key);
      if (!b) return null;
      try { return JSON.parse(b.toString('utf8')); } catch (e) { throw new Error(`store document ${key} is not JSON: ${e.message}`); }
    },
    writeJSON(key, value) { write(key, JSON.stringify(value)); },
    has(key) {
      try { return fs.statSync(fileOf(key)).isFile(); } catch { return false; }
    },
    list(prefix = '') {
      const out = [];
      const walk = (rel) => {
        let entries;
        try { entries = fs.readdirSync(path.join(root, ...rel), { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          if (e.isDirectory()) walk([...rel, e.name]);
          else if (e.isFile() && !e.name.endsWith('.tmp')) out.push([...rel, e.name].join('/'));
        }
      };
      walk([]);
      return out.filter((k) => k.startsWith(prefix)).sort();
    },
    remove(key) {
      try { fs.rmSync(fileOf(key)); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
    },
  };
}
