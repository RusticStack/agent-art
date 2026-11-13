/**
 * Turn exported area lights, interior markers and moving groups under root into live three.js objects.
 * @param {any} scene The scene (fog is set on it; lights go under a group added to it).
 * @param {InteriorOptions} [o]
 * @returns {InteriorControl}
 */
export function createInterior(scene: any, o?: InteriorOptions): InteriorControl;
export namespace INTERIOR_TIERS {
    let low: number;
    let medium: number;
    let high: number;
}
/** Door leaves by default: room door leaves (door<k>_<j>) and any node named like a door. */
export const DOOR_RE: RegExp;
export type InteriorTier = "low" | "medium" | "high";
export type GroupRule = {
    /**
     * Node name (exact) or pattern.
     */
    match: RegExp | string;
    /**
     * Turn axis in the node's own frame. Default 'y'.
     */
    axis?: "z" | "y" | "x" | undefined;
    /**
     * Degrees at open = 1. Default 90 (doors), -80 for other turning groups.
     */
    angle?: number | undefined;
    /**
     * Slide by this offset (metres, node's parent frame) instead of turning.
     */
    slide?: [number, number, number] | undefined;
};
export type InteriorOptions = {
    /**
     * Where to look for the exported nodes. Default the scene.
     */
    root?: any;
    /**
     * How many area lights become RectAreaLights. Default medium.
     */
    tier?: InteriorTier | undefined;
    /**
     * Scales every area light (extras.light.intensity x this x 4). Default 1.
     */
    intensity?: number | undefined;
    /**
     * Per-room fog in update(camera). Default true.
     */
    fog?: boolean | undefined;
    /**
     * Scales the marker's haze density. Default 1.
     */
    fogScale?: number | undefined;
    /**
     * A faint haze box per room with haze. Default false.
     */
    volumes?: boolean | undefined;
    /**
     * Moving groups besides the door leaves (shutters, hatches ...).
     */
    groups?: GroupRule[] | undefined;
    /**
     * Opening speed, share of the travel per second. Default 1.5.
     */
    speed?: number | undefined;
    /**
     * X13: small emissive lamps and screens light what is near them (createGlowLights
     * on root: one bounded point light per emissive group, brightest first). Default false.
     */
    glow?: boolean | import("./glow.js").GlowOptions | undefined;
};
export type InteriorRoom = {
    /**
     * Marker node name.
     */
    name: string;
    /**
     * World box (Box3).
     */
    box: any;
    haze: {
        color: string;
        density: number;
    } | null;
    /**
     * Lights the room declared.
     */
    lights: number;
};
export type InteriorMover = {
    /**
     * The moving node.
     */
    node: any;
    mode: "turn" | "slide";
    /**
     * Current opening 0..1.
     */
    amount: number;
    /**
     * Where it is going.
     */
    target: number;
};
export type InteriorControl = {
    /**
     * What createInterior added (lights, volumes).
     */
    group: any;
    /**
     * The RectAreaLights.
     */
    lights: any[];
    /**
     * Area light nodes found (lights.length may be fewer: tier).
     */
    areaFound: number;
    rooms: InteriorRoom[];
    /**
     * Door leaves and moving groups.
     */
    movers: InteriorMover[];
    /**
     * Fog of the room the camera is in; eases movers. -> that room
     */
    update: (camera?: any, dt?: number) => (InteriorRoom | null);
    /**
     * Set the target opening of matching movers (default all doors, 1). -> how many
     */
    open: (match?: RegExp | string, amount?: number) => number;
    /**
     * Remove what it added, put the fog and the movers back.
     */
    dispose: () => void;
};
