/**
 * Create an environment. Nothing touches a scene or renderer until apply().
 * @param {string | Record<string, any>} [input] A preset name (noon, golden_hour, pink_dusk, night, overcast), or
 *   { preset?, time?, ...overrides } (see resolveEnvironment). Default 'noon'.
 * @param {EnvironmentOptions} [opts]
 * @returns {Environment}
 */
export function createEnvironment(input?: string | Record<string, any>, opts?: EnvironmentOptions): Environment;
/**
 * The haze as GLSL, for your own ShaderMaterial (built-in materials get it automatically): put parsVertex / parsFragment
 * with your declarations, vertex after mvPosition is computed, fragment at the end of main(); define USE_FOG and FOG_EXP2,
 * declare fogColor / fogDensity (or set fog: true) and share env.hazeUniforms. Node materials: envhaze.js.
 */
export const HAZE_CHUNKS: Readonly<{
    parsVertex: "#include <fog_pars_vertex>\n#ifdef USE_FOG\nvarying vec3 vAaHazeRel;\n#endif";
    vertex: "#include <fog_vertex>\n#ifdef USE_FOG\nvAaHazeRel = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif";
    parsFragment: "#include <fog_pars_fragment>\n#ifdef USE_FOG\nvarying vec3 vAaHazeRel;\nuniform float uAaHazeStart; uniform float uAaHazeBase; uniform float uAaHazeFalloff;\nuniform vec3 uAaHazeSunDir; uniform vec3 uAaHazeSunColor; uniform float uAaHazeScatter;\n#endif";
    fragment: "#ifdef USE_FOG\n  {\n    float hzLen = length(vAaHazeRel);\n    float hzDist = max(hzLen - uAaHazeStart, 0.0);\n    float hzK = uAaHazeFalloff;\n    float hzA = hzK > 0.0 ? min(exp(-hzK * (cameraPosition.y - uAaHazeBase)), 4.0) : 1.0;\n    float hzDy = vAaHazeRel.y;\n    float hzAvg = abs(hzK * hzDy) > 1e-3 ? hzA * (1.0 - exp(-hzK * hzDy)) / (hzK * hzDy) : hzA;\n    #ifdef FOG_EXP2\n      float fogFactor = 1.0 - exp(-fogDensity * hzDist * hzAvg);\n    #else\n      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);\n    #endif\n    vec3 hzDir = vAaHazeRel / max(hzLen, 1e-4);\n    float hzSun = uAaHazeScatter * pow(max(dot(hzDir, uAaHazeSunDir), 0.0), 8.0);\n    gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(fogColor, uAaHazeSunColor, clamp(hzSun, 0.0, 1.0)), clamp(fogFactor, 0.0, 1.0));\n  }\n#endif";
}>;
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
    /**
     * A live day cycle (set({ time }) every frame) re-filters the sky lighting (PMREM, about
     * 1-3 ms on a desktop GPU) at most once per this many seconds of update() time, and only when the sky moved past a small
     * threshold. Default 1. 0 = whenever it changed.
     */
    iblInterval?: number | undefined;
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
    /**
     * The rim light (params.rim; hidden at intensity 0, no shadow).
     */
    rim: DirectionalLight;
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
    /**
     * The haze's extra terms as plain values (start m, height m, falloff per m, sun scatter, sun direction, linear sun colour), kept current: envhaze.js reads them for node materials.
     */
    hazeTerms: {
        start: number;
        base: number;
        falloff: number;
        scatter: number;
        sunDir: Vector3;
        sunColor: Color;
    };
    /**
     * The GLSL uniforms of HAZE_CHUNKS (uAaHaze*): a ShaderMaterial of your own can share them.
     */
    hazeUniforms: Record<string, {
        value: any;
    }>;
    info: () => {
        name: string;
        tier: EnvTier;
        shadows: boolean;
        shadowMapSize: number;
        bloom: boolean;
        cloudLayers: number;
        pmremBuilds: number;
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
import { Vector3 } from 'three';
import { Color } from 'three';
