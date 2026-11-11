// @ts-check
// The headless preview page (P0.3): what `art_model preview {renderer:"three"}` renders through. A Node process
// (src/preview3/service.js) opens this page in a headless browser and calls window.agentArtPreview.render(job).
// It uses only the runtime package (packages/three): the same renderer setup, loader, lighting rigs and
// post-processing as the web viewer's Rendered mode and a game, so the agent judges what the player sees.
//
// The cameras come from Node, already fitted the way the software preview fits them (src/preview3/cameras.js), in
// model units: this page only places them. It never fetches anything but the job's own .glb URLs, which the Node side
// answers from memory (Playwright request interception; there is no server and no network).
//
// Output per shot: premultiplied RGBA bytes (bottom-up rows, as gl.readPixels gives them) on a transparent
// background. Node flips, un-premultiplies and packs them into the same contact sheet as the software preview.
// Determinism: pixel ratio 1, fixed size, seeded GTAO noise (createPostFX deterministic), no clock, no animation.
import { Box3, Fog, FogExp2, Matrix4, OrthographicCamera, PerspectiveCamera, Scene, Vector3 } from 'three';
import { contextState, createLightingRig, createPostFX, createRenderer, loadAsset, markFrame, whenIdle } from '@rusticstack/agent-art-three';

/** @typedef {{ type: 'ortho', basis: number[][], pos: number[], left: number, right: number, top: number, bottom: number, near: number, far: number }} OrthoCam */
/** @typedef {{ type: 'persp', fixed?: boolean, basis: number[][], pos: number[], fov: number, near: number, far: number, offset?: number[] }} PerspCam */
/**
 * @typedef {object} Job
 * @property {string[]} glbs URLs, one per model state (rest, or one per clip frame).
 * @property {(OrthoCam | PerspCam)[]} cams Cameras in model units.
 * @property {number[][]} shots [glbIndex, camIndex] pairs, in output order.
 * @property {number} width
 * @property {number} height
 * @property {'studio' | 'exterior_day' | 'interior'} lighting
 * @property {boolean} ao
 * @property {number} [timeout]
 * @property {{ color: string, near?: number, far?: number, density?: number } | null} [fog] Distance fog of the perspective cameras (units = model units / scale = metres; density per metre).
 * @property {number[]} [extras] Indices into `glbs` that are added to the scene beside the shot's model (the scale figure), never measured for the lighting.
 * @property {{ min: number[], max: number[] } | null} [fit] The box the lighting and the AO radius are fitted to (a place's core, not an outlying vista), in units.
 */

const canvas = document.createElement('canvas');
// not in the document: nothing to composite, so animation frames (whenIdle) keep their normal cadence
/** @type {import('three').WebGLRenderer | null} */
let renderer = null;
/** @type {{ gl: string, kind: 'hardware' | 'software', webgl: number, maxSize: number } | null} */
let info = null;
/** One scene + live rig per lighting name, kept warm (the environment map is built once). @type {Map<string, { scene: Scene, rig: import('@rusticstack/agent-art-three').LightingRig }>} */
const stages = new Map();
/** PostFX per (lighting, size, camera kind, ao), the last few kept. @type {Map<string, { fx: import('@rusticstack/agent-art-three').PostFX, cam: PerspectiveCamera | OrthographicCamera }>} */
const fxCache = new Map();

/** Shader compile / link failures since the last job: the frame cannot be trusted (SwiftShader's cold-start failure). */
let shaderErrors = 0;

/**
 * Decoded textures kept between jobs, keyed by the SHA-1 of the image bytes (a re-export of an unchanged texture hits,
 * a changed one misses): a GLTFLoader plugin answers a texture from here instead of decoding the PNG again. The cache
 * holds clones that share the decoded image; the GPU copy is freed with each asset and uploaded again when used.
 * @type {Map<string, Promise<import('three').Texture | null>>}
 */
const textureCache = new Map();
let textureHits = 0;
const TEXTURE_CACHE_MAX = 256;
/**
 * A 64-bit content hash of the bytes (two independent multiply-xorshift lanes over 32-bit words, plus the length).
 * crypto.subtle is not available: the page's made-up origin is not a secure context.
 * @param {ArrayBuffer} buf
 */
function contentHash(buf) {
  const n = buf.byteLength, words = new Uint32Array(buf, 0, n >>> 2), tail = new Uint8Array(buf, n & ~3);
  let a = 0x9e3779b9 ^ n, b = 0x85ebca6b ^ n;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    a = Math.imul(a ^ w, 0x5bd1e995); a ^= a >>> 15;
    b = Math.imul(b ^ w, 0x27d4eb2d) + i; b ^= b >>> 13;
  }
  for (let i = 0; i < tail.length; i++) { a = Math.imul(a ^ tail[i], 0x5bd1e995); b = Math.imul(b ^ tail[i], 0x27d4eb2d); }
  return `${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}-${n}`;
}

/** @param {any} parser */
function textureCachePlugin(parser) {
  return {
    name: 'agent_art_texture_cache',
    /** @param {number} index */
    loadTexture(index) {
      const json = parser.json, def = json.textures[index], src = json.images?.[def.source];
      if (!src || src.bufferView === undefined || def.extensions) return null;   // URIs and extension textures: the default path
      return parser.getDependency('bufferView', src.bufferView).then(async (/** @type {ArrayBuffer} */ buf) => {
        const key = `${contentHash(buf)}|${JSON.stringify(json.samplers?.[def.sampler] ?? null)}|${src.mimeType ?? ''}`;
        let hit = textureCache.get(key);
        if (hit) textureHits++;
        else {
          hit = parser.loadTextureImage(index, def.source, parser.textureLoader).then((/** @type {any} */ t) => (t ? t.clone() : null));
          textureCache.set(key, hit);
          while (textureCache.size > TEXTURE_CACHE_MAX) textureCache.delete(textureCache.keys().next().value);
        }
        const t = await hit;
        if (!t) return null;
        const c = t.clone();   // the asset owns (and disposes) this one; the decoded image stays shared
        parser.associations.set(c, { textures: index });
        return c;
      });
    },
  };
}

async function init() {
  if (renderer) return info;
  renderer = await createRenderer({ canvas, antialias: false, alpha: true, clearColor: 0x000000, clearAlpha: 0, pixelRatio: 1, preserveDrawingBuffer: true });
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    shaderErrors++;
    console.warn('preview: shader error', gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs));
  };
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
  const soft = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
  info = { gl: name, kind: soft ? 'software' : 'hardware', webgl: renderer.capabilities.isWebGL2 ? 2 : 1, maxSize: renderer.capabilities.maxTextureSize };
  return info;
}

/** @param {string} lighting */
function stage(lighting) {
  let s = stages.get(lighting);
  if (!s) {
    const scene = new Scene();
    const rig = createLightingRig(lighting, { renderer: /** @type {any} */ (renderer), scene });
    s = { scene, rig };
    stages.set(lighting, s);
  }
  return s;
}

/** @param {string} key @param {Scene} scene @param {'ortho' | 'persp'} kind @param {number} w @param {number} h @param {boolean} ao */
function postfx(key, scene, kind, w, h, ao) {
  let e = fxCache.get(key);
  if (e) { fxCache.delete(key); fxCache.set(key, e); return e; }   // most recently used last
  const cam = kind === 'ortho' ? new OrthographicCamera() : new PerspectiveCamera();
  const fx = createPostFX({ renderer: /** @type {any} */ (renderer), scene, camera: cam, ao, deterministic: true, seed: 1, width: w, height: h, pixelRatio: 1, samples: 4 });
  e = { fx, cam };
  fxCache.set(key, e);
  while (fxCache.size > 4) { const [k, old] = fxCache.entries().next().value; old.fx.dispose(); fxCache.delete(k); }
  return e;
}

/** @param {PerspectiveCamera | OrthographicCamera} cam @param {OrthoCam | PerspCam} c @param {number} w @param {number} h */
function place(cam, c, w, h) {
  const [x, y, z] = c.basis.map((v) => new Vector3(v[0], v[1], v[2]));
  cam.position.set(c.pos[0], c.pos[1], c.pos[2]);
  cam.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
  cam.near = c.near; cam.far = c.far;
  if (c.type === 'ortho') {
    const o = /** @type {OrthographicCamera} */ (cam);
    o.left = c.left; o.right = c.right; o.top = c.top; o.bottom = c.bottom; o.zoom = 1;
  } else {
    const p = /** @type {PerspectiveCamera} */ (cam);
    p.fov = c.fov; p.aspect = w / h; p.zoom = 1;
    if (c.offset) p.setViewOffset(w, h, c.offset[0], c.offset[1], w, h); else p.clearViewOffset();
  }
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
}

/** @param {Uint8Array} bytes */
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, /** @type {any} */ (bytes.subarray(i, i + 0x8000)));
  return btoa(s);
}

/** @param {Job} job */
async function render(job) {
  await init();
  const r = /** @type {import('three').WebGLRenderer} */ (renderer);
  const t0 = performance.now();
  const lost0 = contextState(r).losses, shader0 = shaderErrors, hits0 = textureHits;
  const { width: W, height: H } = job;
  r.setSize(W, H, false);
  const { scene, rig } = stage(job.lighting);
  const gl = r.getContext();
  const out = /** @type {{ rgba: string, drawn: number }[]} */ (new Array(job.shots.length));
  const byGlb = new Map();
  job.shots.forEach(([g, c], i) => { if (!byGlb.has(g)) byGlb.set(g, []); byGlb.get(g).push([c, i]); });
  const timing = { load: 0, draw: 0 };
  const fog = job.fog ? (job.fog.density !== undefined ? new FogExp2(job.fog.color, job.fog.density) : new Fog(job.fog.color, job.fog.near, job.fog.far)) : null;
  for (const [g, list] of byGlb) {
    const tl = performance.now();
    const asset = await loadAsset(job.glbs[g], { renderer: r, register: [textureCachePlugin] });
    timing.load += performance.now() - tl;
    /** @type {Awaited<ReturnType<typeof loadAsset>>[]} */
    const extras = [];
    try {
      scene.add(asset.scene);
      const box = job.fit ? new Box3(new Vector3(...job.fit.min), new Vector3(...job.fit.max)) : new Box3().setFromObject(asset.scene);
      for (const gi of job.extras || []) {
        const ex = await loadAsset(job.glbs[gi], { renderer: r, register: [textureCachePlugin] });
        extras.push(ex);
        scene.add(ex.scene);
      }
      rig.setShadowCasters(extras.length ? [asset.scene, ...extras.map((e) => e.scene)] : asset.scene);
      rig.update(box);
      rig.apply();
      const diag = box.getSize(new Vector3()).length() || 1;
      let compiled = false;
      for (const [c, i] of list) {
        const cam = job.cams[c];
        const { fx, cam: camera } = postfx(`${job.lighting}|${W}x${H}|${cam.type}|${job.ao ? 1 : 0}`, scene, cam.type, W, H, job.ao);
        if (job.ao) fx.setAO({ strength: 1, radius: 0.12 * diag, distanceFallOff: 1, thickness: 1, samples: 16, pdSamples: 16, pdRings: 2 });
        place(camera, cam, W, H);
        scene.fog = fog && cam.type === 'persp' ? fog : null;   // fog is a depth effect: orthographic views have none
        rig.apply({ ground: !cam.fixed });   // a placed camera (first-person) has no floor under the model
        const td = performance.now();
        // compile the asset's programs once (in parallel where the driver can); the other views reuse them
        if (!compiled) { await r.compileAsync(scene, camera); compiled = true; }
        fx.render();
        markFrame(r);
        const px = new Uint8Array(W * H * 4);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        timing.draw += performance.now() - td;
        let drawn = 0;
        for (let k = 3; k < px.length; k += 4) if (px[k] > 127) drawn++;   // the model, not the ground shadow (alpha <= 0.4)
        out[i] = { rgba: b64(px), drawn };
      }
    } finally {
      scene.fog = null;
      scene.remove(asset.scene);
      for (const ex of extras) { scene.remove(ex.scene); ex.dispose(); }
      rig.setShadowCasters(null);
      asset.dispose();
    }
  }
  // the picture is final only if the context held (a loss mid-job blanks frames) and every program compiled: else Node
  // retries on a fresh page. An empty frame by itself is valid (a camera that looks away from the model).
  let idle = true;
  const ti = performance.now();
  try { await whenIdle(r, { timeout: Math.max(1000, Math.min(5000, job.timeout ?? 5000)) }); } catch { idle = false; }
  const idleMs = performance.now() - ti;
  const lost = contextState(r).losses - lost0 + (gl.isContextLost() ? 1 : 0);
  return {
    shots: out, lost, shaderErrors: shaderErrors - shader0, idle, info, ao: job.ao ? 'gtao' : 'off', textureHits: textureHits - hits0,
    ms: { total: Math.round(performance.now() - t0), load: Math.round(timing.load), draw: Math.round(timing.draw), idle: Math.round(idleMs) },
  };
}

/** Tests only: lose the WebGL context for good (WEBGL_lose_context), as SwiftShader sometimes does on a cold start. */
function loseContext() {
  const ext = renderer?.getContext().getExtension('WEBGL_lose_context');
  ext?.loseContext();
  return !!ext;
}

/** @type {any} */ (window).agentArtPreview = { init, render, loseContext };
document.body.dataset.state = 'ready';
