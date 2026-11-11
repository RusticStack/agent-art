/**
 * Create an environment. Nothing touches a scene or renderer until apply().
 * @param {string | Record<string, any>} [input] A preset name (noon, golden_hour, pink_dusk, night, overcast), or
 *   { preset?, time?, ...overrides } (see resolveEnvironment). Default 'noon'.
 * @param {EnvironmentOptions} [opts]
 * @returns {Environment}
 */
export function createEnvironment(input?: string | Record<string, any>, opts?: EnvironmentOptions): Environment;
export type EnvParams = import("./envpresets.js").EnvParams;
export type EnvTier = import("./envpresets.js").EnvTier;
export type EnvironmentOptions = {
    /**
     * Performance tier: low | medium (default) | high. Shadow map size, bloom, cloud layers, noise octaves.
     */
    tier?: import("./envpresets.js").EnvTier | undefined;
    /**
     * Starting cloud time in seconds (deterministic previews pass 0). Default 0.
     */
    time?: number | undefined;
};
export type ApplyOptions = {
    /**
     * Objects whose meshes cast and receive the sun's shadow
     * (transparent ones only receive). Without it, meshes keep their own castShadow / receiveShadow flags.
     */
    shadowCasters?: import("three").Object3D<import("three").Object3DEventMap> | import("three").Object3D<import("three").Object3DEventMap>[] | undefined;
    /**
     * Show the sky dome. Default true (false for a viewer that draws its own background).
     */
    sky?: boolean | undefined;
    /**
     * Show the cloud sea when the parameters have one. Default true.
     */
    cloudSea?: boolean | undefined;
};
export type Environment = {
    /**
     * The resolved parameters (read-only; change them with set()).
     */
    params: EnvParams;
    tier: EnvTier;
    /**
     * Everything the environment adds to a scene: sky, cloud sea, sun (+ target), fill.
     */
    group: Group;
    /**
     * The sky dome (gradient, sun, clouds, stars). Drawn first, never writes depth.
     */
    sky: Mesh;
    /**
     * The cloud-sea plane (hidden when params.cloud_sea.on is false).
     */
    cloudSea: Mesh;
    sun: DirectionalLight;
    fill: HemisphereLight;
    /**
     * The haze (scene.fog while applied). Height falloff and sun glow are added to built-in materials.
     */
    fog: FogExp2;
    /**
     *   Put the environment on the scene and renderer (idempotent: call it again after adding models, it patches their materials).
     */
    apply: (scene: Scene, renderer: import("three").WebGLRenderer, camera?: import("three").Camera, opts?: ApplyOptions) => void;
    /**
     * Advance the clouds by dt seconds and move the shadow with the camera.
     */
    update: (dt?: number, camera?: import("three").Camera) => void;
    /**
     * Change fields ({ sun: { elevation: 10 } }); the next apply / update shows them.
     */
    set: (overrides: Record<string, any>) => void;
    /**
     * Fit the shadow to these bounds (a whole place, up to about 200 m across for crisp edges) instead of following the camera; null = follow again.
     */
    fit: (bounds: Box3 | import("three").Object3D | null) => void;
    /**
     *   Add bloom to a PostFX (before its OutputPass). Null when the tier has no bloom or bloom.strength is 0. Loads three's UnrealBloomPass on first use.
     */
    attachBloom: (fx: import("./postfx.js").PostFX) => Promise<import("three/addons/postprocessing/UnrealBloomPass.js").UnrealBloomPass | null>;
    /**
     * Take the bloom off a PostFX and free it (call it before disposing that PostFX).
     */
    detachBloom: (fx: import("./postfx.js").PostFX) => void;
    /**
     * Replace the sky's built-in cloud layer by your own mesh (X2 volumetric clouds); null puts it back.
     */
    setCloudLayer: (mesh: Mesh | null) => void;
    /**
     * Patch the materials of objects added after apply() (haze, emissive boost); apply() does the whole scene.
     */
    track: (root: import("three").Object3D) => void;
    /**
     * Give an object's materials and shadow flags back (before removing it from the scene for good).
     */
    untrack: (root: import("three").Object3D) => void;
    info: () => {
        name: string;
        tier: EnvTier;
        shadows: boolean;
        shadowMapSize: number;
        bloom: boolean;
        cloudLayers: number;
        cloudSea: boolean;
        haze: number;
        emissive: number;
        patched: number;
    };
    /**
     * Take everything off the scene and renderer and give back what was there.
     */
    dispose: () => void;
};
import { Group } from 'three';
import { Mesh } from 'three';
import { DirectionalLight } from 'three';
import { HemisphereLight } from 'three';
import { FogExp2 } from 'three';
import { Scene } from 'three';
import { Box3 } from 'three';
