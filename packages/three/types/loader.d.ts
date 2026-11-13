/**
 * Load a glTF / glb. Rejects (and frees what it built) when `opts.signal` aborts or when `opts.renderer` is disposed
 * while the load is in flight, so a torn-down view never receives, or leaks, an asset.
 * @param {string | ArrayBuffer | ArrayBufferView | Blob} source A URL, the bytes of a .glb / .gltf, or a Blob.
 * @param {LoadOptions} [opts]
 * @returns {Promise<LoadedAsset>}
 */
export function loadAsset(source: string | ArrayBuffer | ArrayBufferView | Blob, opts?: LoadOptions): Promise<LoadedAsset>;
/** @param {import('three/addons/loaders/GLTFLoader.js').GLTF} gltf @returns {AssetMeta} */
export function readMeta(gltf: import("three/addons/loaders/GLTFLoader.js").GLTF): AssetMeta;
/**
 * Count what a scene stores and draws; an InstancedMesh draws its geometry count times in one call per material.
 * @param {import('three').Object3D} root
 * @returns {InstanceStats}
 */
export function instanceStats(root: import("three").Object3D): InstanceStats;
export function isLinearFiltered(t: import("three").Texture): boolean;
/**
 * What an Agent Art file says about itself in `asset.extras`; every field is present only when the file has it.
 * Other extras (px_per_unit, up ...) are kept in `extras`.
 */
export type AssetMeta = {
    /**
     * 'pixel' | 'smooth'
     */
    style?: string | undefined;
    /**
     * asset class (weapon, prop, ship ...)
     */
    class?: string | undefined;
    /**
     * texture pixels per metre
     */
    texel_density?: number | undefined;
    /**
     * unit of the geometry (metres in the smooth style)
     */
    units?: string | number | undefined;
    /**
     * asset.generator
     */
    generator?: string | undefined;
    /**
     * a scene document (Agent Art places): how its placements were written
     */
    scene?: SceneMeta | undefined;
    /**
     * the raw asset.extras object ({} when absent)
     */
    extras: Record<string, unknown>;
};
/**
 * asset.extras.scene of a scene document: placements written as instance sets.
 */
export type SceneMeta = {
    /**
     * 'gpu' (EXT_mesh_gpu_instancing: three.js InstancedMesh) | 'nodes' (one node per placement)
     */
    mode: string;
    /**
     * instance sets (one per placed model)
     */
    sets: number;
    /**
     * placements in the file
     */
    instances: number;
    /**
     * the zone this file holds (per-zone export)
     */
    zone?: string | undefined;
    /**
     * the scene's time of day ({ preset, ...overrides }): pass it to createEnvironment()
     */
    environment?: Record<string, unknown> | undefined;
};
/**
 * What a loaded scene costs: GLTFLoader turns EXT_mesh_gpu_instancing nodes into InstancedMesh, so N placements of one
 * model are one geometry and one draw call per material.
 */
export type InstanceStats = {
    /**
     * mesh objects (an InstancedMesh counts once)
     */
    meshes: number;
    /**
     * of them, InstancedMesh
     */
    instancedMeshes: number;
    /**
     * placements drawn by the InstancedMeshes
     */
    instances: number;
    /**
     * triangles stored (each geometry once)
     */
    uniqueTriangles: number;
    /**
     * triangles drawn (geometry x instances)
     */
    drawnTriangles: number;
    /**
     * draw calls (one per mesh and material group)
     */
    drawCalls: number;
};
export type LoadedAsset = {
    scene: import("three").Group;
    animations: import("three").AnimationClip[];
    meta: AssetMeta;
    /**
     * what the scene stores and draws (instancing counted honestly)
     */
    instancing: InstanceStats;
    /**
     * The parsed glTF (parser.getDependency for textures a material does not reference).
     */
    gltf: import("three/addons/loaders/GLTFLoader.js").GLTF;
    /**
     * Dispose every geometry,
     * material and texture of the scene once (plus `extraTextures` the caller took from the parser, except the `skip` set).
     * Returns how many resources were disposed.
     */
    dispose: (extraTextures?: Iterable<import("three").Texture>, skip?: ReadonlySet<unknown>) => number;
};
export type LoadOptions = {
    /**
     * Used for anisotropy (renderer.capabilities) and, later, decoder support detection.
     */
    renderer?: import("three").WebGLRenderer | undefined;
    /**
     * Only for URLs.
     */
    onProgress?: ((e: {
        loaded: number;
        total: number;
        lengthComputable: boolean;
    }) => void) | undefined;
    /**
     * Abort the load: the promise rejects with the signal's reason (an AbortError). Aborting after the
     * bytes arrived but before the parse finished also rejects, and the parsed scene is disposed, never handed out.
     */
    signal?: AbortSignal | undefined;
    /**
     * Anisotropy for linear-filtered textures, capped at what the GPU allows. Default 8. Textures
     * with a NEAREST sampler (every pixel-style file Agent Art writes) are never touched, so pixel-style output does not depend on it.
     */
    anisotropy?: number | undefined;
    /**
     * Resolve external resources of a buffer / Blob source against this path. Default ''.
     */
    basePath?: string | undefined;
    /**
     * Request options for a URL source (headers, credentials, mode, cache ...), passed to fetch() with
     * the signal. A URL is fetched with fetch(), not three's FileLoader (which cannot be aborted), so THREE.Cache, a LoadingManager and
     * GLTFLoader's setRequestHeader / setWithCredentials do not apply to the file itself: put headers and credentials here. Resources a
     * .gltf references (external .bin, images) still go through GLTFLoader's own loaders. A `fetch.signal` of its own is
     * combined with `signal`: either one aborts the load.
     */
    fetch?: RequestInit | undefined;
    /**
     * GLTFLoader plugins for this load (GLTFLoader.register), e.g. a texture cache that answers loadTexture.
     */
    register?: ((parser: import("three/addons/loaders/GLTFLoader.js").GLTFParser) => import("three/addons/loaders/GLTFLoader.js").GLTFLoaderPlugin)[] | undefined;
    /**
     * false = leave glass materials (extras.glass) as the glTF loader made them (no reflection lift, streak or
     * see-through depth). Default true (applyGlass).
     */
    glass?: boolean | undefined;
};
