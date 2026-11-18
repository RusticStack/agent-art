// crc32 uses zlib.crc32 for Buffers and typed arrays; the kept table loop must give the same values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from '../../src/base/png.js';

// Reference: the table loop png.js kept for non-byte input (same code, copied here).
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32Table(buf, crc = 0) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

test('crc32: zlib path equals the table loop on random buffers, with and without a seed', () => {
  let s = 99;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 2000; i++) {
    const n = i < 5 ? i : Math.floor(rnd() * 65537);
    const buf = Buffer.alloc(n);
    for (let j = 0; j < n; j++) buf[j] = (rnd() * 256) | 0;
    assert.equal(crc32(buf), crc32Table(buf), `size ${n}`);
    const seed = (rnd() * 4294967296) >>> 0;
    assert.equal(crc32(buf, seed), crc32Table(buf, seed), `size ${n} seed ${seed}`);
  }
});

test('crc32: typed-array view with a non-zero offset, chained seeds, and plain arrays', () => {
  const big = new Uint8Array(5000).map((_, i) => (i * 31 + 7) & 255);
  const view = new Uint8Array(big.buffer, 123, 3000);
  assert.equal(crc32(view), crc32Table(view));
  const pooled = Buffer.from('a short pooled buffer');
  assert.equal(crc32(pooled), crc32Table(pooled));
  assert.equal(crc32(big.subarray(1000)), crc32Table(big.subarray(1000)));
  assert.equal(crc32(big.subarray(2000), crc32(big.subarray(0, 2000))), crc32(big));
  const arr = [1, 2, 3, 250];
  assert.equal(crc32(arr), crc32Table(Uint8Array.from(arr)));
  assert.equal(crc32(Buffer.from('IEND')), 0xae426082);
});
