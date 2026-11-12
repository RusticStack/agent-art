/**
 * Give the water surfaces under root their water look. Only materials with userData.water === true are touched.
 * @param {import('three').Object3D} root
 * @param {WaterOptions} [opts]
 * @returns {WaterControl}
 */
export function applyWater(root: import("three").Object3D, opts?: WaterOptions): WaterControl;
export type WaterSky = {
    /**
     * Sky colour at the horizon.
     */
    horizon?: import("three").ColorRepresentation | undefined;
    /**
     * Sky colour straight up.
     */
    zenith?: import("three").ColorRepresentation | undefined;
    /**
     * Direction towards the sun (normalised for you).
     */
    sun?: [number, number, number] | undefined;
    /**
     * Colour of the sun's glow.
     */
    sunColor?: import("three").ColorRepresentation | undefined;
};
export type WaterOptions = {
    /**
     * Default 'medium'.
     */
    tier?: "low" | "medium" | "high" | undefined;
    /**
     * Take the sky and the sun from this environment, live at update().
     */
    environment?: import("./environment.js").Environment | undefined;
    /**
     * Explicit sky values; each wins over the environment's.
     */
    sky?: WaterSky | undefined;
    /**
     * Shore colour. Default: the material's colour, lighter, more transparent.
     */
    shallow?: import("three").ColorRepresentation | undefined;
    /**
     * Deep colour. Default: the material's colour, a bit darker, more opaque.
     */
    deep?: import("three").ColorRepresentation | undefined;
    /**
     * Ripple strength 0..2 (medium and high). Default 1.
     */
    strength?: number | undefined;
    /**
     * Ripple and drift speed. Default 1.
     */
    speed?: number | undefined;
    /**
     * Sky reflection 0..1 (medium and high). Default 0.35 on medium, 0.6 on high.
     */
    reflect?: number | undefined;
    /**
     * Strength of the edge tint and reflection. Default 1.
     */
    fresnel?: number | undefined;
};
export type WaterControl = {
    /**
     * Set the water clock and re-read the environment (call once per frame). The clock is ABSOLUTE seconds (the ripples and the drift are a function of it, not accumulated steps): pass the same time and you get the same water; a NaN or an Infinity is ignored (the clock keeps its last value).
     */
    update: (seconds: number) => void;
    /**
     * Change any option except the tier live.
     */
    set: (o: Omit<WaterOptions, "tier">) => void;
    /**
     * Put the original materials back and free the clones.
     */
    dispose: () => void;
    /**
     * Meshes with water.
     */
    meshes: number;
    /**
     * Material clones made.
     */
    materials: number;
};
