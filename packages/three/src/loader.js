// @ts-check
// Asset loading: a GLTFLoader wrapper that returns the scene, the clips, what the file says about itself
// (asset.extras) and one dispose() that frees everything the load created.
//
// Texture filters: OBEY THE FILE. GLTFLoader turns each glTF sampler into texture filters (magFilter, minFilter,
// wrap modes, mipmaps) and this wrapper changes none of them. Agent Art writes NEAREST samplers for the pixel
// style (src/glb.js: one NEAREST / NEAREST sampler for every texture), so pixel-style files render crisp; a
// smooth-style file carries LINEAR / LINEAR_MIPMAP_LINEAR samplers and renders smooth. The one thing added on
// top is anisotropic filtering, and only for textures whose sampler is linear. Viewer-only overrides (the UV
// checker's NEAREST magnification, the matcap twins that share a model's own texture objects) stay in the viewer.
import {
  LinearFilter, LinearMipmapLinearFilter, LinearMipmapNearestFilter, NearestFilter, NearestMipmapLinearFilter, NearestMipmapNearestFilter,
} from 'three';
import { LoaderUtils } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeModel, TEXTURE_KEYS } from './dispose.js';
import { peekState } from './registry.js';
import { applyGlass } from './glass.js';

/**
 * What an Agent Art file says about itself in `asset.extras`; every field is present only when the file has it.
 * Other extras (px_per_unit, up ...) are kept in `extras`.
 * @typedef {object} AssetMeta
 * @property {string} [style] 'pixel' | 'smooth'
 * @property {string} [class] asset class (weapon, prop, ship ...)
 * @property {number} [texel_density] texture pixels per metre
 * @property {string | number} [units] unit of the geometry (metres in the smooth style)
 * @property {string} [generator] asset.generator
 * @property {SceneMeta} [scene] a scene document (Agent Art places): how its placements were written
 * @property {Record<string, unknown>} extras the raw asset.extras object ({} when absent)
 */

/**
 * asset.extras.scene of a scene document: placements written as instance sets.
 * @typedef {object} SceneMeta
 * @property {string} mode 'gpu' (EXT_mesh_gpu_instancing: three.js InstancedMesh) | 'nodes' (one node per placement)
 * @property {number} sets instance sets (one per placed model)
 * @property {number} instances placements in the file
 * @property {string} [zone] the zone this file holds (per-zone export)
 * @property {Record<string, unknown>} [environment] the scene's time of day ({ preset, ...overrides }): pass it to createEnvironment()
 */

/**
 * What a loaded scene costs: GLTFLoader turns EXT_mesh_gpu_instancing nodes into InstancedMesh, so N placements of one
 * model are one geometry and one draw call per material.
 * @typedef {object} InstanceStats
 * @property {number} meshes mesh objects (an InstancedMesh counts once)
 * @property {number} instancedMeshes of them, InstancedMesh
 * @property {number} instances placements drawn by the InstancedMeshes
 * @property {number} uniqueTriangles triangles stored (each geometry once)
 * @property {number} drawnTriangles triangles drawn (geometry x instances)
 * @property {number} drawCalls draw calls (one per mesh and material group)
 */

/**
 * @typedef {object} LoadedAsset
 * @property {import('three').Group} scene
 * @property {import('three').AnimationClip[]} animations
 * @property {AssetMeta} meta
 * @property {InstanceStats} instancing what the scene stores and draws (instancing counted honestly)
 * @property {import('three/addons/loaders/GLTFLoader.js').GLTF} gltf The parsed glTF (parser.getDependency for textures a material does not reference).
 * @property {(extraTextures?: Iterable<import('three').Texture>, skip?: ReadonlySet<unknown>) => number} dispose Dispose every geometry,
 *   material and texture of the scene once (plus `extraTextures` the caller took from the parser, except the `skip` set).
 *   Returns how many resources were disposed.
 */

/**
 * @typedef {object} LoadOptions
 * @property {import('three').WebGLRenderer} [renderer] Used for anisotropy (renderer.capabilities) and, later, decoder support detection.
 * @property {(e: { loaded: number, total: number, lengthComputable: boolean }) => void} [onProgress] Only for URLs.
 * @property {AbortSignal} [signal] Abort the load: the promise rejects with the signal's reason (an AbortError). Aborting after the
 *   bytes arrived but before the parse finished also rejects, and the parsed scene is disposed, never handed out.
 * @property {number} [anisotropy] Anisotropy for linear-filtered textures, capped at what the GPU allows. Default 8. Textures
 *   with a NEAREST sampler (every pixel-style file Agent Art writes) are never touched, so pixel-style output does not depend on it.
 * @property {string} [basePath] Resolve external resources of a buffer / Blob source against this path. Default ''.
 * @property {RequestInit} [fetch] Request options for a URL source (headers, credentials, mode, cache ...), passed to fetch() with
 *   the signal. A URL is fetched with fetch(), not three's FileLoader (which cannot be aborted), so THREE.Cache, a LoadingManager and
 *   GLTFLoader's setRequestHeader / setWithCredentials do not apply to the file itself: put headers and credentials here. Resources a
 *   .gltf references (external .bin, images) still go through GLTFLoader's own loaders. A `fetch.signal` of its own is
 *   combined with `signal`: either one aborts the load.
 * @property {Array<(parser: import('three/addons/loaders/GLTFLoader.js').GLTFParser) => import('three/addons/loaders/GLTFLoader.js').GLTFLoaderPlugin>} [register]
 *   GLTFLoader plugins for this load (GLTFLoader.register), e.g. a texture cache that answers loadTexture.
 * @property {boolean} [glass] false = leave glass materials (extras.glass) as the glTF loader made them (no reflection lift, streak or
 *   see-through depth). Default true (applyGlass).
 */

const MIPMAP_NEAREST = [NearestFilter, NearestMipmapNearestFilter, NearestMipmapLinearFilter];
const LINEAR_MIN = [LinearFilter, LinearMipmapNearestFilter, LinearMipmapLinearFilter];
/** A texture whose sampler asks for linear filtering (min and mag). @param {import('three').Texture} t */
export const isLinearFiltered = (t) => t.magFilter === LinearFilter && LINEAR_MIN.includes(/** @type {any} */ (t.minFilter)) && !MIPMAP_NEAREST.includes(/** @type {any} */ (t.minFilter));

/**
 * Load a glTF / glb. Rejects (and frees what it built) when `opts.signal` aborts or when `opts.renderer` is disposed
 * while the load is in flight, so a torn-down view never receives, or leaks, an asset.
 * @param {string | ArrayBuffer | ArrayBufferView | Blob} source A URL, the bytes of a .glb / .gltf, or a Blob.
 * @param {LoadOptions} [opts]
 * @returns {Promise<LoadedAsset>}
 */
export async function loadAsset(source, opts = {}) {
  const loader = new GLTFLoader();
  for (const plugin of opts.register ?? []) loader.register(plugin);
  // Extension points, filled by later packages (nothing is registered here on purpose):
  //  - R5 (compressed output): loader.setKTX2Loader(new KTX2Loader().setTranscoderPath(...).detectSupport(opts.renderer))
  //    and loader.setMeshoptDecoder(MeshoptDecoder), both loaded lazily when the file lists the extension.
  //  - R2 (layer-blend and decal materials): after the parse, upgrade the standard materials of a file that asks for
  //    runtime materials into node materials (MeshStandardNodeMaterial copy() of the loaded one) before the
  //    anisotropy pass below, and only when createRenderer({ nodes: true }) mounted the handler.
  const { signal } = opts;
  const state = opts.renderer ? peekState(opts.renderer) : undefined;
  throwIfAborted(signal);
  if (state?.disposed) throw disposedError();
  /** @type {import('three/addons/loaders/GLTFLoader.js').GLTF} */
  let gltf;
  if (typeof source === 'string') {
    const bytes = await fetchBytes(source, opts);
    throwIfAborted(signal);
    gltf = await loader.parseAsync(bytes, opts.basePath ?? LoaderUtils.extractUrlBase(source));
  } else if (typeof Blob !== 'undefined' && source instanceof Blob) gltf = await loader.parseAsync(await source.arrayBuffer(), opts.basePath ?? '');
  else if (ArrayBuffer.isView(source)) gltf = await loader.parseAsync(/** @type {ArrayBuffer} */ (source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)), opts.basePath ?? '');
  else gltf = await loader.parseAsync(/** @type {ArrayBuffer} */ (source), opts.basePath ?? '');

  const stale = signal?.aborted ? (signal.reason ?? abortError()) : state?.disposed ? disposedError() : null;
  if (stale) { disposeModel(/** @type {any} */ (gltf.scene), /** @type {any} */ ([]), new Set()); throw stale; }

  const meta = readMeta(gltf);
  const max = maxAnisotropy(opts.renderer);
  const want = Math.max(1, Math.min(opts.anisotropy ?? 8, max));
  if (want > 1) setAnisotropy(gltf.scene, want);
  if (opts.glass !== false) applyGlass(gltf.scene);   // X13: canopy glass (extras.glass): reflection, streak, screens behind it
  let disposed = false;
  return {
    scene: gltf.scene, animations: gltf.animations ?? [], meta, gltf, instancing: instanceStats(gltf.scene),
    dispose: (extraTextures = [], skip = new Set()) => {
      if (disposed) return 0;   // once: a second call must not free what a new owner may hold
      disposed = true;
      return disposeModel(/** @type {any} */ (gltf.scene), /** @type {any} */ (extraTextures), skip);
    },
  };
}

const abortError = () => new DOMException('The load was aborted', 'AbortError');
const disposedError = () => new Error('loadAsset: the renderer was disposed while the asset was loading');
/** @param {AbortSignal | undefined} signal */
function throwIfAborted(signal) { if (signal?.aborted) throw signal.reason ?? abortError(); }

/**
 * fetch() the bytes with the signal and progress reports (GLTFLoader's own FileLoader cannot be aborted).
 * @param {string} url @param {LoadOptions} opts
 * @returns {Promise<ArrayBuffer>}
 */
async function fetchBytes(url, opts) {
  const signals = [opts.signal, opts.fetch?.signal].filter(Boolean);
  const signal = signals.length > 1 ? AbortSignal.any(/** @type {AbortSignal[]} */ (signals)) : signals[0];
  const res = await fetch(url, opts.fetch ? { ...opts.fetch, signal } : { signal });
  if (!res.ok) throw new Error(`loadAsset: ${url}: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!opts.onProgress || !res.body) {
    const buf = await res.arrayBuffer();
    opts.onProgress?.({ loaded: buf.byteLength, total: total || buf.byteLength, lengthComputable: true });
    return buf;
  }
  const reader = res.body.getReader();
  /** @type {Uint8Array[]} */ const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); loaded += value.length;
    opts.onProgress({ loaded, total, lengthComputable: total > 0 });
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out.buffer;
}

/** @param {import('three/addons/loaders/GLTFLoader.js').GLTF} gltf @returns {AssetMeta} */
export function readMeta(gltf) {
  const raw = /** @type {any} */ (gltf.asset?.extras);
  const extras = raw && typeof raw === 'object' ? /** @type {Record<string, unknown>} */ (raw) : {};
  /** @type {AssetMeta} */
  const meta = { extras };
  if (typeof extras.style === 'string') meta.style = extras.style;
  if (typeof extras.class === 'string') meta.class = extras.class;
  if (typeof extras.texel_density === 'number') meta.texel_density = extras.texel_density;
  if (typeof extras.units === 'string' || typeof extras.units === 'number') meta.units = extras.units;
  if (typeof gltf.asset?.generator === 'string') meta.generator = gltf.asset.generator;
  const sc = /** @type {any} */ (extras.scene);
  if (sc && typeof sc === 'object' && typeof sc.mode === 'string' && typeof sc.instances === 'number') meta.scene = { mode: sc.mode, sets: Number(sc.sets) || 0, instances: sc.instances, ...(typeof sc.zone === 'string' ? { zone: sc.zone } : {}), ...(sc.environment && typeof sc.environment === 'object' && !Array.isArray(sc.environment) ? { environment: sc.environment } : {}) };
  return meta;
}

/**
 * Count what a scene stores and draws; an InstancedMesh draws its geometry count times in one call per material.
 * @param {import('three').Object3D} root
 * @returns {InstanceStats}
 */
export function instanceStats(root) {
  /** @type {Set<unknown>} */
  const geos = new Set();
  const out = { meshes: 0, instancedMeshes: 0, instances: 0, uniqueTriangles: 0, drawnTriangles: 0, drawCalls: 0 };
  root.traverse((o) => {
    const m = /** @type {any} */ (o);
    if (!m.isMesh || !m.geometry) return;
    const g = m.geometry, tris = (g.index ? g.index.count : (g.attributes?.position?.count ?? 0)) / 3;
    const n = m.isInstancedMesh ? m.count : 1;
    out.meshes++;
    if (m.isInstancedMesh) { out.instancedMeshes++; out.instances += n; }
    if (!geos.has(g)) { geos.add(g); out.uniqueTriangles += tris; }
    out.drawnTriangles += tris * n;
    out.drawCalls += Array.isArray(m.material) ? Math.max(1, g.groups?.length ?? 0) : 1;
  });
  return out;
}

/** @param {import('three').WebGLRenderer | undefined} renderer */
function maxAnisotropy(renderer) {
  try { return renderer?.capabilities?.getMaxAnisotropy?.() ?? 1; } catch { return 1; }
}

/**
 * Anisotropy on every linear-filtered texture of the scene's materials (nearest-filtered ones are left alone).
 * @param {import('three').Object3D} root @param {number} anisotropy
 */
function setAnisotropy(root, anisotropy) {
  /** @type {Set<unknown>} */
  const seen = new Set();
  root.traverse((o) => {
    const m = /** @type {import('three').Mesh} */ (o).material;
    if (!m) return;
    for (const mat of /** @type {any[]} */ ([]).concat(m)) {
      if (!mat || seen.has(mat)) continue;
      seen.add(mat);
      for (const k of TEXTURE_KEYS) {
        const t = mat[k];
        // nothing was uploaded yet, so no needsUpdate: the value is read at the first upload
        if (t && t.isTexture && isLinearFiltered(t) && t.anisotropy < anisotropy) t.anisotropy = anisotropy;
      }
    }
  });
}
