/**
 * Find the emissive groups under root (world space).
 * @param {import('three').Object3D} root @param {number} [cluster] @returns {GlowGroup[]}
 */
export function glowGroups(root: import("three").Object3D, cluster?: number): GlowGroup[];
/**
 * @typedef {object} GlowLights
 * @property {Group} group @property {PointLight[]} lights @property {GlowGroup[]} groups Every group found.
 * @property {() => { groups: number, lights: number }} info
 * @property {() => void} dispose
 */
/**
 * Add one bounded point light per emissive group (brightest first, at most max).
 * @param {import('three').Object3D} root @param {GlowOptions} [opts] @returns {GlowLights}
 */
export function createGlowLights(root: import("three").Object3D, opts?: GlowOptions): GlowLights;
export type GlowOptions = {
    /**
     * Lights at most (brightest first). Default 6.
     */
    max?: number | undefined;
    /**
     * Scales every light. Default 1.
     */
    strength?: number | undefined;
    /**
     * Range in group sizes. Default 6 (at least 0.35 m).
     */
    reach?: number | undefined;
    /**
     * Emissive triangles closer than this (metres) are one group. Default 0.25.
     */
    cluster?: number | undefined;
};
export type GlowGroup = {
    /**
     * Light position (world).
     */
    at: Vector3;
    /**
     * Linear emissive colour (normalised to its brightest channel).
     */
    color: Color;
    /**
     * Emissive strength x area (m^2).
     */
    power: number;
    /**
     * Group size (m).
     */
    size: number;
};
export type GlowLights = {
    group: Group;
    lights: PointLight[];
    /**
     * Every group found.
     */
    groups: GlowGroup[];
    info: () => {
        groups: number;
        lights: number;
    };
    dispose: () => void;
};
import { Vector3 } from 'three';
import { Color } from 'three';
import { Group } from 'three';
import { PointLight } from 'three';
