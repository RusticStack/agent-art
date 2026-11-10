// Smooth (non pixel-art) PBR texture generator for the S7 heavy case: fractal value noise, so the
// content behaves like painted / scanned surfaces under a block-transform codec, not like 32 px art.
// Returns RGBA8 Uint8ClampedArray triples { base, normal, orm } of size n x n.

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** fBm height field in [0,1], n x n, periodic. octaves 2^2 .. 2^(2+oct-1) cells per side. */
export function fbm(n, seed, oct = 8, gain = 0.55, base = 4) {
  const out = new Float32Array(n * n);
  const rnd = mulberry32(seed);
  let amp = 1, total = 0;
  for (let o = 0; o < oct; o++) {
    const g = base << o; // cells per side
    if (g > n) break;
    const grid = new Float32Array(g * g);
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    const step = g / n;
    for (let y = 0; y < n; y++) {
      const fy = y * step, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty), y1 = (y0 + 1) % g;
      for (let x = 0; x < n; x++) {
        const fx = x * step, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % g;
        const a = grid[y0 * g + x0], b = grid[y0 * g + x1], c = grid[y1 * g + x0], d = grid[y1 * g + x1];
        out[y * n + x] += amp * (a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy);
      }
    }
    total += amp; amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

const clamp8 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

export function makeSet(n, seed = 1) {
  const H = fbm(n, seed, 9), N2 = fbm(n, seed + 11, 6, 0.5, 2), N3 = fbm(n, seed + 23, 7), N4 = fbm(n, seed + 37, 7), N5 = fbm(n, seed + 51, 5, 0.5, 2);
  const base = new Uint8ClampedArray(n * n * 4), normal = new Uint8ClampedArray(n * n * 4), orm = new Uint8ClampedArray(n * n * 4);
  const c0 = [58, 62, 70], c1 = [168, 150, 120];
  const strength = 6; // slope scale in texels
  for (let y = 0; y < n; y++) {
    const ym = ((y - 1 + n) % n) * n, yp = ((y + 1) % n) * n, y0 = y * n;
    for (let x = 0; x < n; x++) {
      const i = y0 + x, xm = (x - 1 + n) % n, xp = (x + 1) % n;
      const h = H[i], v = 0.8 + 0.4 * N2[i];
      const q = i * 4;
      base[q] = clamp8((c0[0] + (c1[0] - c0[0]) * h) * v);
      base[q + 1] = clamp8((c0[1] + (c1[1] - c0[1]) * h) * v);
      base[q + 2] = clamp8((c0[2] + (c1[2] - c0[2]) * h) * v);
      base[q + 3] = 255;
      const dx = (H[y0 + xp] - H[y0 + xm]) * 0.5 * n * strength / 64, dy = (H[yp + x] - H[ym + x]) * 0.5 * n * strength / 64;
      const l = Math.hypot(dx, dy, 1);
      normal[q] = clamp8((-dx / l * 0.5 + 0.5) * 255 + 0.5);
      normal[q + 1] = clamp8((-dy / l * 0.5 + 0.5) * 255 + 0.5);
      normal[q + 2] = clamp8((1 / l * 0.5 + 0.5) * 255 + 0.5);
      normal[q + 3] = 255;
      orm[q] = clamp8((0.55 + 0.45 * N3[i]) * 255); // occlusion
      orm[q + 1] = clamp8((0.25 + 0.7 * N4[i]) * 255); // roughness
      const m = (N5[i] - 0.5) * 6 + 0.5; // blotchy metal mask
      orm[q + 2] = clamp8((m < 0 ? 0 : m > 1 ? 1 : m) * 255); // metalness
      orm[q + 3] = 255;
    }
  }
  return { base, normal, orm };
}
