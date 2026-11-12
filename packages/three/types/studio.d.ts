/**
 * @typedef {object} StudioOptions
 * @property {import('./envpresets.js').EnvTier} [tier] Environment tier (shadow map size, bloom). Default 'medium'.
 * @property {number} [catcher] Contact-shadow strength 0..1 under the model (0 = no catcher). Default 0.45.
 */
/**
 * @typedef {object} StageOptions
 * @property {import('three').Object3D | import('three').Object3D[]} models What is shown: casts and receives the key light's shadow, sets the fit.
 * @property {import('three').Camera} [camera]
 * @property {Box3} [bounds] Fit to these bounds instead of the models'.
 */
/**
 * @typedef {object} Studio
 * @property {import('./environment.js').Environment} environment The environment underneath (set() changes fields live).
 * @property {Mesh} catcher The contact-shadow plane (hidden when the catcher strength is 0).
 * @property {(scene: import('three').Scene, renderer: import('three').WebGLRenderer, opts: StageOptions) => void} stage
 *   Put the look on the scene and fit the shadow, the catcher and the AO radius to the models. Call again after adding models.
 * @property {(fx: import('./postfx.js').PostFX) => Promise<void>} attach Bloom on, and the AO pass sized to the model (radius 0.12 x its diagonal).
 * @property {(fx: import('./postfx.js').PostFX) => void} detach Take the bloom off before disposing that PostFX.
 * @property {(dt?: number, camera?: import('three').Camera) => void} update
 * @property {() => { look: string, diag: number } & ReturnType<import('./environment.js').Environment['info']>} info
 * @property {() => void} dispose Remove everything the studio added and give the scene and renderer back.
 */
/**
 * @param {import('./envpresets.js').LookName | string | ({ preset: string } & Record<string, any>)} [look] A look name
 *   (studio, hangar, dusk), or { preset: <look>, ...overrides }. Default 'hangar'.
 * @param {StudioOptions} [opts]
 * @returns {Studio}
 */
export function createStudio(look?: import("./envpresets.js").LookName | string | ({
    preset: string;
} & Record<string, any>), opts?: StudioOptions): Studio;
export type StudioOptions = {
    /**
     * Environment tier (shadow map size, bloom). Default 'medium'.
     */
    tier?: import("./envpresets.js").EnvTier | undefined;
    /**
     * Contact-shadow strength 0..1 under the model (0 = no catcher). Default 0.45.
     */
    catcher?: number | undefined;
};
export type StageOptions = {
    /**
     * What is shown: casts and receives the key light's shadow, sets the fit.
     */
    models: import("three").Object3D | import("three").Object3D[];
    camera?: import("three").Camera | undefined;
    /**
     * Fit to these bounds instead of the models'.
     */
    bounds?: Box3 | undefined;
};
export type Studio = {
    /**
     * The environment underneath (set() changes fields live).
     */
    environment: import("./environment.js").Environment;
    /**
     * The contact-shadow plane (hidden when the catcher strength is 0).
     */
    catcher: Mesh;
    /**
     *   Put the look on the scene and fit the shadow, the catcher and the AO radius to the models. Call again after adding models.
     */
    stage: (scene: import("three").Scene, renderer: import("three").WebGLRenderer, opts: StageOptions) => void;
    /**
     * Bloom on, and the AO pass sized to the model (radius 0.12 x its diagonal).
     */
    attach: (fx: import("./postfx.js").PostFX) => Promise<void>;
    /**
     * Take the bloom off before disposing that PostFX.
     */
    detach: (fx: import("./postfx.js").PostFX) => void;
    update: (dt?: number, camera?: import("three").Camera) => void;
    info: () => {
        look: string;
        diag: number;
    } & ReturnType<import("./environment.js").Environment["info"]>;
    /**
     * Remove everything the studio added and give the scene and renderer back.
     */
    dispose: () => void;
};
import { LOOK_NAMES } from './envpresets.js';
import { LOOK_PRESETS } from './envpresets.js';
import { Box3 } from 'three';
import { Mesh } from 'three';
export { LOOK_NAMES, LOOK_PRESETS };
