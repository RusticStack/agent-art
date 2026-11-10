// S2 spike: shared, renderer-agnostic pieces. Deterministic procedural textures (no Math.random), the
// bevelled test box with vertex colour + UV1, a floating decal quad, and the scene (lights, camera).
// Only core classes are imported from 'three'; three.module.js and three.webgpu.js share three.core.js,
// so these objects work with WebGLRenderer and WebGPURenderer alike.
import {
  BufferAttribute, BufferGeometry, BoxGeometry, Color, DataTexture, DirectionalLight, HemisphereLight,
  LinearFilter, LinearMipmapLinearFilter, Mesh, MeshStandardMaterial, NoColorSpace,
  PerspectiveCamera, PlaneGeometry, RGBAFormat, RepeatWrapping, Scene, SRGBColorSpace, UnsignedByteType, Vector3,
} from 'three';

// ---------- deterministic noise ----------
function hash2(x, y, s) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, y, s, period) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const w = (i) => ((i % period) + period) % period;
  const a = hash2(w(xi), w(yi), s), b = hash2(w(xi + 1), w(yi), s), c = hash2(w(xi), w(yi + 1), s), d = hash2(w(xi + 1), w(yi + 1), s);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Tileable fbm on a size x size grid. */
function fbm(x, y, s, base, oct) {
  let f = 0, amp = 0.5, p = base;
  for (let o = 0; o < oct; o++) { f += amp * vnoise((x / 256) * p, (y / 256) * p, s + o, p); amp *= 0.5; p *= 2; }
  return f;
}

const N = 256;
function tex(data, colorSpace) {
  const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.colorSpace = colorSpace; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
function normalFromHeight(h, strength) {
  const out = new Uint8Array(N * N * 4);
  const H = (x, y) => h[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const l = Math.hypot(dx, dy, 1), i = (y * N + x) * 4;
    // DataTexture row 0 is v=0 (flipY false): +v follows +y, so the green channel uses -dy (OpenGL convention).
    out[i] = (-dx / l * 0.5 + 0.5) * 255; out[i + 1] = (-dy / l * 0.5 + 0.5) * 255; out[i + 2] = (1 / l * 0.5 + 0.5) * 255; out[i + 3] = 255;
  }
  return out;
}

/** One PBR layer: albedo (sRGB), normal, ORM (R = AO, G = roughness, B = metalness), height in A of ORM. */
function layer(kind) {
  const alb = new Uint8Array(N * N * 4), orm = new Uint8Array(N * N * 4), h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x, n = fbm(x, y, kind === 'paint' ? 11 : 23, 4, 5);
    let ht, col, rough, metal, ao;
    if (kind === 'paint') {
      // painted hull panels: 2x2 panels per tile, grooves, rivets along the seams
      const gx = Math.min(x % 128, 128 - (x % 128)), gy = Math.min(y % 128, 128 - (y % 128));
      const groove = Math.min(gx, gy) < 2 ? 1 : 0;
      const rv = ((x % 16) - 8) ** 2 + ((gy < 7 ? gy : 99) - 5) ** 2 < 5 || ((y % 16) - 8) ** 2 + ((gx < 7 ? gx : 99) - 5) ** 2 < 5;
      ht = 0.6 + n * 0.08 - groove * 0.5 + (rv ? 0.25 : 0);
      const k = 0.85 + n * 0.3;
      col = [0.23 * k, 0.32 * k, 0.40 * k]; rough = 0.42 + n * 0.25 + groove * 0.3; metal = 0.0; ao = groove ? 0.55 : 1;
    } else {
      // bare scratched steel
      const s1 = Math.abs(Math.sin((x * 0.9 + y * 0.31 + fbm(x, y, 5, 8, 2) * 90) * 0.7));
      const scratch = s1 > 0.985 ? 1 : 0;
      ht = 0.5 + n * 0.25 - scratch * 0.15;
      const k = 0.8 + n * 0.25 + scratch * 0.15;
      col = [0.62 * k, 0.61 * k, 0.6 * k]; rough = 0.22 + n * 0.3 - scratch * 0.1; metal = 1.0; ao = 0.9 + n * 0.1;
    }
    h[i] = ht;
    alb[i * 4] = Math.min(255, Math.pow(col[0], 1 / 2.2) * 255); alb[i * 4 + 1] = Math.min(255, Math.pow(col[1], 1 / 2.2) * 255);
    alb[i * 4 + 2] = Math.min(255, Math.pow(col[2], 1 / 2.2) * 255); alb[i * 4 + 3] = 255;
    orm[i * 4] = ao * 255; orm[i * 4 + 1] = Math.max(0, Math.min(1, rough)) * 255; orm[i * 4 + 2] = metal * 255; orm[i * 4 + 3] = Math.max(0, Math.min(1, ht)) * 255;
  }
  return { albedo: tex(alb, SRGBColorSpace), normal: tex(normalFromHeight(h, kind === 'paint' ? 6 : 3), NoColorSpace), orm: tex(orm, NoColorSpace) };
}

/** Baked AO for the box faces on UV1 (each face spans 0..1): darker towards edges. */
function aoTexture() {
  const d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const e = Math.min(x, y, N - 1 - x, N - 1 - y) / N; // 0 at edge, 0.5 at centre
    const v = 0.45 + 0.55 * Math.min(1, Math.pow(e * 4, 0.6));
    const i = (y * N + x) * 4; d[i] = d[i + 1] = d[i + 2] = v * 255; d[i + 3] = 255;
  }
  const t = tex(d, NoColorSpace); t.wrapS = t.wrapT = 1001; // ClampToEdgeWrapping
  return t;
}

/** Decal atlas on the decal's UV: left half a yellow stencil label (colour), right half a vent (normal + roughness only). */
function decalAtlas() {
  const col = new Uint8Array(N * N * 4), orm = new Uint8Array(N * N * 4), h = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = y * N + x;
    let ca = 0, cm = 0, rough = 0.5, ht = 0.5;
    if (x < 128) {
      // hazard label: chevrons in a frame
      const inFrame = x > 12 && x < 116 && y > 70 && y < 186;
      const border = inFrame && (x < 18 || x > 110 || y < 76 || y > 180);
      const chevron = inFrame && (((x + y) >> 4) & 1) === 0;
      ca = inFrame && (border || chevron) ? 1 : 0; cm = ca; rough = 0.7;
    } else {
      // vent: recessed slots (height + normal + roughness, no colour)
      const lx = x - 128;
      const inVent = lx > 14 && lx < 114 && y > 40 && y < 216;
      const slot = inVent && ((y - 40) % 16) < 9 && lx > 22 && lx < 106;
      cm = inVent ? 1 : 0; ht = inVent ? (slot ? 0.0 : 0.85) : 0.5; rough = slot ? 0.95 : 0.35;
    }
    h[i] = ht;
    col[i * 4] = 230; col[i * 4 + 1] = 180; col[i * 4 + 2] = 20; col[i * 4 + 3] = ca * 255;
    orm[i * 4] = cm * 255; orm[i * 4 + 1] = rough * 255; orm[i * 4 + 2] = 0; orm[i * 4 + 3] = ht * 255;
  }
  const c = tex(col, SRGBColorSpace), n = tex(normalFromHeight(h, 10), NoColorSpace), o = tex(orm, NoColorSpace);
  for (const t of [c, n, o]) t.wrapS = t.wrapT = 1001;
  return { color: c, normal: n, mask: o };
}

let cached = null;
export function textures() {
  cached ||= { a: layer('paint'), b: layer('steel'), ao: aoTexture(), decal: decalAtlas() };
  return cached;
}

/** Vertex blend weight (R channel of COLOR_0): wear near the bottom and along a noisy band. */
function wear(p) {
  const n = vnoise(p.x * 2.1 + 7, p.z * 2.1 + p.y * 1.3, 3, 1 << 20) * 0.6 + vnoise(p.x * 5 + 1, p.y * 5 + p.z * 3, 9, 1 << 20) * 0.4;
  return Math.max(0, Math.min(1, (-p.y + 0.2) * 0.7 + (n - 0.45) * 1.6));
}

/** Rounded (bevelled) box from a subdivided box: size 2 m, bevel radius r. Triangles = 12 * seg^2. */
export function bevelBox(seg = 40, r = 0.18) {
  const g = new BoxGeometry(2, 2, 2, seg, seg, seg);
  const pos = g.attributes.position, nrm = g.attributes.normal, inner = 1 - r;
  const p = new Vector3(), c = new Vector3(), col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    c.set(Math.max(-inner, Math.min(inner, p.x)), Math.max(-inner, Math.min(inner, p.y)), Math.max(-inner, Math.min(inner, p.z)));
    const d = p.clone().sub(c);
    if (d.lengthSq() > 1e-12) { d.normalize(); p.copy(c).addScaledVector(d, r); nrm.setXYZ(i, d.x, d.y, d.z); }
    pos.setXYZ(i, p.x, p.y, p.z);
    const w = wear(p); col[i * 4] = w; col[i * 4 + 1] = 0; col[i * 4 + 2] = 0; col[i * 4 + 3] = 1;
  }
  g.setAttribute('color', new BufferAttribute(col, 4));
  g.setAttribute('uv1', g.attributes.uv.clone()); // baked AO / lightmap set: one 0..1 chart per face
  g.computeBoundingSphere();
  return g;
}

/** Floating decal quad on the +Z face: uv = the box's own UV0 beneath it (so the layer blend continues),
 *  uv1 = decal atlas, uv2 = the box's UV1 (baked AO), color = the box's blend weight beneath it. */
export function decalQuad() {
  const x0 = -0.62, x1 = 0.62, y0 = -0.3, y1 = 0.32, z = 1.0015;
  const P = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const pos = [], uv = [], uv1 = [], uv2 = [], col = [];
  for (const [x, y] of P) {
    pos.push(x, y, z);
    const u = x / 2 + 0.5, v = y / 2 + 0.5; uv.push(u, v); uv2.push(u, v);
    uv1.push(x === x0 ? 0 : 1, y === y0 ? 0 : 1);
    col.push(wear(new Vector3(x, y, z)), 0, 0, 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute('uv1', new BufferAttribute(new Float32Array(uv1), 2));
  g.setAttribute('uv2', new BufferAttribute(new Float32Array(uv2), 2));
  g.setAttribute('color', new BufferAttribute(new Float32Array(col), 4));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** Same lights and camera for every implementation. The environment is added by the caller (renderer-specific PMREM). */
export function baseScene({ shadows = true } = {}) {
  const scene = new Scene();
  scene.background = new Color(0x20242a);
  const hemi = new HemisphereLight(0xbfd4ff, 0x3a3228, 0.35);
  scene.add(hemi);
  const sun = new DirectionalLight(0xfff1dc, 2.6);
  sun.position.set(5, 6, -1.5);
  sun.castShadow = shadows;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 20 });
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
  scene.add(sun);
  const ground = new Mesh(new PlaneGeometry(14, 14), new MeshStandardMaterial({ color: 0x55585e, roughness: 0.9 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -1; ground.receiveShadow = true;
  scene.add(ground);
  const camera = new PerspectiveCamera(40, 1, 0.1, 100);
  camera.position.set(2.9, 1.9, 4.6); camera.lookAt(0, -0.1, 0);
  return { scene, camera, sun };
}

