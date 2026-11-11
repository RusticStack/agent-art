// A delivered .glb as raster groups for the engine's software rasterizer (src/raster3d.js), plus the helper
// geometry the lit sheet layout needs: a 1.8 m mannequin for scale, a ground disc and projected shadows.
// Everything is in metres (the glb's own unit) and deterministic. Textures: base colour (times the
// factor) and emissive; normal and metal/rough maps are ignored on purpose, so a dark painted-metal
// material stays readable under the even lighting of the sheet.
import { parseGLB, readAccessor } from '../../src/gltfvalidate.js';
import { decodePNG } from '../../src/png.js';
import { readModel } from './glbread.mjs';

const solid = (rgba, material) => ({ width: 1, height: 1, data: new Uint8ClampedArray(rgba), ...(material ? { material } : {}) });

/** Decode image `i` of the glb to RGBA (null when it is not a PNG the repo can read). */
function decodeImage(json, bin, i, cache) {
  if (cache.has(i)) return cache.get(i);
  let out = null;
  try {
    const im = json.images?.[i];
    const v = im && json.bufferViews?.[im.bufferView];
    if (v && bin) {
      const p = decodePNG(Buffer.from(bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength)));
      out = { width: p.width, height: p.height, data: p.data };
    }
  } catch { out = null; }
  cache.set(i, out);
  return out;
}

/** The raster texture of a glTF material: {width, height, data, emissive?, material?}. */
function textureOf(json, bin, mi, cache) {
  const key = `m${mi}`;
  if (cache.has(key)) return cache.get(key);
  const m = json.materials?.[mi] || {};
  const pbr = m.pbrMetallicRoughness || {};
  const factor = pbr.baseColorFactor || [1, 1, 1, 1];
  const src = pbr.baseColorTexture ? json.textures?.[pbr.baseColorTexture.index]?.source : undefined;
  const img = src !== undefined ? decodeImage(json, bin, src, cache) : null;
  const blend = m.alphaMode === 'BLEND';
  const material = { blend, opacity: blend ? Math.max(0.05, Math.min(1, factor[3] ?? 1)) : 1, double_sided: !!m.doubleSided, additive: false };
  let tex;
  if (img) {
    const white = factor.slice(0, 3).every((v) => Math.abs(v - 1) < 1e-6);
    let data = img.data;
    if (!white) { data = new Uint8ClampedArray(img.data); for (let k = 0; k < data.length; k += 4) for (let c = 0; c < 3; c++) data[k + c] = data[k + c] * factor[c]; }
    tex = { width: img.width, height: img.height, data };
    const es = m.emissiveTexture ? json.textures?.[m.emissiveTexture.index]?.source : undefined;
    const em = es !== undefined ? decodeImage(json, bin, es, cache) : null;
    if (em && em.width === img.width && em.height === img.height) {
      const ef = m.emissiveFactor || [1, 1, 1];
      let any = false;
      const data2 = new Uint8ClampedArray(em.data);
      for (let k = 0; k < data2.length; k += 4) { for (let c = 0; c < 3; c++) data2[k + c] *= ef[c]; if (data2[k] + data2[k + 1] + data2[k + 2] > 24) { any = true; data2[k + 3] = 255; } else data2[k + 3] = 0; }
      if (any) tex.emissive = data2;
    }
  } else {
    tex = solid([factor[0] * 255, factor[1] * 255, factor[2] * 255, 255]);
    const ef = m.emissiveFactor;
    if (ef && ef.some((v) => v > 0.05)) tex.emissive = new Uint8ClampedArray([ef[0] * 255, ef[1] * 255, ef[2] * 255, 255]);
  }
  tex.material = material;
  tex.name = m.name || key;
  cache.set(key, tex);
  return tex;
}

/**
 * Parse a delivered glb. -> {groups, bounds:{min,max,size}, triangles, sample(maxN) -> [[x,y,z]...] (even subsample of the vertices)}
 * One group per mesh primitive of each node, in world space; the node tree is flattened with its transforms.
 */
export function loadScene(buf) {
  const model = readModel(buf);
  const { json, bin } = parseGLB(buf);
  const cache = new Map();
  const groups = [];
  let triangles = 0;
  for (const n of model.nodes) {
    if (n.mesh === undefined) continue;
    const w = n.world;
    const det = w[0] * (w[5] * w[10] - w[6] * w[9]) - w[4] * (w[1] * w[10] - w[2] * w[9]) + w[8] * (w[1] * w[6] - w[2] * w[5]);
    for (const p of json.meshes?.[n.mesh]?.primitives || []) {
      if ((p.mode ?? 4) !== 4 || p.attributes?.POSITION === undefined) continue;
      const P = readAccessor(json, bin, p.attributes.POSITION);
      const nv = P.length / 3;
      const idx0 = p.indices !== undefined ? readAccessor(json, bin, p.indices) : Array.from({ length: nv }, (_, i) => i);
      const pos = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) {
        const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
        pos[i * 3] = w[0] * x + w[4] * y + w[8] * z + w[12];
        pos[i * 3 + 1] = w[1] * x + w[5] * y + w[9] * z + w[13];
        pos[i * 3 + 2] = w[2] * x + w[6] * y + w[10] * z + w[14];
      }
      const idx = new Uint32Array(idx0.length);
      for (let i = 0; i + 2 < idx0.length; i += 3) {
        idx[i] = idx0[i]; idx[i + 1] = det < 0 ? idx0[i + 2] : idx0[i + 1]; idx[i + 2] = det < 0 ? idx0[i + 1] : idx0[i + 2];
      }
      let nrm = new Float32Array(nv * 3);
      if (p.attributes.NORMAL !== undefined) {
        const N = readAccessor(json, bin, p.attributes.NORMAL);
        for (let i = 0; i < nv; i++) {
          const x = N[i * 3], y = N[i * 3 + 1], z = N[i * 3 + 2];
          const a = w[0] * x + w[4] * y + w[8] * z, b = w[1] * x + w[5] * y + w[9] * z, c = w[2] * x + w[6] * y + w[10] * z, l = Math.hypot(a, b, c) || 1;
          nrm[i * 3] = a / l; nrm[i * 3 + 1] = b / l; nrm[i * 3 + 2] = c / l;
        }
      } else nrm = faceNormals(pos, idx, nv);
      const uv = new Float32Array(nv * 2);
      if (p.attributes.TEXCOORD_0 !== undefined) uv.set(readAccessor(json, bin, p.attributes.TEXCOORD_0));
      triangles += idx.length / 3;
      groups.push({ pos, nrm, uv, idx, tex: textureOf(json, bin, p.material ?? -1, cache) });
    }
  }
  const b = model.bounds;
  return {
    groups, triangles, bounds: b, model,
    sample(maxN = 30000) {
      let total = 0;
      for (const g of groups) total += g.pos.length / 3;
      const step = Math.max(1, Math.ceil(total / maxN));
      const out = [];
      let k = 0;
      for (const g of groups) for (let i = 0; i < g.pos.length; i += 3) if (k++ % step === 0) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]);
      return out;
    },
  };
}

function faceNormals(pos, idx, nv) {
  const nrm = new Float32Array(nv * 3);
  for (let f = 0; f + 2 < idx.length; f += 3) {
    const [a, b, c] = [idx[f] * 3, idx[f + 1] * 3, idx[f + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const i of [a, b, c]) { nrm[i] += nx; nrm[i + 1] += ny; nrm[i + 2] += nz; }
  }
  for (let i = 0; i < nv; i++) { const l = Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) || 1; nrm[i * 3] /= l; nrm[i * 3 + 1] /= l; nrm[i * 3 + 2] /= l; }
  return nrm;
}

// ---------------------------------------------------------------------------------------------
// helper geometry (metres)

/** Accumulates triangles with flat normals into one raster group. */
function meshBuilder() {
  const pos = [], nrm = [], idx = [];
  const tri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const base = pos.length / 3;
    for (const p of [a, b, c]) { pos.push(p[0], p[1], p[2]); nrm.push(nx, ny, nz); }
    idx.push(base, base + 1, base + 2);
  };
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  /** Axis-aligned box from its centre and size. */
  const box = ([cx, cy, cz], [w, h, d]) => {
    const [x0, x1, y0, y1, z0, z1] = [cx - w / 2, cx + w / 2, cy - h / 2, cy + h / 2, cz - d / 2, cz + d / 2];
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  };
  const group = (rgba, material) => ({ pos: new Float32Array(pos), nrm: new Float32Array(nrm), uv: new Float32Array((pos.length / 3) * 2), idx: new Uint32Array(idx), tex: solid(rgba, material) });
  return { tri, quad, box, group };
}

/** A plain grey mannequin, `height` m tall, feet at y0, standing at (x, z). One group. */
export function figureGroups(x, y0, z, height = 1.8, rgba = [92, 98, 108, 255]) {
  const s = height / 1.8, b = meshBuilder();
  const at = (px, py, pz) => [x + px * s, y0 + py * s, z + pz * s], sz = (w, h, d) => [w * s, h * s, d * s];
  for (const sx of [-1, 1]) b.box(at(sx * 0.1, 0.43, 0), sz(0.15, 0.86, 0.17)); // legs
  b.box(at(0, 0.98, 0), sz(0.4, 0.2, 0.22)); // pelvis
  b.box(at(0, 1.22, 0), sz(0.42, 0.3, 0.24)); // chest
  b.box(at(0, 1.5, 0), sz(0.12, 0.26, 0.12)); // neck
  for (const sx of [-1, 1]) b.box(at(sx * 0.285, 1.08, 0), sz(0.1, 0.66, 0.12)); // arms
  // head: a 10 x 6 sphere
  const R = 0.115, cy = 1.69, N = 10, M = 6;
  for (let i = 0; i < M; i++) for (let j = 0; j < N; j++) {
    const p = (a, c) => { const th = (a / M) * Math.PI, ph = (c / N) * Math.PI * 2; return at(R * Math.sin(th) * Math.cos(ph), cy + R * Math.cos(th), R * Math.sin(th) * Math.sin(ph)); };
    const v00 = p(i, j), v01 = p(i, j + 1), v10 = p(i + 1, j), v11 = p(i + 1, j + 1);
    if (i === 0) b.tri(v00, v11, v10); else if (i === M - 1) b.tri(v00, v01, v10); else b.quad(v00, v01, v11, v10);
  }
  return [b.group(rgba)];
}

/** A flat round stage at y = top, `radius` m wide, `thick` m deep: a top face and a side wall (the ground line in side views). */
export function groundGroups(cx, top, cz, radius, thick, topRGBA = [206, 208, 212, 255], sideRGBA = [128, 132, 140, 255], n = 56) {
  const t = meshBuilder(), s = meshBuilder();
  const ring = (y, k) => [cx + radius * Math.cos((k / n) * Math.PI * 2), y, cz + radius * Math.sin((k / n) * Math.PI * 2)];
  for (let k = 0; k < n; k++) {
    t.tri([cx, top, cz], ring(top, k + 1), ring(top, k));
    s.quad(ring(top - thick, k), ring(top - thick, k + 1), ring(top, k + 1), ring(top, k));
  }
  return [t.group(topRGBA), s.group(sideRGBA)];
}

/**
 * The asset's triangles flattened onto the plane y = ground along the light `L` (unit vector toward the
 * light; [0,1,0] gives the straight-down footprint). One group of opaque, double-sided white triangles
 * lifted by `lift`, for a shadow mask.
 */
export function shadowGroup(groups, ground, L, lift = 0.002) {
  const parts = [];
  let total = 0;
  for (const g of groups) { if (g.tex.material?.blend) continue; parts.push(g); total += g.idx.length; }
  const pos = new Float32Array(total * 3), idx = new Uint32Array(total);
  let o = 0;
  for (const g of parts) {
    for (let f = 0; f < g.idx.length; f++) {
      const i = g.idx[f] * 3;
      const t = (g.pos[i + 1] - ground) / L[1];
      pos[o * 3] = g.pos[i] - L[0] * t; pos[o * 3 + 1] = ground + lift; pos[o * 3 + 2] = g.pos[i + 2] - L[2] * t;
      idx[o] = o; o++;
    }
  }
  const nrm = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) nrm[i * 3 + 1] = 1;
  return { pos, nrm, uv: new Float32Array(total * 2), idx, tex: solid([255, 255, 255, 255], { double_sided: true, blend: false }) };
}
