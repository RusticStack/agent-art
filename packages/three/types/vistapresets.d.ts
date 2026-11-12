/** The nearest valid name (edit distance), for did-you-mean messages. @param {string} key @param {readonly string[]} valid */
export function vistaNearest(key: string, valid: readonly string[]): string | null;
/**
 * The defaults a time of day gives: lights from the environment's emissive boost (noon 0, golden hour 0.4, pink dusk 0.8,
 * night 1), more cloud banks under a cloudier sky, more traffic lights after dark.
 * @param {{ emissive?: number, clouds?: { coverage?: number } } | null} [env] Resolved environment parameters (envpresets.js); none = noon.
 */
export function vistaDefaults(env?: {
    emissive?: number;
    clouds?: {
        coverage?: number;
    };
} | null): {
    lights: number;
    banks: number;
    traffic: number;
};
/**
 * Check a vista description: every key known (did-you-mean otherwise), numbers finite and in range, colours '#rrggbb'.
 * Throws with the fix. @param {unknown} input
 */
export function checkVista(input: unknown): void;
/**
 * Every field of a vista: the description over the defaults, 'auto' resolved for the environment.
 * @param {true | Record<string, any> | null} [input] true or {} = the defaults.
 * @param {{ emissive?: number, clouds?: { coverage?: number } } | null} [env] Resolved environment parameters (they set the 'auto' fields).
 * @returns {VistaParams}
 */
export function resolveVista(input?: true | Record<string, any> | null, env?: {
    emissive?: number;
    clouds?: {
        coverage?: number;
    };
} | null): VistaParams;
/** The tier budgets, validated. @param {VistaTier | string} [tier] Default 'medium'. */
export function vistaTier(tier?: VistaTier | string): {
    skyline: number;
    banks: number;
    cumulus: number;
    traffic: number;
    blobs: number;
    detail: number;
};
/** A seeded generator (mulberry32) on its own stream: changing the traffic never moves the skyline. @param {number} seed @param {number} stream */
export function vistaRandom(seed: number, stream: number): () => number;
/**
 * @typedef {object} VistaLayout
 * @property {number[]} centre The place's centre [x, z] (m).
 * @property {number} radius The place's half-diagonal in plan (m); everything stands outside the circle round the box grown by clear.
 * @property {number} floor The place's lowest point (m), the reference for the skyline's deck heights.
 * @property {{ kind: string, x: number, y: number, z: number, yaw: number, s: number, hs: number, ex: number, ez: number, lit: number, prio: number, district: number }[]} skyline
 *   Structures: kind (VISTA_KINDS), the deck's centre, turn (rad), scale (m per unit), its own proportions (hs: height
 *   stretch above the deck, ex / ez: plan stretch along its own x / z), share of lit windows, thinning priority, district (0..4: windows are lit in the district's tone).
 * @property {{ x: number, y: number, z: number }[]} beacons Blinking points on the tallest tops.
 * @property {{ kind: 'sea' | 'cumulus', x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, prio: number }[]} clouds
 *   Clouds: the base centre, turn, size (m). Sea banks sit sunk in the cloud sea below every structure; cumulus stand
 *   beyond the skyline, so neither meets a structure while they drift round the centre.
 * @property {{ r: number, y: number, amp: number, speed: number }[]} lanes Traffic lanes: circles round the centre (radius, height, vertical wave in m, angular speed rad/s, signed).
 * @property {{ lane: number, phase: number, color: string }[]} traffic Lights on the lanes: start angle (rad), colour.
 */
/**
 * Where everything of a vista goes, deterministic for (params, bounds, seaY, tier). Nothing is inside the bounds grown
 * by params.clear: every item stands outside the circle round that grown box by at least its own radius.
 * @param {VistaParams} params From resolveVista.
 * @param {VistaBounds} bounds The place's box (world metres).
 * @param {{ tier?: VistaTier | string, seaY?: number }} [opts] seaY: the cloud sea's height (the environment's cloud_sea.height, default -60).
 * @returns {VistaLayout}
 */
export function vistaLayout(params: VistaParams, bounds: VistaBounds, opts?: {
    tier?: VistaTier | string;
    seaY?: number;
}): VistaLayout;
/**
 * Does any part of the layout come inside the box grown by `clear` (plan circles and height ranges)? -> the offending
 * items, [] when none. The runtime and the tests use it.
 * @param {VistaLayout} L @param {VistaBounds} bounds @param {number} clear
 */
export function vistaIntrusions(L: VistaLayout, bounds: VistaBounds, clear: number): ({
    kind: string;
    x: number;
    y: number;
    z: number;
    yaw: number;
    s: number;
    hs: number;
    ex: number;
    ez: number;
    lit: number;
    prio: number;
    district: number;
} | {
    kind: "sea" | "cumulus";
    x: number;
    y: number;
    z: number;
    yaw: number;
    sx: number;
    sy: number;
    sz: number;
    prio: number;
} | {
    r: number;
    y: number;
    amp: number;
    speed: number;
})[];
/** @typedef {'low' | 'medium' | 'high'} VistaTier */
/** @typedef {{ min: number[], max: number[] }} VistaBounds Axis-aligned box in world metres. */
/**
 * @typedef {object} VistaParams
 * @property {number} seed
 * @property {number} clear Gap in m kept between the place's bounds and anything of the vista.
 * @property {VistaTier} tier The tier the preview draws (createVista's tier option wins); default medium.
 * @property {{ on: boolean, banks: number, cumulus: number, near: number, far: number, scale: number, drift: number }} clouds
 *   Cloud banks sunk in the cloud sea and tall cumulus near the horizon beyond the skyline; size scale; drift in m/s.
 * @property {{ on: boolean, count: number, near: number, far: number, height: number, lights: number,
 *   colors: { base: string, secondary: string, accent: string, glass: string, window: string } }} skyline
 *   Distant platforms and towers: how many, the depth range, the tallest tower in m, window and beacon lights 0..1.
 * @property {{ on: boolean, lanes: number, count: number, speed: number, near: number, far: number }} traffic
 *   Moving lights on lanes around the place: lanes, lights, speed in m/s, depth range.
 */
/** What a vista holds when nothing is said ('auto' fields follow the environment, see vistaDefaults). */
export const VISTA_DEFAULTS: Readonly<{
    seed: 1;
    clear: 40;
    tier: "medium";
    clouds: {
        banks: string;
        cumulus: number;
        near: number;
        far: number;
        scale: number;
        drift: number;
    };
    skyline: {
        count: number;
        near: number;
        far: number;
        height: number;
        lights: string;
        colors: {
            base: string;
            secondary: string;
            accent: string;
            glass: string;
            window: string;
        };
    };
    traffic: {
        lanes: number;
        count: string;
        speed: number;
        near: number;
        far: number;
    };
}>;
/**
 * Tier budgets: the most of each thing a tier draws (a vista asking for more is thinned by a fixed priority, so a low
 * tier's skyline is a subset of the medium one's), cloud blobs per cloud and their icosphere detail.
 * @type {Record<VistaTier, { skyline: number, banks: number, cumulus: number, traffic: number, blobs: number, detail: number }>}
 */
export const VISTA_TIERS: Record<VistaTier, {
    skyline: number;
    banks: number;
    cumulus: number;
    traffic: number;
    blobs: number;
    detail: number;
}>;
/**
 * Skyline structure kinds, in units of the structure's scale s (metres = unit * s): footprint radius r, lowest and
 * highest point, the scale range in m and the beacons ([x, y] in the structure's own frame, x along its turn). The runtime builds each from a few low-poly solids in
 * the place's design language (a rounded deck with an under-cone, glass shafts with white fins, a sweeping canopy).
 */
export const VISTA_KINDS: Readonly<{
    platform: {
        r: number;
        y0: number;
        y1: number;
        s: number[];
        beacons: never[];
    };
    canopy: {
        r: number;
        y0: number;
        y1: number;
        s: number[];
        beacons: never[];
    };
    tower: {
        r: number;
        y0: number;
        y1: number;
        s: number[];
        beacons: number[][];
    };
    twin: {
        r: number;
        y0: number;
        y1: number;
        s: number[];
        beacons: number[][];
    };
    spire: {
        r: number;
        y0: number;
        y1: number;
        s: number[];
        beacons: number[][];
    };
}>;
export type VistaLayout = {
    /**
     * The place's centre [x, z] (m).
     */
    centre: number[];
    /**
     * The place's half-diagonal in plan (m); everything stands outside the circle round the box grown by clear.
     */
    radius: number;
    /**
     * The place's lowest point (m), the reference for the skyline's deck heights.
     */
    floor: number;
    /**
     *   Structures: kind (VISTA_KINDS), the deck's centre, turn (rad), scale (m per unit), its own proportions (hs: height
     *   stretch above the deck, ex / ez: plan stretch along its own x / z), share of lit windows, thinning priority, district (0..4: windows are lit in the district's tone).
     */
    skyline: {
        kind: string;
        x: number;
        y: number;
        z: number;
        yaw: number;
        s: number;
        hs: number;
        ex: number;
        ez: number;
        lit: number;
        prio: number;
        district: number;
    }[];
    /**
     * Blinking points on the tallest tops.
     */
    beacons: {
        x: number;
        y: number;
        z: number;
    }[];
    /**
     *   Clouds: the base centre, turn, size (m). Sea banks sit sunk in the cloud sea below every structure; cumulus stand
     *   beyond the skyline, so neither meets a structure while they drift round the centre.
     */
    clouds: {
        kind: "sea" | "cumulus";
        x: number;
        y: number;
        z: number;
        yaw: number;
        sx: number;
        sy: number;
        sz: number;
        prio: number;
    }[];
    /**
     * Traffic lanes: circles round the centre (radius, height, vertical wave in m, angular speed rad/s, signed).
     */
    lanes: {
        r: number;
        y: number;
        amp: number;
        speed: number;
    }[];
    /**
     * Lights on the lanes: start angle (rad), colour.
     */
    traffic: {
        lane: number;
        phase: number;
        color: string;
    }[];
};
export type VistaTier = "low" | "medium" | "high";
/**
 * Axis-aligned box in world metres.
 */
export type VistaBounds = {
    min: number[];
    max: number[];
};
export type VistaParams = {
    seed: number;
    /**
     * Gap in m kept between the place's bounds and anything of the vista.
     */
    clear: number;
    /**
     * The tier the preview draws (createVista's tier option wins); default medium.
     */
    tier: VistaTier;
    /**
     *   Cloud banks sunk in the cloud sea and tall cumulus near the horizon beyond the skyline; size scale; drift in m/s.
     */
    clouds: {
        on: boolean;
        banks: number;
        cumulus: number;
        near: number;
        far: number;
        scale: number;
        drift: number;
    };
    /**
     *   Distant platforms and towers: how many, the depth range, the tallest tower in m, window and beacon lights 0..1.
     */
    skyline: {
        on: boolean;
        count: number;
        near: number;
        far: number;
        height: number;
        lights: number;
        colors: {
            base: string;
            secondary: string;
            accent: string;
            glass: string;
            window: string;
        };
    };
    /**
     *   Moving lights on lanes around the place: lanes, lights, speed in m/s, depth range.
     */
    traffic: {
        on: boolean;
        lanes: number;
        count: number;
        speed: number;
        near: number;
        far: number;
    };
};
