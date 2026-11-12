/**
 * The tone a district's windows are lit in: the project's window (emissive) colour, and four districts leaning toward its accent or
 * glass colour (same brightness), so a dusk skyline is not one warm colour. District 0 is the plain window colour.
 * @param {{ window: string, accent: string, glass: string }} c @param {number} k @returns {[number, number, number]}
 */
export function districtWindow(c: {
    window: string;
    accent: string;
    glass: string;
}, k: number): [number, number, number];
/**
 * Put a vista around a place.
 * @param {import('three').Scene} scene
 * @param {import('./environment.js').Environment | EnvParams | string | Record<string, any> | null} [env] The environment it sits in:
 *   createEnvironment()'s object (the vista shares its sky, sun and haze and follows env.set()), or a preset name / parameters
 *   (resolveEnvironment input), or nothing ('noon' colours and light).
 * @param {VistaOptions} [options]
 * @returns {Vista}
 */
export function createVista(scene: import("three").Scene, env?: import("./environment.js").Environment | EnvParams | string | Record<string, any> | null, options?: VistaOptions): Vista;
export type VistaParams = import("./vistapresets.js").VistaParams;
export type VistaLayout = import("./vistapresets.js").VistaLayout;
export type VistaTier = import("./vistapresets.js").VistaTier;
export type EnvParams = import("./envpresets.js").EnvParams;
export type VistaOptions = {
    seed?: number | undefined;
    clear?: number | undefined;
    clouds?: boolean | Record<string, any> | undefined;
    skyline?: boolean | Record<string, any> | undefined;
    /**
     * The vista description (vistapresets.js).
     */
    traffic?: boolean | Record<string, any> | undefined;
    /**
     * low | medium (default) | high: how many clouds, structures and lights, cloud detail.
     */
    tier?: import("./vistapresets.js").VistaTier | undefined;
    /**
     * The place (nothing of the vista comes inside it
     * grown by `clear`). Default: the box of the scene's own content (helpers and the environment left out).
     */
    bounds?: import("three").Object3D<import("three").Object3DEventMap> | Box3 | {
        min: number[];
        max: number[];
    } | undefined;
    /**
     * Starting time in seconds (deterministic previews pass 0). Default 0.
     */
    time?: number | undefined;
};
export type Vista = {
    /**
     * The resolved description (lights follow the environment when not given).
     */
    params: VistaParams;
    /**
     * Where everything stands (world metres).
     */
    layout: VistaLayout;
    tier: VistaTier;
    /**
     * Everything the vista adds (one child of the scene).
     */
    group: Group;
    /**
     * Advance the drift, the traffic and the beacons by dt seconds; picks up a changed environment (env.set()).
     */
    update: (dt?: number) => void;
    /**
     *   reach: the farthest point from the place's centre (m): the camera's far plane should pass it.
     */
    info: () => {
        tier: VistaTier;
        drawCalls: number;
        triangles: number;
        skyline: number;
        beacons: number;
        clouds: number;
        traffic: number;
        lights: number;
        reach: number;
    };
    /**
     * Take the vista off the scene and free it.
     */
    dispose: () => void;
};
import { Box3 } from 'three';
import { Group } from 'three';
