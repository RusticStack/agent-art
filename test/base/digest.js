// Shared by the base contract tests: a stable text form of any result, with
// byte buffers replaced by their length and sha256 so expected values stay short.
import crypto from 'node:crypto';

/** @param {unknown} v */
export function digest(v) {
  return JSON.stringify(v, (_k, x) => {
    if (x instanceof Uint8Array || x instanceof Uint8ClampedArray || x instanceof Float32Array || x instanceof Uint16Array || x instanceof Int32Array) {
      const b = Buffer.from(x.buffer, x.byteOffset, x.byteLength);
      return { bytes: b.length, sha256: crypto.createHash('sha256').update(b).digest('hex').slice(0, 16) };
    }
    if (x && x.type === 'Buffer' && Array.isArray(x.data)) {
      return { bytes: x.data.length, sha256: crypto.createHash('sha256').update(Buffer.from(x.data)).digest('hex').slice(0, 16) };
    }
    if (typeof x === 'number' && !Number.isFinite(x)) return String(x);
    return x;
  });
}

/** Run fn and digest its result, or the error message it throws. */
export function run(fn) {
  try { return digest(fn()); } catch (e) { return digest({ error: String(e.message) }); }
}
