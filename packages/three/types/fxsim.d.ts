/** mulberry-style hash of (seed, i, k) to [0, 1). @param {number} seed @param {number} i @param {number} k */
export function fxHash(seed: number, i: number, k: number): number;
/**
 * A spec with every default filled in (lengths x unit) and checked. Errors name the field and the fix.
 * @param {FxSpec} spec
 * @param {number} [unit] Units per metre of the defaults (1 = metres).
 */
export function resolveFX(spec: FxSpec, unit?: number): {
    kind: string;
    count: number;
    life: number;
    loop: any;
    t: number;
    at: number[];
    dir: number[];
    path: any;
    spread: number;
    speed: number;
    gravity: number;
    drag: number;
    size: number[];
    length: number;
    radius: number;
    radius_spawn: number;
    range: number;
    spin: number;
    hot: number;
    ramp: number[][];
    rampHex: string[];
    blend: any;
    shape: any;
    seed: number;
};
/**
 * The instances of an effect at time t: FX_STRIDE floats each (position, scale, quaternion, rgb, alpha). A piece that
 * is not alive has scale 0 and alpha 0. Fills `out` (reuse it every frame: no allocation for a resolved spec without
 * a path) and returns the number of live pieces.
 * @param {FxResolved} fx
 * @param {number} t seconds
 * @param {Float32Array} [out] length >= fx.count * FX_STRIDE
 */
export function fxInstances(fx: FxResolved, t: number, out?: Float32Array): number;
/**
 * A shape as flat-shaded triangles in unit size: puff / rock = a jittered icosahedron (radius about 1), the long shapes
 * run from z = 0 to z = 1 with radius 1 at their widest, tile = a hexagon plate in the z = 0 plane.
 * @param {FxShape} shape
 * @param {number} [seed]
 * @returns {{ positions: number[], normals: number[] }} non-indexed, three floats per vertex
 */
export function fxShapeTriangles(shape: FxShape, seed?: number): {
    positions: number[];
    normals: number[];
};
/**
 * A faceted sky spec with every field: a preset name, or {preset, ...overrides} (nested objects merge field by field).
 * @param {string | Record<string, any>} [spec]
 */
export function resolveFacetSky(spec?: string | Record<string, any>): Record<string, any>;
/** Unit direction of azimuth / elevation degrees (azimuth 0 = +z, 90 = +x; the environment helper's convention). */
export function skyDir(az: number, el: number): number[];
/**
 * The faceted sky's triangles on a unit sphere around the viewer: { dome, clouds, glow } each {positions, colors (rgba)},
 * stars {positions}. The dome is opaque; clouds alpha-blended; glow additive.
 * @param {ReturnType<typeof resolveFacetSky>} sky
 * @param {{ sunDir?: number[] }} [opts] The sun direction to use (the environment's), else the preset's.
 */
export function facetSkyData(sky: ReturnType<typeof resolveFacetSky>, opts?: {
    sunDir?: number[];
}): {
    dome: {
        positions: number[];
        colors: number[];
    };
    clouds: {
        positions: number[];
        colors: number[];
    };
    glow: {
        positions: number[];
        colors: number[];
    };
    stars: {
        positions: number[];
    };
    sunDir: number[];
};
/**
 * The post options with every field, checked (errors say the fix). Everything is off unless asked:
 * {grade?: name | {preset?, lift?, gamma?, gain?, saturation?, contrast?, temperature?}, vignette?: 0..1,
 * dof?: {focus (m), aperture?: blur per m out of focus, max_blur?}, shafts?: 0..2, streaks?: 0..1}.
 * @param {Record<string, any> | string | null | undefined | false} post
 */
export function resolvePost(post: Record<string, any> | string | null | undefined | false): {
    grade: any;
    dof: {
        focus: any;
        aperture: number;
        max_blur: number;
    } | null;
    shafts: number;
    streaks: number;
} | null;
/** Floats per instance in fxInstances' output: position 3, scale 3, quaternion 4, colour rgb 3, alpha 1. */
export const FX_STRIDE: 14;
export namespace FX_KINDS {
    namespace smoke {
        export let count: number;
        export let life: number;
        export let loop: boolean;
        export let speed: number;
        export let dir: number[];
        export let spread: number;
        export let gravity: number;
        export let drag: number;
        export let size: number[];
        export let spin: number;
        export let hot: number;
        export { PUFF_RAMP as ramp };
        export let blend: string;
        export let shape: string;
    }
    namespace dust {
        let count_1: number;
        export { count_1 as count };
        let life_1: number;
        export { life_1 as life };
        let loop_1: boolean;
        export { loop_1 as loop };
        let speed_1: number;
        export { speed_1 as speed };
        let dir_1: number[];
        export { dir_1 as dir };
        let spread_1: number;
        export { spread_1 as spread };
        let gravity_1: number;
        export { gravity_1 as gravity };
        let drag_1: number;
        export { drag_1 as drag };
        let size_1: number[];
        export { size_1 as size };
        let spin_1: number;
        export { spin_1 as spin };
        let hot_1: number;
        export { hot_1 as hot };
        export let ramp: string[];
        let blend_1: string;
        export { blend_1 as blend };
        let shape_1: string;
        export { shape_1 as shape };
    }
    namespace explosion {
        let count_2: number;
        export { count_2 as count };
        let life_2: number;
        export { life_2 as life };
        let loop_2: boolean;
        export { loop_2 as loop };
        let speed_2: number;
        export { speed_2 as speed };
        let dir_2: number[];
        export { dir_2 as dir };
        let spread_2: number;
        export { spread_2 as spread };
        let gravity_2: number;
        export { gravity_2 as gravity };
        let drag_2: number;
        export { drag_2 as drag };
        let size_2: number[];
        export { size_2 as size };
        let spin_2: number;
        export { spin_2 as spin };
        let hot_2: number;
        export { hot_2 as hot };
        export let radius: number;
        let ramp_1: string[];
        export { ramp_1 as ramp };
        let blend_2: string;
        export { blend_2 as blend };
        let shape_2: string;
        export { shape_2 as shape };
    }
    namespace exhaust {
        let count_3: number;
        export { count_3 as count };
        let life_3: number;
        export { life_3 as life };
        let loop_3: boolean;
        export { loop_3 as loop };
        let dir_3: number[];
        export { dir_3 as dir };
        export let length: number;
        let radius_1: number;
        export { radius_1 as radius };
        let ramp_2: string[];
        export { ramp_2 as ramp };
        let blend_3: string;
        export { blend_3 as blend };
        let shape_3: string;
        export { shape_3 as shape };
    }
    namespace trail {
        let count_4: number;
        export { count_4 as count };
        let life_4: number;
        export { life_4 as life };
        let loop_4: boolean;
        export { loop_4 as loop };
        let dir_4: number[];
        export { dir_4 as dir };
        let spread_3: number;
        export { spread_3 as spread };
        let length_1: number;
        export { length_1 as length };
        let radius_2: number;
        export { radius_2 as radius };
        let speed_3: number;
        export { speed_3 as speed };
        let ramp_3: string[];
        export { ramp_3 as ramp };
        let blend_4: string;
        export { blend_4 as blend };
        let shape_4: string;
        export { shape_4 as shape };
    }
    namespace flash {
        let count_5: number;
        export { count_5 as count };
        let life_5: number;
        export { life_5 as life };
        let loop_5: boolean;
        export { loop_5 as loop };
        let dir_5: number[];
        export { dir_5 as dir };
        let spread_4: number;
        export { spread_4 as spread };
        let length_2: number;
        export { length_2 as length };
        let radius_3: number;
        export { radius_3 as radius };
        let size_3: number;
        export { size_3 as size };
        let ramp_4: string[];
        export { ramp_4 as ramp };
        let blend_5: string;
        export { blend_5 as blend };
        let shape_5: string;
        export { shape_5 as shape };
    }
    namespace sparks {
        let count_6: number;
        export { count_6 as count };
        let life_6: number;
        export { life_6 as life };
        let loop_6: boolean;
        export { loop_6 as loop };
        let speed_4: number;
        export { speed_4 as speed };
        let dir_6: number[];
        export { dir_6 as dir };
        let spread_5: number;
        export { spread_5 as spread };
        let gravity_3: number;
        export { gravity_3 as gravity };
        let drag_3: number;
        export { drag_3 as drag };
        let length_3: number;
        export { length_3 as length };
        let radius_4: number;
        export { radius_4 as radius };
        let ramp_5: string[];
        export { ramp_5 as ramp };
        let blend_6: string;
        export { blend_6 as blend };
        let shape_6: string;
        export { shape_6 as shape };
    }
    namespace tracer {
        let count_7: number;
        export { count_7 as count };
        let life_7: number;
        export { life_7 as life };
        let loop_7: boolean;
        export { loop_7 as loop };
        let dir_7: number[];
        export { dir_7 as dir };
        let speed_5: number;
        export { speed_5 as speed };
        let length_4: number;
        export { length_4 as length };
        let radius_5: number;
        export { radius_5 as radius };
        export let range: number;
        let ramp_6: string[];
        export { ramp_6 as ramp };
        let blend_7: string;
        export { blend_7 as blend };
        let shape_7: string;
        export { shape_7 as shape };
    }
    namespace ripple {
        let count_8: number;
        export { count_8 as count };
        let life_8: number;
        export { life_8 as life };
        let loop_8: boolean;
        export { loop_8 as loop };
        let dir_8: number[];
        export { dir_8 as dir };
        let radius_6: number;
        export { radius_6 as radius };
        let size_4: number;
        export { size_4 as size };
        let ramp_7: string[];
        export { ramp_7 as ramp };
        let blend_8: string;
        export { blend_8 as blend };
        let shape_8: string;
        export { shape_8 as shape };
    }
    namespace debris {
        let count_9: number;
        export { count_9 as count };
        let life_9: number;
        export { life_9 as life };
        let loop_9: boolean;
        export { loop_9 as loop };
        let speed_6: number;
        export { speed_6 as speed };
        let dir_9: number[];
        export { dir_9 as dir };
        let spread_6: number;
        export { spread_6 as spread };
        let gravity_4: number;
        export { gravity_4 as gravity };
        let drag_4: number;
        export { drag_4 as drag };
        let size_5: number[];
        export { size_5 as size };
        let spin_3: number;
        export { spin_3 as spin };
        let hot_3: number;
        export { hot_3 as hot };
        let radius_7: number;
        export { radius_7 as radius };
        let ramp_8: string[];
        export { ramp_8 as ramp };
        let blend_9: string;
        export { blend_9 as blend };
        let shape_9: string;
        export { shape_9 as shape };
    }
    namespace embers {
        let count_10: number;
        export { count_10 as count };
        let life_10: number;
        export { life_10 as life };
        let loop_10: boolean;
        export { loop_10 as loop };
        let speed_7: number;
        export { speed_7 as speed };
        let dir_10: number[];
        export { dir_10 as dir };
        let spread_7: number;
        export { spread_7 as spread };
        let gravity_5: number;
        export { gravity_5 as gravity };
        let drag_5: number;
        export { drag_5 as drag };
        let length_5: number;
        export { length_5 as length };
        let radius_8: number;
        export { radius_8 as radius };
        export let radius_spawn: number;
        let ramp_9: string[];
        export { ramp_9 as ramp };
        let blend_10: string;
        export { blend_10 as blend };
        let shape_10: string;
        export { shape_10 as shape };
    }
}
export const FX_KIND_NAMES: string[];
export namespace FACET_SKIES {
    namespace dusk {
        let env: string;
        let zenith: string;
        let horizon: string;
        let ground: string;
        namespace sun {
            export let azimuth: number;
            export let elevation: number;
            export let color: string;
            let size_6: number;
            export { size_6 as size };
            export let glow: number;
        }
        namespace clouds {
            export let layers: number;
            let count_11: number;
            export { count_11 as count };
            let color_1: string;
            export { color_1 as color };
            export let shade: string;
            export let lit: number;
            export let band: number[];
            let size_7: number;
            export { size_7 as size };
            export let seed: number;
        }
        namespace haze {
            export let bands: number;
            let color_2: string;
            export { color_2 as color };
            export let height: number;
        }
        let stars: number;
    }
    namespace golden {
        let env_1: string;
        export { env_1 as env };
        let zenith_1: string;
        export { zenith_1 as zenith };
        let horizon_1: string;
        export { horizon_1 as horizon };
        let ground_1: string;
        export { ground_1 as ground };
        export namespace sun_1 {
            let azimuth_1: number;
            export { azimuth_1 as azimuth };
            let elevation_1: number;
            export { elevation_1 as elevation };
            let color_3: string;
            export { color_3 as color };
            let size_8: number;
            export { size_8 as size };
            let glow_1: number;
            export { glow_1 as glow };
        }
        export { sun_1 as sun };
        export namespace clouds_1 {
            let layers_1: number;
            export { layers_1 as layers };
            let count_12: number;
            export { count_12 as count };
            let color_4: string;
            export { color_4 as color };
            let shade_1: string;
            export { shade_1 as shade };
            let lit_1: number;
            export { lit_1 as lit };
            let band_1: number[];
            export { band_1 as band };
            let size_9: number;
            export { size_9 as size };
            let seed_1: number;
            export { seed_1 as seed };
        }
        export { clouds_1 as clouds };
        export namespace haze_1 {
            let bands_1: number;
            export { bands_1 as bands };
            let color_5: string;
            export { color_5 as color };
            let height_1: number;
            export { height_1 as height };
        }
        export { haze_1 as haze };
        let stars_1: number;
        export { stars_1 as stars };
    }
    namespace day {
        let env_2: string;
        export { env_2 as env };
        let zenith_2: string;
        export { zenith_2 as zenith };
        let horizon_2: string;
        export { horizon_2 as horizon };
        let ground_2: string;
        export { ground_2 as ground };
        export namespace sun_2 {
            let azimuth_2: number;
            export { azimuth_2 as azimuth };
            let elevation_2: number;
            export { elevation_2 as elevation };
            let color_6: string;
            export { color_6 as color };
            let size_10: number;
            export { size_10 as size };
            let glow_2: number;
            export { glow_2 as glow };
        }
        export { sun_2 as sun };
        export namespace clouds_2 {
            let layers_2: number;
            export { layers_2 as layers };
            let count_13: number;
            export { count_13 as count };
            let color_7: string;
            export { color_7 as color };
            let shade_2: string;
            export { shade_2 as shade };
            let lit_2: number;
            export { lit_2 as lit };
            let band_2: number[];
            export { band_2 as band };
            let size_11: number;
            export { size_11 as size };
            let seed_2: number;
            export { seed_2 as seed };
        }
        export { clouds_2 as clouds };
        export namespace haze_2 {
            let bands_2: number;
            export { bands_2 as bands };
            let color_8: string;
            export { color_8 as color };
            let height_2: number;
            export { height_2 as height };
        }
        export { haze_2 as haze };
        let stars_2: number;
        export { stars_2 as stars };
    }
    namespace night {
        let env_3: string;
        export { env_3 as env };
        let zenith_3: string;
        export { zenith_3 as zenith };
        let horizon_3: string;
        export { horizon_3 as horizon };
        let ground_3: string;
        export { ground_3 as ground };
        export namespace sun_3 {
            let azimuth_3: number;
            export { azimuth_3 as azimuth };
            let elevation_3: number;
            export { elevation_3 as elevation };
            let color_9: string;
            export { color_9 as color };
            let size_12: number;
            export { size_12 as size };
            let glow_3: number;
            export { glow_3 as glow };
        }
        export { sun_3 as sun };
        export namespace clouds_3 {
            let layers_3: number;
            export { layers_3 as layers };
            let count_14: number;
            export { count_14 as count };
            let color_10: string;
            export { color_10 as color };
            let shade_3: string;
            export { shade_3 as shade };
            let lit_3: number;
            export { lit_3 as lit };
            let band_3: number[];
            export { band_3 as band };
            let size_13: number;
            export { size_13 as size };
            let seed_3: number;
            export { seed_3 as seed };
        }
        export { clouds_3 as clouds };
        export namespace haze_3 {
            let bands_3: number;
            export { bands_3 as bands };
            let color_11: string;
            export { color_11 as color };
            let height_3: number;
            export { height_3 as height };
        }
        export { haze_3 as haze };
        let stars_3: number;
        export { stars_3 as stars };
    }
    namespace storm {
        let env_4: string;
        export { env_4 as env };
        let zenith_4: string;
        export { zenith_4 as zenith };
        let horizon_4: string;
        export { horizon_4 as horizon };
        let ground_4: string;
        export { ground_4 as ground };
        export namespace sun_4 {
            let azimuth_4: number;
            export { azimuth_4 as azimuth };
            let elevation_4: number;
            export { elevation_4 as elevation };
            let color_12: string;
            export { color_12 as color };
            let size_14: number;
            export { size_14 as size };
            let glow_4: number;
            export { glow_4 as glow };
        }
        export { sun_4 as sun };
        export namespace clouds_4 {
            let layers_4: number;
            export { layers_4 as layers };
            let count_15: number;
            export { count_15 as count };
            let color_13: string;
            export { color_13 as color };
            let shade_4: string;
            export { shade_4 as shade };
            let lit_4: number;
            export { lit_4 as lit };
            let band_4: number[];
            export { band_4 as band };
            let size_15: number;
            export { size_15 as size };
            let seed_4: number;
            export { seed_4 as seed };
        }
        export { clouds_4 as clouds };
        export namespace haze_4 {
            let bands_4: number;
            export { bands_4 as bands };
            let color_14: string;
            export { color_14 as color };
            let height_4: number;
            export { height_4 as height };
        }
        export { haze_4 as haze };
        let stars_4: number;
        export { stars_4 as stars };
    }
}
export const FACET_SKY_NAMES: string[];
export namespace GRADE_PRESETS {
    export namespace none {
        let lift: number[];
        let gamma: number[];
        let gain: number[];
        let saturation: number;
        let contrast: number;
        let temperature: number;
        let vignette: number;
        let vignette_color: string;
    }
    export namespace warm {
        let lift_1: number[];
        export { lift_1 as lift };
        let gamma_1: number[];
        export { gamma_1 as gamma };
        let gain_1: number[];
        export { gain_1 as gain };
        let saturation_1: number;
        export { saturation_1 as saturation };
        let contrast_1: number;
        export { contrast_1 as contrast };
        let temperature_1: number;
        export { temperature_1 as temperature };
        let vignette_1: number;
        export { vignette_1 as vignette };
        let vignette_color_1: string;
        export { vignette_color_1 as vignette_color };
    }
    export namespace dusk_1 {
        let lift_2: number[];
        export { lift_2 as lift };
        let gamma_2: number[];
        export { gamma_2 as gamma };
        let gain_2: number[];
        export { gain_2 as gain };
        let saturation_2: number;
        export { saturation_2 as saturation };
        let contrast_2: number;
        export { contrast_2 as contrast };
        let temperature_2: number;
        export { temperature_2 as temperature };
        let vignette_2: number;
        export { vignette_2 as vignette };
        let vignette_color_2: string;
        export { vignette_color_2 as vignette_color };
    }
    export { dusk_1 as dusk };
    export namespace cool {
        let lift_3: number[];
        export { lift_3 as lift };
        let gamma_3: number[];
        export { gamma_3 as gamma };
        let gain_3: number[];
        export { gain_3 as gain };
        let saturation_3: number;
        export { saturation_3 as saturation };
        let contrast_3: number;
        export { contrast_3 as contrast };
        let temperature_3: number;
        export { temperature_3 as temperature };
        let vignette_3: number;
        export { vignette_3 as vignette };
        let vignette_color_3: string;
        export { vignette_color_3 as vignette_color };
    }
    export namespace teal_orange {
        let lift_4: number[];
        export { lift_4 as lift };
        let gamma_4: number[];
        export { gamma_4 as gamma };
        let gain_4: number[];
        export { gain_4 as gain };
        let saturation_4: number;
        export { saturation_4 as saturation };
        let contrast_4: number;
        export { contrast_4 as contrast };
        let temperature_4: number;
        export { temperature_4 as temperature };
        let vignette_4: number;
        export { vignette_4 as vignette };
        let vignette_color_4: string;
        export { vignette_color_4 as vignette_color };
    }
    export namespace night_1 {
        let lift_5: number[];
        export { lift_5 as lift };
        let gamma_5: number[];
        export { gamma_5 as gamma };
        let gain_5: number[];
        export { gain_5 as gain };
        let saturation_5: number;
        export { saturation_5 as saturation };
        let contrast_5: number;
        export { contrast_5 as contrast };
        let temperature_5: number;
        export { temperature_5 as temperature };
        let vignette_5: number;
        export { vignette_5 as vignette };
        let vignette_color_5: string;
        export { vignette_color_5 as vignette_color };
    }
    export { night_1 as night };
    export namespace bleach {
        let lift_6: number[];
        export { lift_6 as lift };
        let gamma_6: number[];
        export { gamma_6 as gamma };
        let gain_6: number[];
        export { gain_6 as gain };
        let saturation_6: number;
        export { saturation_6 as saturation };
        let contrast_6: number;
        export { contrast_6 as contrast };
        let temperature_6: number;
        export { temperature_6 as temperature };
        let vignette_6: number;
        export { vignette_6 as vignette };
        let vignette_color_6: string;
        export { vignette_color_6 as vignette_color };
    }
}
export const GRADE_NAMES: string[];
export type FxShape = "puff" | "rock" | "cone" | "spike" | "shard" | "streak" | "tile";
export type FxSpec = {
    /**
     * smoke | dust | explosion | exhaust | trail | flash | sparks | tracer | ripple | debris | embers
     */
    kind: string;
    /**
     * Instances (pieces).
     */
    count?: number | undefined;
    /**
     * Seconds one piece lives.
     */
    life?: number | undefined;
    /**
     * Keep emitting (true) or one burst at t = 0 (false).
     */
    loop?: boolean | undefined;
    /**
     * The time of a still frame (the model part; the runtime passes t to update()).
     */
    t?: number | undefined;
    /**
     * Emitter position.
     */
    at?: number[] | undefined;
    /**
     * Direction: up for smoke, the plume for exhaust and trails, forward for flash and tracers, the surface normal for ripple.
     */
    dir?: number[] | undefined;
    /**
     * Spawn along this polyline (a smoke trail left behind: oldest at the first point).
     */
    path?: number[][] | undefined;
    /**
     * 0..1 cone around dir (1 = every direction); for trails the radius of the line bundle.
     */
    spread?: number | undefined;
    /**
     * Start speed, units per second.
     */
    speed?: number | undefined;
    /**
     * Units per second squared, down (-y). Negative = buoyant.
     */
    gravity?: number | undefined;
    /**
     * Speed decay per second.
     */
    drag?: number | undefined;
    /**
     * Piece size, or [at birth, at death] (it grows).
     */
    size?: number | number[] | undefined;
    /**
     * Exhaust cone, flash spike, streak and tracer length.
     */
    length?: number | undefined;
    /**
     * Exhaust cone / streak thickness; the shield radius for ripple; the spawn radius of a burst.
     */
    radius?: number | undefined;
    /**
     * Tracer travel before it starts again.
     */
    range?: number | undefined;
    /**
     * Radians per second a piece tumbles.
     */
    spin?: number | undefined;
    /**
     * 0..1 of the life the hot colours (the first half of the ramp) last.
     */
    hot?: number | undefined;
    /**
     * Colours over life, hot core first ('#rrggbb').
     */
    ramp?: string[] | undefined;
    /**
     * Solid = lit chunky pieces (smoke, debris); additive = glowing (flash, exhaust).
     */
    blend?: "solid" | "additive" | undefined;
    shape?: FxShape | undefined;
    seed?: number | undefined;
};
export type FxResolved = ReturnType<typeof resolveFX>;
/**
 * @typedef {'puff' | 'rock' | 'cone' | 'spike' | 'shard' | 'streak' | 'tile'} FxShape
 * @typedef {object} FxSpec
 * @property {string} kind smoke | dust | explosion | exhaust | trail | flash | sparks | tracer | ripple | debris | embers
 * @property {number} [count] Instances (pieces).
 * @property {number} [life] Seconds one piece lives.
 * @property {boolean} [loop] Keep emitting (true) or one burst at t = 0 (false).
 * @property {number} [t] The time of a still frame (the model part; the runtime passes t to update()).
 * @property {number[]} [at] Emitter position.
 * @property {number[]} [dir] Direction: up for smoke, the plume for exhaust and trails, forward for flash and tracers, the surface normal for ripple.
 * @property {number[][]} [path] Spawn along this polyline (a smoke trail left behind: oldest at the first point).
 * @property {number} [spread] 0..1 cone around dir (1 = every direction); for trails the radius of the line bundle.
 * @property {number} [speed] Start speed, units per second.
 * @property {number} [gravity] Units per second squared, down (-y). Negative = buoyant.
 * @property {number} [drag] Speed decay per second.
 * @property {number | number[]} [size] Piece size, or [at birth, at death] (it grows).
 * @property {number} [length] Exhaust cone, flash spike, streak and tracer length.
 * @property {number} [radius] Exhaust cone / streak thickness; the shield radius for ripple; the spawn radius of a burst.
 * @property {number} [range] Tracer travel before it starts again.
 * @property {number} [spin] Radians per second a piece tumbles.
 * @property {number} [hot] 0..1 of the life the hot colours (the first half of the ramp) last.
 * @property {string[]} [ramp] Colours over life, hot core first ('#rrggbb').
 * @property {'solid' | 'additive'} [blend] Solid = lit chunky pieces (smoke, debris); additive = glowing (flash, exhaust).
 * @property {FxShape} [shape]
 * @property {number} [seed]
 */
declare const PUFF_RAMP: string[];
export {};
