/**
 * @typedef {object} Lamp
 * @property {Vector3} pos World position of the light.
 * @property {Color} color
 * @property {number} intensity extras.light intensity (1 = a street lamp head).
 * @property {number} range Reach in metres.
 * @property {boolean} up The light points up (an uplight): a small pool at its foot.
 * @property {number | null} floor Height of the surface under it (null: nothing under it, no pool).
 */
/**
 * @typedef {object} LampControl
 * @property {Group} group What createLamps added (under root).
 * @property {Lamp[]} lamps Every lamp found.
 * @property {number} lights Real point lights (fixed per tier).
 * @property {number} pools Lamps with a floor pool.
 * @property {(camera?: import('three').Camera) => void} update Move the real lights to the lamps nearest the camera.
 * @property {(level: number) => void} setLevel 0 = off (noon), 1 = night.
 * @property {() => { lamps: number, lights: number, pools: number, draw_calls: number, level: number }} info
 * @property {() => void} dispose Remove and free everything createLamps made.
 */
/**
 * How much the lamps show under an environment (E6 params): 1 at night, a share at dusk and golden hour by the sun's
 * height, 0 in daylight.
 * @param {{ name?: string, stars?: number, sun?: { elevation?: number } } | null | undefined} params
 */
export function lampLevel(params: {
    name?: string;
    stars?: number;
    sun?: {
        elevation?: number;
    };
} | null | undefined): number;
/**
 * Light the place's lamps. Reads every object with userData.light under root.
 * @param {import('three').Object3D} root
 * @param {{ tier?: LampTier, maxLights?: number, intensity?: number, level?: number, camera?: import('three').Camera }} [opts]
 * @returns {LampControl}
 */
export function createLamps(root: import("three").Object3D, opts?: {
    tier?: LampTier;
    maxLights?: number;
    intensity?: number;
    level?: number;
    camera?: import("three").Camera;
}): LampControl;
export namespace LAMP_TIERS {
    let low: number;
    let medium: number;
    let high: number;
}
/** A lamp without a colour: about 3000 K. */
export const WARM: "#ffb870";
export type Lamp = {
    /**
     * World position of the light.
     */
    pos: Vector3;
    color: Color;
    /**
     * extras.light intensity (1 = a street lamp head).
     */
    intensity: number;
    /**
     * Reach in metres.
     */
    range: number;
    /**
     * The light points up (an uplight): a small pool at its foot.
     */
    up: boolean;
    /**
     * Height of the surface under it (null: nothing under it, no pool).
     */
    floor: number | null;
};
export type LampControl = {
    /**
     * What createLamps added (under root).
     */
    group: Group;
    /**
     * Every lamp found.
     */
    lamps: Lamp[];
    /**
     * Real point lights (fixed per tier).
     */
    lights: number;
    /**
     * Lamps with a floor pool.
     */
    pools: number;
    /**
     * Move the real lights to the lamps nearest the camera.
     */
    update: (camera?: import("three").Camera) => void;
    /**
     * 0 = off (noon), 1 = night.
     */
    setLevel: (level: number) => void;
    info: () => {
        lamps: number;
        lights: number;
        pools: number;
        draw_calls: number;
        level: number;
    };
    /**
     * Remove and free everything createLamps made.
     */
    dispose: () => void;
};
export type LampTier = "low" | "medium" | "high";
import { Vector3 } from 'three';
import { Color } from 'three';
import { Group } from 'three';
