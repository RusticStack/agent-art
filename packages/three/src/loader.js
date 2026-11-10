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
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeModel, TEXTURE_KEYS } from './dispose.js';

/**
 * What an Agent Art file says about itself in `asset.extras`; every field is present only when the file has it.
 * Other extras (px_per_unit, up ...) are kept in `extras`.
 * @typedef {object} AssetMeta
 * @property {string} [style] 'pixel' | 'smooth'
 * @property {string} [class] asset class (weapon, prop, ship ...)
 * @property {number} [texel_density] texture pixels per metre
 * @property {string | number} [units] unit of the geometry (metres in the smooth style)
 * @property {string} [generator] asset.generator
 * @property {Record<string, unknown>} extras the raw asset.extras object ({} when absent)
 */

/**
 * @typedef {object} LoadedAsset
 * @property {import('three').Group} scene
 * @property {import('three').AnimationClip[]} animations
 * @property {AssetMeta} meta
 * @property {import('three/addons/loaders/GLTFLoader.js').GLTF} gltf The parsed glTF (parser.getDependency for textures a material does not reference).
 * @property {(extraTextures?: Iterable<import('three').Texture>, skip?: ReadonlySet<unknown>) => number} dispose Dispose every geometry,
 *   material and texture of the scene once (plus `extraTextures` the caller took from the parser, except the `skip` set).
 *   Returns how many resources were disposed.
 */

/**
 * @typedef {object} LoadOptions
 * @property {import('three').WebGLRenderer} [renderer] Used for anisotropy (renderer.capabilities) and, later, decoder support detection.
 * @property {(e: ProgressEvent) => void} [onProgress] Only for URLs.
 * @property {number} [anisotropy] Anisotropy for linear-filtered textures, capped at what the GPU allows. Default 8.
 * @property {string} [basePath] Resolve external resources of a buffer / Blob source against this path. Default ''.
 */

const MIPMAP_NEAREST = [NearestFilter, NearestMipmapNearestFilter, NearestMipmapLinearFilter];
const LINEAR_MIN = [LinearFilter, LinearMipmapNearestFilter, LinearMipmapLinearFilter];
/** A texture whose sampler asks for linear filtering (min and mag). @param {import('three').Texture} t */
export const isLinearFiltered = (t) => t.magFilter === LinearFilter && LINEAR_MIN.includes(/** @type {any} */ (t.minFilter)) && !MIPMAP_NEAREST.includes(/** @type {any} */ (t.minFilter));

/**
 * Load a glTF / glb.
 * @param {string | ArrayBuffer | ArrayBufferView | Blob} source A URL, the bytes of a .glb / .gltf, or a Blob.
 * @param {LoadOptions} [opts]
 * @returns {Promise<LoadedAsset>}
 */
export async function loadAsset(source, opts = {}) {
  const loader = new GLTFLoader();
  // Extension points, filled by later packages (nothing is registered here on purpose):
  //  - R5 (compressed output): loader.setKTX2Loader(new KTX2Loader().setTranscoderPath(...).detectSupport(opts.renderer))
  //    and loader.setMeshoptDecoder(MeshoptDecoder), both loaded lazily when the file lists the extension.
  //  - R2 (layer-blend and decal materials): after the parse, upgrade the standard materials of a file that asks for
  //    runtime materials into node materials (MeshStandardNodeMaterial copy() of the loaded one) before the
  //    anisotropy pass below, and only when createRenderer({ nodes: true }) mounted the handler.
  /** @type {import('three/addons/loaders/GLTFLoader.js').GLTF} */
  let gltf;
  if (typeof source === 'string') gltf = await loader.loadAsync(source, opts.onProgress);
  else if (typeof Blob !== 'undefined' && source instanceof Blob) gltf = await loader.parseAsync(await source.arrayBuffer(), opts.basePath ?? '');
  else if (ArrayBuffer.isView(source)) gltf = await loader.parseAsync(/** @type {ArrayBuffer} */ (source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)), opts.basePath ?? '');
  else gltf = await loader.parseAsync(/** @type {ArrayBuffer} */ (source), opts.basePath ?? '');

  const meta = readMeta(gltf);
  const max = maxAnisotropy(opts.renderer);
  const want = Math.max(1, Math.min(opts.anisotropy ?? 8, max));
  if (want > 1) setAnisotropy(gltf.scene, want);
  let disposed = false;
  return {
    scene: gltf.scene, animations: gltf.animations ?? [], meta, gltf,
    dispose: (extraTextures = [], skip = new Set()) => {
      if (disposed) return 0;   // once: a second call must not free what a new owner may hold
      disposed = true;
      return disposeModel(/** @type {any} */ (gltf.scene), /** @type {any} */ (extraTextures), skip);
    },
  };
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
  return meta;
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
