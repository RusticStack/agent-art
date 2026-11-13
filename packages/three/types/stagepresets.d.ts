/** The default markings of a kind, fitted to a footprint half-size [hx, hz] (metres). @param {SetKind} kind @param {number[]} half */
export function defaultMarkings(kind: SetKind, half: number[]): ({
    kind: string;
    at: number[];
    size: number[];
    w: number;
    color: string;
    from?: undefined;
    to?: undefined;
    color2?: undefined;
} | {
    kind: string;
    from: number[];
    to: number[];
    w: number;
    color: string;
    at?: undefined;
    size?: undefined;
    color2?: undefined;
} | {
    kind: string;
    at: number[];
    size: number[];
    color: string;
    color2: string;
    w?: undefined;
    from?: undefined;
    to?: undefined;
})[] | {
    kind: string;
    at: number[];
    r: number;
    w: number;
    color: string;
}[];
/**
 * A set: a kind name or {kind, ...overrides}; null / false = none. Unknown kinds and fields throw with the valid ones.
 * @param {unknown} input @returns {SetParams | null}
 */
export function resolveSet(input: unknown): SetParams | null;
/**
 * A light rig: one light or a list. Each light {name?, kind?:"directional"|"point"|"spot", azimuth?, elevation? |
 * dir?:[x,y,z] (toward the light), at?:[x,y,z] m (point / spot), aim?, color?, intensity?, range? m, cone? deg,
 * shadow?, softness?}. -> LightParams[] (names filled: key, fill, rim, light3 ..).
 * @param {unknown} input @returns {LightParams[]}
 */
export function resolveLights(input: unknown): LightParams[];
/**
 * A presentation block for an exported model or scene manifest: {look?, set?, light?} with each part validated
 * (look is checked by the caller against the look names). -> {look, set, light} with resolved set and lights.
 * @param {unknown} input
 */
export function resolvePresentation(input: unknown): {
    light?: LightParams[] | undefined;
    set?: SetParams | null | undefined;
    env?: any;
    look?: any;
} | null;
/** @typedef {'hangar_floor' | 'studio' | 'pad' | 'void'} SetKind */
/**
 * @typedef {object} Marking A painted floor marking (metres, floor plane x / z, centred on the model's footprint).
 * @property {'line' | 'box' | 'ring' | 'stripe' | 'pad' | 'hazard' | 'text'} kind line = a straight stripe from..to; box = a
 *   rectangle outline (at, size [w, d]); ring = a circle outline (at, r); stripe / hazard = hazard stripes inside a box
 *   (at, size, color2); pad = a filled rectangle (size) or disc (r); text = painted letters (text, h, rotate).
 * @property {string} [text] @property {number} [h] @property {number} [rotate]
 * @property {number[]} [from] @property {number[]} [to] @property {number[]} [at] @property {number[]} [size]
 * @property {number} [r] @property {number} [w] Line width (m). @property {string} [color] @property {string} [color2]
 */
/**
 * @typedef {object} SetParams
 * @property {SetKind} kind
 * @property {string} color Floor / backdrop colour.
 * @property {string} seam Panel seam colour (hangar_floor) or the backdrop's far colour (studio: the gradient's dark end).
 * @property {number} panel Floor panel size (m; hangar_floor, pad).
 * @property {number} rough Floor roughness 0..1 (lower = sharper reflections of the lights).
 * @property {number} metal Floor metalness 0..1.
 * @property {number} size Floor or backdrop radius (m); 0 = fitted (8 x the model's radius, at least 12 m).
 * @property {boolean} shadow The floor takes the model's shadow (false = no floor shadow).
 * @property {number} contact Contact darkening under the model 0..1 (a soft dark pool, the ground AO).
 * @property {Marking[]} markings Painted markings ([] = none; null in the input = the kind's defaults).
 * @property {number} [seams] Seam contrast 0..1 (hangar_floor, pad; 1 = the seam colour, 0 = no seams).
 * @property {{ sides: string[], distance: number, height: number, color: string, fixtures: number | Fixture[], panel?: number }} [walls] Hangar walls.
 * @property {number} [insets] X11: floor panel insets 0..1 (a recessed inner panel on every floor panel).
 * @property {number} [bolts] X11: bolts per floor panel side (0..8; 0 = the corner bolts only).
 * @property {{ size: number[], facet: number, fold: number, seed: number, color: string, mesh?: { pos: number[], idx: number[], col?: number[], unit?: boolean } }} [cloth] X11: a cloth ground.
 */
/**
 * @typedef {object} Fixture X11: a simple faceted kit piece on a hangar wall (never in the model's bounds).
 * @property {'console' | 'pillar' | 'pipe_run' | 'light_strip' | 'panel' | 'vent' | 'door' | 'crate'} kind
 * @property {string} wall Which wall (one of walls.sides).
 * @property {number[]} at [u, y]: metres along the wall (0 = its middle, + to the right seen from the model) and height above the floor.
 * @property {number[]} size [w, h, d] metres.
 * @property {string} color @property {string} glow Emissive colour (light_strip, console screen, door light).
 * @property {number} intensity Emissive strength (light_strip; 1 = default). @property {number} n Pipes (pipe_run) or slats (vent).
 */
/**
 * @typedef {object} LightParams One extra light of a light rig.
 * @property {string} name
 * @property {'directional' | 'point' | 'spot' | 'pool'} kind
 * @property {number} azimuth Direction toward a directional light (deg).
 * @property {number} elevation
 * @property {number[] | null} at Position of a point / spot light, metres in model space.
 * @property {number[] | null} aim What a spot light points at (default the model centre).
 * @property {string} color
 * @property {number} intensity Directional: like the env sun (2-4 = a key). Point / spot: candela-like (10-200).
 * @property {number} range Point / spot falloff distance (m; 0 = no limit).
 * @property {number} cone Spot cone (deg, full angle).
 * @property {boolean} shadow Casts soft shadows (at most two lights of the rig do, of any kind; the look's sun has its own).
 * @property {boolean} [key] Y4: a spot / point / pool light that replaces the look's sun as the key.
 * @property {string} [tint] Y4: the colour this light's shadow lets through (one tint per render).
 * @property {number} softness Shadow softness (PCF radius, texels).
 * @property {number} [strength] X9: how much of this light the shadow blocks, 0..1 (default 1).
 * @property {boolean} [sun] X9: false = a shadow-casting directional light does not take the look's sun direction.
 * @property {boolean} [bulb] Draw a small glowing bulb at a point / spot light.
 * @property {boolean} [peak] false = no cap on the hot spot of a light very close to a surface.
 * @property {number} [falloff] X13: how fast a point / spot / pool light fades with distance (the decay exponent, 0..4; 2 =
 *   physical). A pool takes 2 by default and shines down as a soft cone (a pool on the seat, far corners dark); falloff 0 =
 *   the old even fill.
 */
export const SET_KINDS: readonly SetKind[];
export namespace SET_PRESETS {
    export namespace hangar_floor {
        let color: string;
        let seam: string;
        let panel: number;
        let rough: number;
        let metal: number;
        let size: number;
        let shadow: boolean;
        let contact: number;
        let markings: null;
    }
    export namespace studio {
        let color_1: string;
        export { color_1 as color };
        let seam_1: string;
        export { seam_1 as seam };
        let panel_1: number;
        export { panel_1 as panel };
        let rough_1: number;
        export { rough_1 as rough };
        let metal_1: number;
        export { metal_1 as metal };
        let size_1: number;
        export { size_1 as size };
        let shadow_1: boolean;
        export { shadow_1 as shadow };
        let contact_1: number;
        export { contact_1 as contact };
        let markings_1: never[];
        export { markings_1 as markings };
    }
    export namespace pad {
        let color_2: string;
        export { color_2 as color };
        let seam_2: string;
        export { seam_2 as seam };
        let panel_2: number;
        export { panel_2 as panel };
        let rough_2: number;
        export { rough_2 as rough };
        let metal_2: number;
        export { metal_2 as metal };
        let size_2: number;
        export { size_2 as size };
        let shadow_2: boolean;
        export { shadow_2 as shadow };
        let contact_2: number;
        export { contact_2 as contact };
        let markings_2: null;
        export { markings_2 as markings };
    }
    export namespace _void {
        let color_3: string;
        export { color_3 as color };
        let seam_3: string;
        export { seam_3 as seam };
        let panel_3: number;
        export { panel_3 as panel };
        let rough_3: number;
        export { rough_3 as rough };
        let metal_3: number;
        export { metal_3 as metal };
        let size_3: number;
        export { size_3 as size };
        let shadow_3: boolean;
        export { shadow_3 as shadow };
        let contact_3: number;
        export { contact_3 as contact };
        let markings_3: never[];
        export { markings_3 as markings };
    }
    export { _void as void };
}
export const FIXTURE_KINDS: string[];
export namespace FIXTURE_SIZE {
    export let console: number[];
    export let pillar: number[];
    export let pipe_run: number[];
    export let light_strip: number[];
    let panel_4: number[];
    export { panel_4 as panel };
    export let vent: number[];
    export let door: number[];
    export let crate: number[];
}
export const MAX_LIGHTS: 8;
export function dirOf(az: number, el: number): number[];
/** The set and lights a look brings when the call names none (look:"bay" stands the model on a hangar floor). */
export const LOOK_STAGES: Record<string, {
    set?: string;
    light?: object[];
}>;
export type SetKind = "hangar_floor" | "studio" | "pad" | "void";
/**
 * A painted floor marking (metres, floor plane x / z, centred on the model's footprint).
 */
export type Marking = {
    /**
     * line = a straight stripe from..to; box = a
     * rectangle outline (at, size [w, d]); ring = a circle outline (at, r); stripe / hazard = hazard stripes inside a box
     * (at, size, color2); pad = a filled rectangle (size) or disc (r); text = painted letters (text, h, rotate).
     */
    kind: "line" | "box" | "ring" | "stripe" | "pad" | "hazard" | "text";
    text?: string | undefined;
    h?: number | undefined;
    rotate?: number | undefined;
    from?: number[] | undefined;
    to?: number[] | undefined;
    at?: number[] | undefined;
    size?: number[] | undefined;
    r?: number | undefined;
    /**
     * Line width (m).
     */
    w?: number | undefined;
    color?: string | undefined;
    color2?: string | undefined;
};
export type SetParams = {
    kind: SetKind;
    /**
     * Floor / backdrop colour.
     */
    color: string;
    /**
     * Panel seam colour (hangar_floor) or the backdrop's far colour (studio: the gradient's dark end).
     */
    seam: string;
    /**
     * Floor panel size (m; hangar_floor, pad).
     */
    panel: number;
    /**
     * Floor roughness 0..1 (lower = sharper reflections of the lights).
     */
    rough: number;
    /**
     * Floor metalness 0..1.
     */
    metal: number;
    /**
     * Floor or backdrop radius (m); 0 = fitted (8 x the model's radius, at least 12 m).
     */
    size: number;
    /**
     * The floor takes the model's shadow (false = no floor shadow).
     */
    shadow: boolean;
    /**
     * Contact darkening under the model 0..1 (a soft dark pool, the ground AO).
     */
    contact: number;
    /**
     * Painted markings ([] = none; null in the input = the kind's defaults).
     */
    markings: Marking[];
    /**
     * Seam contrast 0..1 (hangar_floor, pad; 1 = the seam colour, 0 = no seams).
     */
    seams?: number | undefined;
    /**
     * Hangar walls.
     */
    walls?: {
        sides: string[];
        distance: number;
        height: number;
        color: string;
        fixtures: number | Fixture[];
        panel?: number;
    } | undefined;
    /**
     * X11: floor panel insets 0..1 (a recessed inner panel on every floor panel).
     */
    insets?: number | undefined;
    /**
     * X11: bolts per floor panel side (0..8; 0 = the corner bolts only).
     */
    bolts?: number | undefined;
    /**
     * X11: a cloth ground.
     */
    cloth?: {
        size: number[];
        facet: number;
        fold: number;
        seed: number;
        color: string;
        mesh?: {
            pos: number[];
            idx: number[];
            col?: number[];
            unit?: boolean;
        };
    } | undefined;
};
/**
 * X11: a simple faceted kit piece on a hangar wall (never in the model's bounds).
 */
export type Fixture = {
    kind: "console" | "pillar" | "pipe_run" | "light_strip" | "panel" | "vent" | "door" | "crate";
    /**
     * Which wall (one of walls.sides).
     */
    wall: string;
    /**
     * [u, y]: metres along the wall (0 = its middle, + to the right seen from the model) and height above the floor.
     */
    at: number[];
    /**
     * [w, h, d] metres.
     */
    size: number[];
    color: string;
    /**
     * Emissive colour (light_strip, console screen, door light).
     */
    glow: string;
    /**
     * Emissive strength (light_strip; 1 = default).
     */
    intensity: number;
    /**
     * Pipes (pipe_run) or slats (vent).
     */
    n: number;
};
/**
 * One extra light of a light rig.
 */
export type LightParams = {
    name: string;
    kind: "directional" | "point" | "spot" | "pool";
    /**
     * Direction toward a directional light (deg).
     */
    azimuth: number;
    elevation: number;
    /**
     * Position of a point / spot light, metres in model space.
     */
    at: number[] | null;
    /**
     * What a spot light points at (default the model centre).
     */
    aim: number[] | null;
    color: string;
    /**
     * Directional: like the env sun (2-4 = a key). Point / spot: candela-like (10-200).
     */
    intensity: number;
    /**
     * Point / spot falloff distance (m; 0 = no limit).
     */
    range: number;
    /**
     * Spot cone (deg, full angle).
     */
    cone: number;
    /**
     * Casts soft shadows (at most two lights of the rig do, of any kind; the look's sun has its own).
     */
    shadow: boolean;
    /**
     * Y4: a spot / point / pool light that replaces the look's sun as the key.
     */
    key?: boolean | undefined;
    /**
     * Y4: the colour this light's shadow lets through (one tint per render).
     */
    tint?: string | undefined;
    /**
     * Shadow softness (PCF radius, texels).
     */
    softness: number;
    /**
     * X9: how much of this light the shadow blocks, 0..1 (default 1).
     */
    strength?: number | undefined;
    /**
     * X9: false = a shadow-casting directional light does not take the look's sun direction.
     */
    sun?: boolean | undefined;
    /**
     * Draw a small glowing bulb at a point / spot light.
     */
    bulb?: boolean | undefined;
    /**
     * false = no cap on the hot spot of a light very close to a surface.
     */
    peak?: boolean | undefined;
    /**
     * X13: how fast a point / spot / pool light fades with distance (the decay exponent, 0..4; 2 =
     * physical). A pool takes 2 by default and shines down as a soft cone (a pool on the seat, far corners dark); falloff 0 =
     * the old even fill.
     */
    falloff?: number | undefined;
};
