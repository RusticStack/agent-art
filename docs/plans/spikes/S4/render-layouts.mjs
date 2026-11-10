// Atlas layout pictures: one PNG per case, panels side by side (in-house | xatlas | in-house charts + xatlas pack),
// triangles filled with a colour per chart, all at the SAME texel scale so the empty space is comparable.
//   node render-layouts.mjs [case ...]    -> img/<case>.png
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf } from './lib/core.mjs';
import { initXatlas, runInhouse, runXatlas, runHybrid } from './lib/methods.mjs';

const dir = fileURLToPath(new URL('./img/', import.meta.url));
fs.mkdirSync(dir, { recursive: true });
await initXatlas();

function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = (b) => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
const colour = (i) => { const h = (i * 0.61803398875) % 1, s = 0.55, v = 0.9; const k = (n) => (n + h * 6) % 6; const f = (n) => v - v * s * Math.max(0, Math.min(k(n), 4 - k(n), 1)); return [f(5), f(3), f(1)].map((x) => Math.round(x * 255)); };

function paint(buf, stride, ox, res, S, nt) {
  const { uv, chart } = res;
  for (let s = 0; s < nt; s++) {
    const c = colour(chart[s]);
    const p = [0, 1, 2].map((k) => [ox + uv[s * 6 + k * 2] * S, uv[s * 6 + k * 2 + 1] * S]);
    const x0 = Math.floor(Math.min(p[0][0], p[1][0], p[2][0])), x1 = Math.ceil(Math.max(p[0][0], p[1][0], p[2][0]));
    const y0 = Math.floor(Math.min(p[0][1], p[1][1], p[2][1])), y1 = Math.ceil(Math.max(p[0][1], p[1][1], p[2][1]));
    const ar = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (Math.abs(ar) < 1e-9) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const qx = x + 0.5, qy = y + 0.5;
      const l0 = ((p[1][0] - qx) * (p[2][1] - qy) - (p[2][0] - qx) * (p[1][1] - qy)) / ar, l1 = ((p[2][0] - qx) * (p[0][1] - qy) - (p[0][0] - qx) * (p[2][1] - qy)) / ar;
      if (l0 < -0.02 || l1 < -0.02 || 1 - l0 - l1 < -0.02) continue;
      if (x < 0 || y < 0 || x >= stride.w || y >= stride.h) continue;
      const o = (y * stride.w + x) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2];
    }
  }
}

for (const name of process.argv.length > 2 ? process.argv.slice(2) : ['hull_smooth', 'hand_10k', 'fighter']) {
  const c = buildCase(name);
  const topo = facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material);
  const soup = soupOf(topo);
  const inh = runInhouse(topo, soup, { capped: false });
  const panels = [['in-house', inh.res], ['xatlas', runXatlas(soup).res], ['in-house charts + xatlas pack', runHybrid(soup, inh).res]];
  const maxDim = Math.max(...panels.flatMap(([, r]) => [r.W, r.H]));
  const S = Math.min(1, 640 / maxDim), gap = 6, hgt = Math.ceil(maxDim * S), w = Math.ceil(panels.reduce((a, [, r]) => a + r.W * S + gap, 0));
  const buf = Buffer.alloc(w * hgt * 3, 32);
  let ox = 0;
  for (const [, r] of panels) {
    for (let y = 0; y < Math.ceil(r.H * S); y++) for (let x = 0; x < Math.ceil(r.W * S); x++) { const o = (y * w + ox + x) * 3; buf[o] = buf[o + 1] = buf[o + 2] = 12; }
    paint(buf, { w, h: hgt }, ox, r, S, soup.nt);
    ox += Math.ceil(r.W * S) + gap;
  }
  fs.writeFileSync(`${dir}${name}.png`, png(w, hgt, buf));
  console.log(name, panels.map(([l, r]) => `${l}: ${r.W}x${r.H}`).join(' | '), `scale ${S.toFixed(3)}`, `${w}x${hgt}`);
}
