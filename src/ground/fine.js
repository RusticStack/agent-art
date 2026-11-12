// The fine pattern of a paving plate (F2.6): a tiling texture of small setts (pavers) in running bond, each sett a few percent
// lighter or darker than the field colour, a slightly darker joint between them. The plate's faces map it in world space (mesh
// mode 1: seamless across pieces), the sampler is mipmapped (smooth style), so the pattern fades into the plain field colour with
// distance: the texture's mean colour is the field colour exactly. No geometry is added; the material stays a paving plate
// (glTF extras.pave 1), so a runtime keeps its polygon offset.
import { genTex } from '../structures.js';
import { parseColor } from '../color.js';

/** The tile is about this many metres across, drawn at the model's texel density (a power of two between the two sizes in pixels). */
export const FINE_TILE_M = 2.4, FINE_MIN_PX = 64, FINE_MAX_PX = 1024;
/** Texture size in pixels (one tile) for a texel density (texels per metre): the same pattern in metres at every density. */
export const fineSize = (tpm) => Math.max(FINE_MIN_PX, Math.min(FINE_MAX_PX, 2 ** Math.round(Math.log2(Math.max(1, FINE_TILE_M * tpm)))));
/** Tone jitter per sett (a fraction of the field colour, both ways), the low-frequency cloud, and the joint's darkening. */
export const FINE_JITTER = 0.035, FINE_CLOUD = 0.014, FINE_JOINT = 0.86;
/** The default sett size (m). */
export const FINE_SETT_M = 0.3;
/** A paving plate of this area (m2) or more has the fine pattern by default (fine:false turns it off, fine:<m> or true asks for it). */
export const FINE_AREA_M2 = 60;

const hash = (a, b, c) => {
  let h = Math.imul(a + 0x9e3779b1, 0x85ebca6b) ^ Math.imul(b + 0x632be59b, 0xc2b2ae35) ^ Math.imul(c + 0x1b873593, 0x27d4eb2f);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};
const smooth = (t) => t * t * (3 - 2 * t);
/** Periodic value noise on an n x n lattice, 0..1. */
const cloud = (x, y, n, seed) => {
  const gx = x * n, gy = y * n, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = smooth(gx - x0), fy = smooth(gy - y0);
  const v = (i, j) => hash(((i % n) + n) % n, ((j % n) + n) % n, seed);
  return (v(x0, y0) * (1 - fx) + v(x0 + 1, y0) * fx) * (1 - fy) + (v(x0, y0 + 1) * (1 - fx) + v(x0 + 1, y0 + 1) * fx) * fy;
};

/**
 * How many setts one tile holds across (even, so the running bond repeats) for a sett size and the tile's size in metres.
 * @param {number} settM @param {number} tileM
 */
export const settsPerTile = (settM, tileM) => Math.max(2, 2 * Math.round(tileM / settM / 2));

/**
 * The fine texture of a plain field colour: n x n setts per tile in running bond. -> a generated texture
 * ({key, name, width, height, data, gen}) with the mean colour of `hex`; cached in ctx per colour and layout.
 * @param {any} ctx @param {string} hex "#rrggbb" @param {number} n setts per tile side (even) @param {number} jointFr joint width as a fraction of a sett @param {number} [px] tile size in pixels (fineSize)
 */
export function fineTex(ctx, hex, n, jointFr, px = 512) {
  const [R, G, B] = parseColor(hex);
  const jf = Math.round(jointFr * 1000) / 1000;
  return genTex(ctx, `pave_fine_${hex.slice(1).toLowerCase()}_${n}_${jf}_${px}`, px, px, (d, w, h) => {
    const s = w / n, jw = Math.max(2, jf * s), seed = parseInt(hex.slice(1), 16) & 0xffff;
    const f = new Float32Array(w * h);
    let sum = 0;
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y / s), fy = y / s - row;
      for (let x = 0; x < w; x++) {
        const xs = x / s - (row & 1) * 0.5, col = Math.floor(xs), fx = xs - col;
        const tone = 1 + FINE_JITTER * (2 * hash(((col % n) + n) % n, row % n, seed) - 1) + FINE_CLOUD * (2 * cloud(x / w, y / h, 4, seed + 7) - 1);
        // distance (px) to the nearest sett edge, then the joint's coverage with a one-pixel soft edge
        const e = Math.min(fx, 1 - fx, fy, 1 - fy) * s, cover = Math.max(0, Math.min(1, jw / 2 - e + 0.5));
        const v = tone * (1 - cover * (1 - FINE_JOINT));
        f[y * w + x] = v; sum += v;
      }
    }
    const k = (w * h) / sum;   // the mean factor is exactly 1: far away the plate is the plain field colour
    for (let i = 0; i < w * h; i++) {
      const v = f[i] * k;
      d[i * 4] = Math.max(0, Math.min(255, Math.round(R * v)));
      d[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(G * v)));
      d[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(B * v)));
      d[i * 4 + 3] = 255;
    }
    return { fine: { setts: n, joint: jf } };
  }, { name: `color__${hex.slice(1).toLowerCase()}_fine` });
}
