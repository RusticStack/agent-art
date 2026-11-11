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
export function disposeModel(root: NodeLike, extraTextures?: Iterable<TextureLike>, skip?: ReadonlySet<unknown>): number;
/**
 * Dispose a helper object (grid, axes, normals helper, cluster group): geometry + material of every node.
 * @param {NodeLike | null | undefined} root
 */
export function disposeObject(root: NodeLike | null | undefined): void;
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
export const TEXTURE_KEYS: readonly ["map", "normalMap", "metalnessMap", "roughnessMap", "aoMap", "emissiveMap", "lightMap", "alphaMap", "bumpMap", "displacementMap", "clearcoatMap", "clearcoatNormalMap", "clearcoatRoughnessMap", "sheenColorMap", "sheenRoughnessMap", "specularColorMap", "specularIntensityMap", "transmissionMap", "thicknessMap", "iridescenceMap", "iridescenceThicknessMap", "anisotropyMap"];
export type DisposableLike = {
    dispose(): void;
};
export type TextureLike = DisposableLike & {
    isTexture?: boolean;
};
export type MaterialLike = DisposableLike & {
    userData?: {
        origMap?: TextureLike | null;
        [k: string]: unknown;
    };
    [k: string]: unknown;
};
export type NodeLike = {
    isMesh?: boolean | undefined;
    isLine?: boolean | undefined;
    isPoints?: boolean | undefined;
    geometry?: DisposableLike | undefined;
    skeleton?: DisposableLike | undefined;
    material?: MaterialLike | MaterialLike[] | undefined;
    userData?: {
        [k: string]: unknown;
        origMat?: MaterialLike | MaterialLike[];
    } | undefined;
    traverse: (fn: (o: NodeLike) => void) => void;
};
