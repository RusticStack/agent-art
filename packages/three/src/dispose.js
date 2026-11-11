// @ts-check
// GPU resource disposal for a loaded model (structural types, so tests can pass a fake scene graph).
// Every geometry / material / texture is disposed once, even when shared between meshes.

/** @typedef {{ dispose(): void }} DisposableLike */
/** @typedef {DisposableLike & { isTexture?: boolean }} TextureLike */
/** @typedef {DisposableLike & { userData?: { origMap?: TextureLike | null, [k: string]: unknown }, [k: string]: unknown }} MaterialLike */
/**
 * @typedef {object} NodeLike
 * @property {boolean} [isMesh]
 * @property {boolean} [isLine]
 * @property {boolean} [isPoints]
 * @property {DisposableLike} [geometry]
 * @property {DisposableLike} [skeleton]
 * @property {MaterialLike | MaterialLike[]} [material]
 * @property {{ origMat?: MaterialLike | MaterialLike[], [k: string]: unknown }} [userData]
 * @property {(fn: (o: NodeLike) => void) => void} traverse
 */

/** Texture properties a glTF material can carry. */
export const TEXTURE_KEYS = /** @type {const} */ (['map', 'normalMap', 'metalnessMap', 'roughnessMap', 'aoMap', 'emissiveMap', 'lightMap', 'alphaMap', 'bumpMap', 'displacementMap', 'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularColorMap', 'specularIntensityMap', 'transmissionMap', 'thicknessMap', 'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap']);

/** @param {unknown} v @returns {v is TextureLike} */
const isTex = (v) => !!v && typeof v === 'object' && typeof (/** @type {TextureLike} */ (v)).dispose === 'function' && /** @type {TextureLike} */ (v).isTexture !== false;

/**
 * Dispose every geometry, material and material texture under root, plus the extra textures
 * (handed to shader uniforms via parser.getDependency). `skip` holds resources that must survive
 * (e.g. the UV checker texture shared by all models). Materials whose map was swapped for the checker
 * get their original map back first so it is disposed and the checker is not.
 * Returns the number of distinct resources disposed.
 * @param {NodeLike} root
 * @param {Iterable<TextureLike>} [extraTextures]
 * @param {ReadonlySet<unknown>} [skip]
 * @returns {number}
 */
export function disposeModel(root, extraTextures = [], skip = new Set()) {
  /** @type {Set<unknown>} */
  const done = new Set(skip);
  let n = 0;
  const once = (/** @type {DisposableLike | null | undefined} */ r) => { if (!r || done.has(r)) return; done.add(r); r.dispose(); n++; };
  const mat = (/** @type {MaterialLike} */ m) => {
    if (!m || done.has(m)) return;
    if (m.userData && m.userData.origMap !== undefined) { m.map = m.userData.origMap; }
    for (const k of TEXTURE_KEYS) { const t = m[k]; if (isTex(t)) once(t); }
    once(m);
  };
  root.traverse((o) => {
    if (o.geometry && (o.isMesh || o.isLine || o.isPoints)) once(o.geometry);
    if (o.skeleton) once(o.skeleton);
    for (const m of /** @type {MaterialLike[]} */ ([]).concat(o.material ?? [])) mat(m);
    for (const m of /** @type {MaterialLike[]} */ ([]).concat(o.userData?.origMat ?? [])) mat(m);
  });
  for (const t of extraTextures) once(t);
  return n;
}

/**
 * Dispose a helper object (grid, axes, normals helper, cluster group): geometry + material of every node.
 * @param {NodeLike | null | undefined} root
 */
export function disposeObject(root) {
  if (!root) return;
  /** @type {Set<unknown>} */
  const done = new Set();
  const once = (/** @type {DisposableLike | null | undefined} */ r) => { if (!r || done.has(r)) return; done.add(r); r.dispose(); };
  root.traverse((o) => {
    once(o.geometry);
    for (const m of /** @type {MaterialLike[]} */ ([]).concat(o.material ?? [])) once(m);
  });
}
