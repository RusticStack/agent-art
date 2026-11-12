/**
 * @param {string | Record<string, any>} [spec] A preset (dusk, golden, day, night, storm) or {preset, ...overrides}.
 * @param {{ environment?: import('./environment.js').Environment, radius?: number }} [opts]
 * @returns {FacetSky}
 */
export function createFacetSky(spec?: string | Record<string, any>, opts?: {
    environment?: import("./environment.js").Environment;
    radius?: number;
}): FacetSky;
export type FacetSky = {
    /**
     * Add it to the scene.
     */
    group: Group;
    params: ReturnType<typeof resolveFacetSky>;
    /**
     * Centre on the camera and size to its far plane.
     */
    update: (camera?: import("three").Camera) => void;
    info: () => {
        triangles: number;
        clouds: number;
        stars: number;
    };
    /**
     * Remove it, free it, show the environment's own sky again.
     */
    dispose: () => void;
};
import { FACET_SKIES } from './fxsim.js';
import { FACET_SKY_NAMES } from './fxsim.js';
import { resolveFacetSky } from './fxsim.js';
import { facetSkyData } from './fxsim.js';
import { Group } from 'three';
export { FACET_SKIES, FACET_SKY_NAMES, resolveFacetSky, facetSkyData };
