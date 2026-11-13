/**
 * @typedef {object} PresentationSet
 * @property {Group} group Everything the set adds (userData.helper = true: not the model, not in its bounds).
 * @property {import('./stagepresets.js').SetParams} params
 * @property {(visible: boolean) => void} show Hide for orthographic shots (the set is a perspective backdrop).
 * @property {() => { kind: string, radius: number, markings: number, floor_y: number, walls?: number, fixtures?: number, cloth?: number }} info
 * @property {() => void} dispose
 */
/**
 * Build a set around bounds (the model's box, metres). The floor sits at the box's lowest point, or at set.floor (metres).
 * @param {string | Record<string, any> | import('./stagepresets.js').SetParams} spec A kind name or {kind, ...}.
 * @param {{ bounds?: Box3 }} [opts]
 * @returns {PresentationSet}
 */
export function createSet(spec: string | Record<string, any> | import("./stagepresets.js").SetParams, opts?: {
    bounds?: Box3;
}): PresentationSet;
/**
 * @typedef {object} LightRig
 * @property {Group} group @property {import('three').Light[]} lights
 * @property {import('./stagepresets.js').LightParams[]} params
 * @property {(casters?: import('three').Object3D[]) => void} castFrom Turn shadow casting on for these objects (and cap hot spots).
 * @property {() => { capped: { name: string, from: number, to: number, near: number }[], bulbs: number, ranged: { name: string, range: number }[] }} info
 * @property {() => void} dispose
 */
/**
 * Extra named lights around bounds: directional lights aim at the box centre from azimuth / elevation; point and spot
 * lights sit at their own `at` (metres, model space) and fall off over `range`. At most two lights cast shadows.
 * @param {unknown} spec One light or a list (resolveLights). @param {{ bounds?: Box3, shadowMapSize?: number }} [opts]
 * @returns {LightRig}
 */
export function createLightRig(spec: unknown, opts?: {
    bounds?: Box3;
    shadowMapSize?: number;
}): LightRig;
/**
 * @typedef {object} Presentation
 * @property {import('./studio.js').Studio} studio @property {PresentationSet | null} set @property {LightRig | null} rig
 * @property {(fx: import('./postfx.js').PostFX) => Promise<void>} attach Bloom and AO (the studio's).
 * @property {(dt?: number, camera?: import('three').Camera) => void} update
 * @property {() => void} dispose
 */
/**
 * The presentation an exported model carries (asset.extras.presentation: {look, env?, set?, light?}) on a scene: the
 * look's environment (createStudio), its set and its lights, as Agent Art's preview {look, set, light} draws them. A
 * look with a default stage (showroom: studio backdrop + kicker; bay: hangar floor + bounce) brings it unless the
 * block names set / light itself (false = none).
 *   const pres = stagePresentation(json.asset.extras.presentation, { scene, renderer, models: asset.scene, camera });
 *   await pres.attach(fx); each frame pres.update(dt, camera); fx.render(); pres.dispose();
 * @param {Record<string, any>} block
 * @param {{ scene: import('three').Scene, renderer: import('three').WebGLRenderer, models: import('three').Object3D | import('three').Object3D[], camera?: import('three').Camera, tier?: import('./envpresets.js').EnvTier }} opts
 * @returns {Presentation}
 */
export function stagePresentation(block: Record<string, any>, opts: {
    scene: import("three").Scene;
    renderer: import("three").WebGLRenderer;
    models: import("three").Object3D | import("three").Object3D[];
    camera?: import("three").Camera;
    tier?: import("./envpresets.js").EnvTier;
}): Presentation;
/** X3: the brightest a rig point / spot light may make its nearest surface (irradiance at decay 2, under the looks' bloom threshold). */
export const PEAK: 3;
/** Y4: lights of a rig that get a shadow map (the look's sun has its own on top). */
export const MAX_SHADOW_LIGHTS: 2;
export type PresentationSet = {
    /**
     * Everything the set adds (userData.helper = true: not the model, not in its bounds).
     */
    group: Group;
    params: import("./stagepresets.js").SetParams;
    /**
     * Hide for orthographic shots (the set is a perspective backdrop).
     */
    show: (visible: boolean) => void;
    info: () => {
        kind: string;
        radius: number;
        markings: number;
        floor_y: number;
        walls?: number;
        fixtures?: number;
        cloth?: number;
    };
    dispose: () => void;
};
export type LightRig = {
    group: Group;
    lights: import("three").Light[];
    params: import("./stagepresets.js").LightParams[];
    /**
     * Turn shadow casting on for these objects (and cap hot spots).
     */
    castFrom: (casters?: import("three").Object3D[]) => void;
    info: () => {
        capped: {
            name: string;
            from: number;
            to: number;
            near: number;
        }[];
        bulbs: number;
        ranged: {
            name: string;
            range: number;
        }[];
    };
    dispose: () => void;
};
export type Presentation = {
    studio: import("./studio.js").Studio;
    set: PresentationSet | null;
    rig: LightRig | null;
    /**
     * Bloom and AO (the studio's).
     */
    attach: (fx: import("./postfx.js").PostFX) => Promise<void>;
    update: (dt?: number, camera?: import("three").Camera) => void;
    dispose: () => void;
};
import { Box3 } from 'three';
import { resolveSet } from './stagepresets.js';
import { resolveLights } from './stagepresets.js';
import { SET_KINDS } from './stagepresets.js';
import { LOOK_STAGES } from './stagepresets.js';
import { resolvePresentation } from './stagepresets.js';
import { Group } from 'three';
export { resolveSet, resolveLights, SET_KINDS, LOOK_STAGES, resolvePresentation };
