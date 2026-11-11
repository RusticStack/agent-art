/**
 * @param {RigName} name `studio`, `exterior_day` or `interior` (anything else throws, naming the three)
 * @param {RigContext} ctx
 * @returns {LightingRig}
 */
export function createLightingRig(name: RigName, { renderer, scene, shadowCasters }: RigContext): LightingRig;
/** The rig names, for pickers and error messages. */
export const RIG_NAMES: readonly RigName[];
export type RigName = "studio" | "exterior_day" | "interior";
/**
 * What apply() takes; every field is optional and idempotent (applying the same params twice changes nothing).
 */
export type RigParams = {
    /**
     * Key light on. Default true.
     */
    key?: boolean | undefined;
    /**
     * Hemisphere fill light on. Default per rig (studio off).
     */
    fill?: boolean | undefined;
    /**
     * Rim light on. Default per rig (studio off).
     */
    rim?: boolean | undefined;
    /**
     * studio only: time of day 6..18 h that places and colours the key light. Default 10.
     */
    time?: number | undefined;
    /**
     * Degrees: turns the key / rim light and the environment about +Y. Default 35 (studio),
     * 0 for the others.
     */
    rotate?: number | undefined;
    /**
     * Key light casts shadows onto the model and the ground. Default true.
     */
    shadows?: boolean | undefined;
    /**
     * Default 2048.
     */
    shadowMapSize?: number | undefined;
    /**
     * Image-based lighting on (true), off (false), or its intensity. Default true.
     */
    environment?: number | boolean | undefined;
    /**
     * Shadow catcher plane under the asset. Default true.
     */
    ground?: boolean | undefined;
    /**
     * Default NeutralToneMapping.
     */
    toneMapping?: import("three").ToneMapping | undefined;
    /**
     * Default 1.
     */
    exposure?: number | undefined;
};
export type RigBounds = {
    center: Vector3;
    /**
     * Bounding sphere radius.
     */
    radius: number;
    /**
     * Lowest point: the ground catcher sits just under it.
     */
    minY: number;
    /**
     * Box diagonal.
     */
    diag: number;
};
export type LightingRig = {
    name: RigName;
    /**
     * Bring lights, environment, shadows, ground, tone mapping and exposure in line with `params`.
     */
    apply: (params?: RigParams) => void;
    /**
     * Fit the key light's position and shadow camera and the ground catcher to the asset (an Object3D is measured with Box3.setFromObject).
     */
    update: (bounds: Box3 | RigBounds | import("three").Object3D) => void;
    /**
     * Objects whose meshes cast and receive the key light's shadows (the ground catcher always receives). Applied on the next apply(); `null` puts the meshes' flags back. Transparent materials do not cast.
     */
    setShadowCasters: (casters: import("three").Object3D | import("three").Object3D[] | null) => void;
    /**
     * Drop what lives on the GPU (environment map, shadow map); the next apply() rebuilds it.
     * Called by the runtime itself after a WebGL context restore.
     */
    resetGpu: () => void;
    /**
     * Release everything the rig created and put the scene back (environment null, lights removed).
     */
    dispose: () => void;
    /**
     * What is on right now (`lights` = visible lights).
     */
    info: () => {
        key: boolean;
        fill: boolean;
        rim: boolean;
        lights: number;
        environment: boolean;
        shadows: boolean;
        shadowMapSize: number;
    };
    /**
     * The pre-filtered environment while it is applied, else null (a scene background can use it).
     */
    environment: import("three").Texture | null;
    /**
     * The key light once created.
     */
    keyLight: import("three").DirectionalLight | null;
};
export type RigContext = {
    renderer: import("three").WebGLRenderer;
    scene: import("three").Scene;
    /**
     * Same as rig.setShadowCasters(), at creation. Without it the asset casts and receives nothing: a rig lights, it does not edit your meshes.
     */
    shadowCasters?: import("three").Object3D<import("three").Object3DEventMap> | import("three").Object3D<import("three").Object3DEventMap>[] | undefined;
};
/**
 * What the rigs of one renderer / scene share, so that they do not undo each other: one live rig per scene (it owns
 * scene.environment), and per renderer the shadow switch is kept on while any rig wants it and the tone mapping is
 * given back by the last rig out.
 */
export type RigRecord = {
    name: string;
    shadowsOn: () => boolean;
};
export type Preset = {
    env: "room" | "sky";
    envIntensity: number;
    key: {
        clock: true;
    } | {
        color: number;
        intensity: number;
        azimuth: number;
        elevation: number;
    };
    fill: {
        sky: number;
        ground: number;
        intensity: number;
    };
    /**
     * Rim azimuth is the key's plus 180 degrees.
     */
    rim: {
        color: number;
        intensity: number;
        elevation: number;
    };
    fillOn: boolean;
    rimOn: boolean;
    rotate: number;
};
import { Vector3 } from 'three';
import { Box3 } from 'three';
