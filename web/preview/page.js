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
import { Box3, Fog, FogExp2, Matrix4, Mesh, MeshBasicMaterial, NoToneMapping, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, ShadowMaterial, Vector3, WebGLRenderTarget } from 'three';
import { contextState, createLightingRig, createPostFX, createRenderer, loadAsset, markFrame, whenIdle } from '@rusticstack/agent-art-three';
import { createEnvironment } from '@rusticstack/agent-art-three/environment';
import { applyWater } from '@rusticstack/agent-art-three/water';
import { applyPaving } from '@rusticstack/agent-art-three/paving';
import { createVista } from '@rusticstack/agent-art-three/vista';
import { applyHolograms } from '@rusticstack/agent-art-three/holo';
import { createLeaves } from '@rusticstack/agent-art-three/leaves';
import { createLamps, lampLevel } from '@rusticstack/agent-art-three/lamps';
import { createGlowLights } from '@rusticstack/agent-art-three/glow';
import { applyBroadSoftbox, broadCaps } from '@rusticstack/agent-art-three/broadbox';
import { glareGuard } from './glare.js';

/** Clock of a still frame (s): holograms mid-scroll, petals mid-air (E5). */
const HOLO_T = 1.3, LEAF_T = 7;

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
 * @property {boolean} [follow] false = the light rig stays fixed for views from behind it (else it turns with a back / left camera).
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
/** PostFX per (lighting or env, size, camera kind, ao), the last few kept; release() takes an env's bloom off first. @type {Map<string, { fx: import('@rusticstack/agent-art-three').PostFX, cam: PerspectiveCamera | OrthographicCamera, release?: () => void }>} */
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

/** The rigs' own turn about +Y (packages/three lighting presets): what a view that does not turn the light gets. @type {Record<string, number>} */
const RIG_ROTATE = { studio: 35 };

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
  while (fxCache.size > 8) { const [k, old] = fxCache.entries().next().value; /** @type {any} */ (old).grade?.detach(); old.release?.(); old.fx.dispose(); fxCache.delete(k); }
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

/**
 * F1 post (grade, vignette, depth of field, light shafts, speed streaks) on a cached PostFX: attached once per settings,
 * taken off when a later job asks for other settings or none (so every other render stays as it was).
 * @param {{ fx: import('@rusticstack/agent-art-three').PostFX, grade?: any, postKey?: string }} entry
 * @param {any} job @param {Scene} scene @param {PerspectiveCamera | OrthographicCamera} camera @param {number[] | null} sunDir
 */
async function withPost(entry, job, scene, camera, sunDir) {
  const key = job.post ? JSON.stringify(job.post) + JSON.stringify(sunDir) : '';
  if ((entry.postKey ?? '') !== key) {
    entry.grade?.detach();
    entry.grade = null;
    entry.postKey = key;
    if (job.post) { const { attachGrade } = await import('@rusticstack/agent-art-three/grade'); entry.grade = await attachGrade(entry.fx, job.post, { scene, camera, ...(sunDir ? { sunDir } : {}) }); }
  }
  entry.grade?.update(camera);
}
/** Towards the sun of an environment's sun {azimuth, elevation} (the sun helper's convention). @param {{ azimuth: number, elevation: number }} s */
const sunDirOf = (s) => { const a = (s.azimuth * Math.PI) / 180, e = (s.elevation * Math.PI) / 180; return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)]; };

/** @param {Uint8Array} bytes */
function b64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, /** @type {any} */ (bytes.subarray(i, i + 0x8000)));
  return btoa(s);
}

/** @param {Job} job */
async function render(job) {
  await init();
  if (/** @type {any} */ (job).envs) return renderEnv(/** @type {any} */ (job));
  const r = /** @type {import('three').WebGLRenderer} */ (renderer);
  const t0 = performance.now();
  const lost0 = contextState(r).losses, shader0 = shaderErrors, hits0 = textureHits;
  const { width: W, height: H } = job;
  r.setSize(W, H, false);
  const { scene, rig } = stage(job.lighting);
  const gl = r.getContext();
  const out = /** @type {{ rgba: string, drawn: number, dark?: number }[]} */ (new Array(job.shots.length));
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
    // X13: small emissive lamps and screens light what is near them (found before the holograms replace their materials)
    const glow = job.glow === false ? null : createGlowLights(asset.scene);
    const holo = applyHolograms(asset.scene);
    /** @type {(() => void) | null} */
    let unwater = null;
    try {
      scene.add(asset.scene);
      const box = job.fit ? new Box3(new Vector3(...job.fit.min), new Vector3(...job.fit.max)) : new Box3().setFromObject(asset.scene);
      for (const gi of job.extras || []) {
        const ex = await loadAsset(job.glbs[gi], { renderer: r, register: [textureCachePlugin] });
        extras.push(ex);
        scene.add(ex.scene);
      }
      unwater = addWater([asset.scene, ...extras.map((e) => e.scene)]);
      rig.setShadowCasters(extras.length ? [asset.scene, ...extras.map((e) => e.scene)] : asset.scene);
      rig.update(box);
      rig.apply();
      const diag = box.getSize(new Vector3()).length() || 1;
      let compiled = false;
      for (const [c, i] of list) {
        const cam = job.cams[c];
        const pkey = `${job.lighting}|${W}x${H}|${cam.type}|${job.ao ? 1 : 0}`;
        const { fx, cam: camera } = postfx(pkey, scene, cam.type, W, H, job.ao);
        if (job.ao) fx.setAO({ strength: 1, radius: 0.12 * diag, distanceFallOff: 1, thickness: 1, samples: 16, pdSamples: 16, pdRings: 2 });
        place(camera, cam, W, H);
        scene.fog = fog && cam.type === 'persp' ? fog : null;   // fog is a depth effect: orthographic views have none
        // Z2 (C12): a view from behind the key light (back, left) used to show the unlit side, so back plates could not
        // be judged. The rig turns with such a camera (the same light as the front view); job.follow false keeps it fixed.
        const camAz = (Math.atan2(cam.basis[2][0], cam.basis[2][2]) * 180) / Math.PI;
        const turn = job.follow !== false && !cam.fixed && Math.abs(camAz) > 100 ? camAz : 0;
        rig.apply({ ground: !cam.fixed, rotate: (RIG_ROTATE[job.lighting] ?? 0) + turn });   // a placed camera (first-person) has no floor under the model
        holo.update(HOLO_T, camera);
        await withPost(/** @type {any} */ (fxCache.get(pkey)), job, scene, camera, null);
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
      glow?.dispose();
      holo.dispose();
      unwater?.();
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

/**
 * Water (E3): the water surfaces under these roots, medium tier, a fixed clock (previews are deterministic). Returns the undo.
 * @param {import('three').Object3D[]} roots @param {import('@rusticstack/agent-art-three/environment').Environment} [environment]
 */
function addWater(roots, environment) {
  const waters = roots.map((o) => applyWater(o, { tier: 'medium', ...(environment ? { environment } : {}) }));
  const pavings = roots.map((o) => applyPaving(o));   // the pattern strips of a paving get a polygon offset: no flicker at distance
  for (const w of waters) w.update(2.0);
  // the environment let go of the clones first (it keeps the materials it hazed until untrack); the caller untracks the originals
  return () => { for (const o of roots) environment?.untrack(o); for (const w of waters) w.dispose(); for (const p of pavings) p.dispose(); };
}

// ---------- env (E6): the same shots under a time-of-day environment ----------
/** One scene + environment per env spec, kept warm (the sky's PMREM is built once). @type {Map<string, { scene: Scene, env: import('@rusticstack/agent-art-three/environment').Environment, catcher: Mesh }>} */
const envStages = new Map();
/** @type {MeshBasicMaterial | null} */
let maskMaterial = null;
/** @type {WebGLRenderTarget | null} */
let maskTarget = null;

/** @param {string} key @param {object} spec */
function envStage(key, spec) {
  let s = envStages.get(key);
  if (s) { envStages.delete(key); envStages.set(key, s); return s; }
  const scene = new Scene();
  const env = createEnvironment(spec, { tier: 'medium', time: 0 });
  // a shadow catcher under a prop (places bring their own ground): hidden unless the job asks for it
  const catcher = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: 0.35 }));
  catcher.rotation.x = -Math.PI / 2; catcher.receiveShadow = true; catcher.userData.helper = true; catcher.visible = false;
  scene.add(catcher);
  s = { scene, env, catcher };
  envStages.set(key, s);
  while (envStages.size > 6) {
    const [k, old] = envStages.entries().next().value;
    for (const [fk, e] of fxCache) if (fk.startsWith(`env:${k}|`)) { /** @type {any} */ (e).grade?.detach(); e.release?.(); e.fx.dispose(); fxCache.delete(fk); }
    old.env.dispose(); old.catcher.geometry.dispose(); old.catcher.material.dispose();
    envStages.delete(k);
  }
  return s;
}

/**
 * Pixels the model covers in this view (the environment's sky and sea cover the whole frame, so the alpha channel
 * cannot tell): the scene drawn once more without them, in one flat colour, into a plain target.
 * @param {Scene} scene @param {import('three').Camera} camera @param {number} W @param {number} H @param {import('three').Object3D[]} hide
 * @param {Uint8Array | null} [shot] the shot's pixels @param {{ dark?: number } | null} [out] gets `dark`
 */
function maskCount(scene, camera, W, H, hide, shot = null, out = null) {
  const r = /** @type {import('three').WebGLRenderer} */ (renderer);
  if (!maskTarget || maskTarget.width !== W || maskTarget.height !== H) { maskTarget?.dispose(); maskTarget = new WebGLRenderTarget(W, H); }
  maskMaterial ??= new MeshBasicMaterial({ color: 0xffffff });
  const vis = hide.map((o) => o.visible), fog = scene.fog, over = scene.overrideMaterial, tm = r.toneMapping;
  hide.forEach((o) => { o.visible = false; });
  scene.fog = null; scene.overrideMaterial = maskMaterial; r.toneMapping = NoToneMapping;
  const prev = r.getRenderTarget();
  r.setRenderTarget(maskTarget);
  r.clear();
  r.render(scene, camera);
  const px = new Uint8Array(W * H * 4);
  r.readRenderTargetPixels(maskTarget, 0, 0, W, H, px);
  r.setRenderTarget(prev);
  hide.forEach((o, i) => { o.visible = vis[i]; });
  scene.fog = fog; scene.overrideMaterial = over; r.toneMapping = tm;
  let n = 0, dark = 0;
  for (let k = 0; k < px.length; k += 4) if (px[k] > 127) { n++; if (shot && shot[k] <= 4 && shot[k + 1] <= 4 && shot[k + 2] <= 4) dark++; }
  if (out) out.dark = dark;   // Y4: the subject's pixels that came out black in the shot (the render guard)
  return n;
}

/**
 * render() for a job with `envs`: shots are [glb, cam, env]. The environment replaces the lighting rig: its sky,
 * sun shadow, fill, IBL, haze, clouds, cloud sea and bloom; orthographic views keep a transparent background (no sky).
 * A place with scene.vista (job.vista) gets the vista around it (packages/three/src/vista.js, its tier or medium, time 0) in its perspective views.
 * @param {Job & { envs: object[], catcher?: boolean, vista?: object, backdrop?: boolean }} job
 */
async function renderEnv(job) {
  const r = /** @type {import('three').WebGLRenderer} */ (renderer);
  const t0 = performance.now();
  const lost0 = contextState(r).losses, shader0 = shaderErrors, hits0 = textureHits;
  const { width: W, height: H } = job;
  r.setSize(W, H, false);
  const gl = r.getContext();
  const out = /** @type {{ rgba: string, drawn: number, dark?: number }[]} */ (new Array(job.shots.length));
  const byGlb = new Map();
  job.shots.forEach(([g, c, e], i) => { if (!byGlb.has(g)) byGlb.set(g, []); byGlb.get(g).push([c, e ?? 0, i]); });
  const timing = { load: 0, draw: 0 };
  const infos = /** @type {Record<string, any>} */ ({});
  let emissive = 0;   // emissive materials in the models (a night environment needs some)
  /** @type {any} */
  let vistaInfo = null;
  /** @type {any} */
  let lampInfo = null;
  // RL1: a presentation set (floor, backdrop, markings, contact pool) and extra named lights, from their own module
  /** @type {any} */
  const stageMod = job.set || job.lights ? await import('@rusticstack/agent-art-three/stage') : null;
  /** @type {any} */
  let setInfo = null;
  /** @type {any} */
  let rigInfo = null;
  for (const [g, list] of byGlb) {
    const tl = performance.now();
    const asset = await loadAsset(job.glbs[g], { renderer: r, register: [textureCachePlugin] });
    timing.load += performance.now() - tl;
    /** @type {Awaited<ReturnType<typeof loadAsset>>[]} */
    const extras = [];
    /** @type {ReturnType<typeof applyHolograms> | null} */
    let holo = null;
    /** @type {ReturnType<typeof createGlowLights> | null} */
    let glow = null;
    /** @type {ReturnType<typeof createLeaves> | null} */
    let leaves = null;
    /** @type {ReturnType<typeof createLamps> | null} */
    let lamps = null;
    try {
      for (const gi of job.extras || []) extras.push(await loadAsset(job.glbs[gi], { renderer: r, register: [textureCachePlugin] }));
      const roots = [asset.scene, ...extras.map((x) => x.scene)];
      glow = job.glow === false ? null : createGlowLights(asset.scene);   // X13: emissive pools
      holo = applyHolograms(asset.scene);
      leaves = job.leaves ? createLeaves(asset.scene, { ...job.leaves, wind: 0.6 * (job.leaves.wind ?? 1) }) : null;
      leaves?.update(LEAF_T);
      // the place's lamps (light parts): warm pools on the floor and a few real lights near the camera, by the
      // environment's darkness (none at noon); found before the env stage adds anything
      lamps = createLamps(asset.scene, { tier: 'medium', level: 0 });
      if (!lamps.lamps.length) { lamps.dispose(); lamps = null; }
      asset.scene.traverse((o) => { for (const m of /** @type {any[]} */ ([]).concat(/** @type {any} */ (o).material ?? [])) if (m.emissive && m.emissive.getHex() && (m.emissiveIntensity ?? 1) > 0) emissive++; });
      const box = job.fit ? new Box3(new Vector3(...job.fit.min), new Vector3(...job.fit.max)) : new Box3().setFromObject(asset.scene);
      const diag = box.getSize(new Vector3()).length() || 1;
      const envIdx = [...new Set(list.map((/** @type {number[]} */ x) => x[1]))];
      for (const ei of envIdx) {
        const key = JSON.stringify(job.envs[ei]);
        const { scene, env, catcher } = envStage(key, job.envs[ei]);
        for (const o of roots) scene.add(o);
        /** @type {(() => void) | null} */
        let unwater = null;
        /** @type {ReturnType<typeof createVista> | null} */
        let vista = null;
        /** F1: the faceted sky (facet_sky) for this environment. @type {any} */
        let facet = null;
        /** RL1: set and light rig. @type {any} */
        let set = null;
        /** X13: the look's broad softbox on dark chamfers. @type {ReturnType<typeof applyBroadSoftbox> | null} */
        let broad = null;
        /** @type {any} */
        let rig = null;
        try {
          const c = box.getCenter(new Vector3()), rad = Math.max(1, diag / 2);
          // one shadow map fitted to the model when it is small enough for crisp shadows; a big scene's shadow follows each camera
          const big = diag > 200;
          catcher.visible = !!job.catcher && !big && !job.set;
          catcher.scale.set(rad * 8, rad * 8, 1);
          catcher.position.set(c.x, box.min.y - diag * 1e-4, c.z);
          env.apply(scene, r, undefined, { shadowCasters: roots });
          env.fit(big ? null : job.catcher || job.set ? new Box3().copy(box).expandByScalar(rad * 0.6) : box);
          if (stageMod && job.set) { set = stageMod.createSet(job.set, { bounds: box }); scene.add(set.group); setInfo = set.info(); }
          if (stageMod && job.lights) { rig = stageMod.createLightRig(job.lights, { bounds: box }); scene.add(rig.group); rig.castFrom(roots); rigInfo = rig.info(); }
          unwater = addWater(roots, env);
          const bs = Number(/** @type {any} */ (env.params).softbox?.broad ?? 0);
          broad = bs > 0 ? applyBroadSoftbox(roots, { strength: bs, exposure: Number(env.params.exposure) || 1, ...broadCaps(String(env.params.tone)) }) : null;
          vista = job.vista ? createVista(scene, env, { ...job.vista, bounds: box, tier: /** @type {any} */ (job.vista).tier ?? 'medium', time: 0 }) : null;
          if (vista) vistaInfo = vista.info();
          lamps?.setLevel(lampLevel(env.params));
          if (lamps) lampInfo = lamps.info();
          let compiled = false;
          for (const [ci, e, i] of list) {
            if (e !== ei) continue;
            const cam = job.cams[ci];
            const fkey = `env:${key}|${W}x${H}|${cam.type}|${job.ao ? 1 : 0}`;
            const fresh = !fxCache.has(fkey);
            const { fx, cam: camera } = postfx(fkey, scene, cam.type, W, H, job.ao);
            if (fresh) { await env.attachBloom(fx); /** @type {any} */ (fxCache.get(fkey)).release = () => env.detachBloom(fx); }
            if (job.ao) fx.setAO({ strength: 1, radius: 0.12 * diag, distanceFallOff: 1, thickness: 1, samples: 16, pdSamples: 16, pdRings: 2 });
            const persp = cam.type === 'persp';
            // the far plane passes the vista's farthest point (the environment's sky dome sits at 0.9 of it)
            const reach = vista && persp ? vista.info().reach / 0.85 + box.getCenter(new Vector3()).distanceTo(new Vector3(cam.pos[0], cam.pos[1], cam.pos[2])) : 0;
            place(camera, persp ? { ...cam, far: Math.max(cam.far, 2000, reach) } : cam, W, H);
            if (vista) vista.group.visible = persp;
            set?.show(persp);   // the set is a perspective backdrop: orthographic views stay transparent
            // X7: a wall between the camera and the model (a turntable swung behind it) is hidden for that view
            if (set && persp) {
              const mc = box.getCenter(new Vector3());
              set.group.traverse((/** @type {any} */ o) => {
                if (!/^set_wall_/.test(o.name) || !o.children[0]) return;
                const p = o.children[0].getWorldPosition(new Vector3()), inward = new Vector3(mc.x - p.x, 0, mc.z - p.z);
                o.visible = new Vector3(cam.pos[0] - p.x, 0, cam.pos[2] - p.z).dot(inward) > 0;
              });
            }
            const sky = persp && !job.backdrop;   // X1: background given: no sky, the shot stays transparent there
            env.apply(scene, r, camera, { sky, cloudSea: sky });
            scene.fog = persp ? env.fog : null;
            env.update(0, camera);
            if (job.facet_sky) {
              if (!facet) { const { createFacetSky } = await import('@rusticstack/agent-art-three/skyfacets'); facet = createFacetSky(job.facet_sky, { environment: env }); scene.add(facet.group); }
              facet.group.visible = persp && !job.backdrop;
              facet.update(persp ? camera : undefined);
              if (!persp || job.backdrop) env.sky.visible = false;
            }
            await withPost(/** @type {any} */ (fxCache.get(fkey)), job, scene, camera, sunDirOf(env.params.sun));
            holo?.update(HOLO_T, camera);
            lamps?.update(camera);
            broad?.update(camera, sunDirOf(env.params.sun));
            const td = performance.now();
            if (!compiled) { await r.compileAsync(scene, camera); compiled = true; }
            fx.render();
            markFrame(r);
            const px = new Uint8Array(W * H * 4);
            gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
            /** @type {{ dark?: number }} */
            const sub = {};
            const drawn = persp ? maskCount(scene, camera, W, H, [env.group, catcher, ...(vista ? [vista.group] : []), ...(facet ? [facet.group] : []), ...(set ? [set.group] : [])], px, sub) : px.reduce((n, v, k) => (k % 4 === 3 && v > 127 ? n + 1 : n), 0);
            timing.draw += performance.now() - td;
            // X11: the highlight guard (shots with extra lights): meshes whose pixels clip to white, and the light behind it
            const glare = rig && persp ? glareGuard(r, scene, camera, W, H, roots, [env.group, catcher, ...(vista ? [vista.group] : []), ...(facet ? [facet.group] : []), ...(set ? [set.group] : []), rig.group], px, rig) : [];
            out[i] = { rgba: b64(px), drawn, ...(sub.dark !== undefined ? { dark: sub.dark } : {}), ...(glare.length ? { glare } : {}) };
          }
          infos[env.params.name] = env.info();
        } finally {
          scene.fog = null;
          unwater?.();
          broad?.dispose();
          vista?.dispose();
          facet?.dispose();
          set?.dispose();
          rig?.dispose();
          for (const o of roots) { env.untrack(o); scene.remove(o); }
        }
      }
    } finally {
      glow?.dispose();
      holo?.dispose();
      leaves?.dispose();
      lamps?.dispose();
      for (const ex of extras) ex.dispose();
      asset.dispose();
    }
  }
  let idle = true;
  const ti = performance.now();
  try { await whenIdle(r, { timeout: Math.max(1000, Math.min(5000, job.timeout ?? 5000)) }); } catch { idle = false; }
  const idleMs = performance.now() - ti;
  const lost = contextState(r).losses - lost0 + (gl.isContextLost() ? 1 : 0);
  return {
    shots: out, lost, shaderErrors: shaderErrors - shader0, idle, info, ao: job.ao ? 'gtao' : 'off', textureHits: textureHits - hits0, env: infos, emissive, ...(vistaInfo ? { vista: vistaInfo } : {}), ...(lampInfo ? { lamps: lampInfo } : {}), ...(setInfo ? { set: setInfo } : {}), ...(rigInfo ? { rig: rigInfo } : {}),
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
