/**
 * X9: the light balance of `contrast` (key : fill). contrast 1 (or none) = every intensity as authored. Above 1 the fill
 * (hemisphere ambient, the IBL, the rim) drops and the sun rises so a lit ground keeps about its brightness: lit faces
 * stay lit, faces turned away and shadows go darker. The softboxes rise as the IBL drops, so glossy bevels keep their
 * bright reflections. Below 1 the light flattens. -> multipliers {sun, ambient, ibl, rim, softbox} and the estimated
 * key : fill ratio on a flat lit ground before and after.
 * @param {Pick<EnvParams, 'sun' | 'ambient' | 'ibl' | 'rim'> & { contrast?: number }} p
 */
export function lightBalance(p: Pick<EnvParams, "sun" | "ambient" | "ibl" | "rim"> & {
    contrast?: number;
}): {
    sun: number;
    ambient: number;
    ibl: number;
    rim: number;
    softbox: number;
    ratio: number;
    ratio_before: number;
};
/**
 * The environment of an hour of the day (0-24, wraps): the two neighbouring keyframe presets blended, the sun placed by the hour.
 * @param {number} hour
 * @returns {EnvParams}
 */
export function timeOfDay(hour: number): EnvParams;
/**
 * The full parameters of an environment: a preset name, or { preset?, time?, ...overrides }. `time` (0-24 h) blends
 * the presets by the hour instead of naming one. Overrides replace single fields ({ sun: { elevation: 6 } } keeps the
 * rest of the sun). Unknown names and fields throw, naming the valid ones.
 * @param {EnvName | string | ({ preset?: EnvName | string, time?: number } & Record<string, any>)} [input] Default 'noon'.
 * @returns {EnvParams}
 */
export function resolveEnvironment(input?: EnvName | string | ({
    preset?: EnvName | string;
    time?: number;
} & Record<string, any>)): EnvParams;
/**
 * Resolved parameters with more fields replaced (checked like resolveEnvironment's overrides).
 * @param {EnvParams} params @param {Record<string, any>} overrides @returns {EnvParams}
 */
export function applyOverrides(params: EnvParams, overrides: Record<string, any>): EnvParams;
/**
 * The tier settings, validated. @param {EnvTier | string} [tier] Default 'medium'.
 */
export function envTier(tier?: EnvTier | string): {
    shadowMapSize: number;
    bloom: boolean;
    cloudLayers: number;
    octaves: number;
};
/** @typedef {'noon' | 'golden_hour' | 'pink_dusk' | 'night' | 'overcast'} EnvName */
/** @typedef {'low' | 'medium' | 'high'} EnvTier */
/**
 * One environment, every field present after resolveEnvironment().
 * @typedef {object} EnvParams
 * @property {string} name The preset it started from ('custom' for a time-of-day blend: 'time 18.5').
 * @property {{ zenith: string, horizon: string, ground: string }} sky Gradient: straight up, at the horizon, below it.
 * @property {{ azimuth: number, elevation: number, color: string, intensity: number, size: number, glow: number }} sun
 *   Direction (degrees), colour, light intensity, disc size (degrees across; 0 = no disc) and glow strength around it. At night this is the moon.
 * @property {{ sky: string, ground: string, intensity: number }} ambient Hemisphere fill.
 * @property {number} ibl Image-based light from the sky (scene.environmentIntensity).
 * @property {{ color: string, density: number, start: number, height: number, falloff: number, scatter: number }} haze
 *   Distance haze toward `color` (default the horizon): density per metre, no haze nearer than `start` m, thinning
 *   above `height` m by `falloff` per metre (0 = the same at every height), `scatter` = how much it glows toward the sun.
 * @property {{ coverage: number, color: string, shade: string, opacity: number, speed: number, scale: number, layers: number }} clouds
 *   Sky clouds: coverage 0..1, lit and shaded colour, opacity, drift in m/s, size scale, layers (capped by the tier).
 * @property {{ on: boolean, height: number, color: string, shade: string, coverage: number, scale: number, speed: number, radius: number }} cloud_sea
 *   A cloud plane below the place: height in m (world y), lit / shaded colour, coverage, billow scale, drift m/s, radius m.
 * @property {number} stars Star field strength 0..1 (night).
 * @property {number} exposure Tone-mapping exposure.
 * @property {'neutral' | 'aces' | 'agx' | 'none'} tone Tone mapping.
 * @property {{ strength: number, radius: number, threshold: number }} bloom Glow around bright pixels (needs a PostFX; strength 0 = off).
 * @property {number} emissive Multiplier on every emissive material while the environment is applied (night: signs carry the scene).
 * @property {{ on: boolean, distance: number, softness: number, strength?: number }} shadow The sun's shadow: on, the reach in m around the
 *   camera (or the fitted bounds), PCF softness in texels, strength 0..1 (X9: how much of the sun it blocks; default 1).
 * @property {number} [ibl_diffuse] Y4: how much of the image-based light reaches matt surfaces (1 or none = all of it;
 *   reflections keep all of it at any value).
 * @property {number} [near_cap] Z3: an emissive surface nearer than 2.5 m is held at this many bloom thresholds, easing to its
 *   full value at 12 m, so a lamp at the camera does not bloom over the frame (default 1.15; 0 = off).
 * @property {number} [contrast] X9: key : fill balance (lightBalance); 1 or none = as authored, 2 = fill halved and the
 *   key raised, 0.5 = flatter.
 * @property {{ color: string, intensity: number, azimuth: number, elevation: number }} rim A light from behind that
 *   outlines the form (no shadow). Intensity 0 = off (every time-of-day preset; the looks turn it on).
 * @property {{ color: string, intensity: number, panels?: number, broad?: number }} softbox Studio light panels seen only in reflections (the IBL): a
 *   large one above toward the sun and two side strips. Intensity 0 = off (time-of-day presets). panels (RL1, 0..24,
 *   default 0) adds that many smaller panels around the dome so flat facets facing different ways reflect different values.
 *   strip (X9, optional, linear brightness 0..20) adds long thin bright strips a glossy bevel reflects as a streak.
 *   broad (X13, optional, linear 0..40; the looks set it) = one large soft box above and behind the camera, leaning to the
 *   key, seen only in the specular of dark parts: their up and key-facing chamfers read as broad lit planes (applyBroadSoftbox).
 */
/** @typedef {'studio' | 'hangar' | 'dusk' | 'showroom' | 'bay'} LookName */
/** @type {Record<EnvName, Omit<EnvParams, 'name' | 'rim' | 'softbox'>>} */
export const ENV_PRESETS: Record<EnvName, Omit<EnvParams, "name" | "rim" | "softbox">>;
/** The preset names, for pickers and error messages. */
export const ENV_NAMES: readonly EnvName[];
/**
 * Presentation looks: a model shown the way a beauty shot shows it. A dark neutral backdrop (the sky gradient), a clear
 * key light with soft shadows (the sun, no disc), a fill, a rim light from behind, softbox panels the surfaces reflect,
 * bloom on emissives and a brighter exposure; no haze, clouds or cloud sea. Use one as an environment preset
 * (createEnvironment('hangar'), env:"hangar") or through createStudio() in './studio.js'. Overridable field by field.
 * @type {Record<LookName, Omit<EnvParams, 'name'>>}
 */
export const LOOK_PRESETS: Record<LookName, Omit<EnvParams, "name">>;
/** The look names, for pickers and error messages. */
export const LOOK_NAMES: readonly LookName[];
/**
 * Performance tiers: what each costs is measured in the package README ("Environment"). medium is the default and is
 * safe for WebGL 2 on integrated graphics.
 * @type {Record<EnvTier, { shadowMapSize: number, bloom: boolean, cloudLayers: number, octaves: number }>}
 */
export const ENV_TIERS: Record<EnvTier, {
    shadowMapSize: number;
    bloom: boolean;
    cloudLayers: number;
    octaves: number;
}>;
export type EnvName = "noon" | "golden_hour" | "pink_dusk" | "night" | "overcast";
export type EnvTier = "low" | "medium" | "high";
/**
 * One environment, every field present after resolveEnvironment().
 */
export type EnvParams = {
    /**
     * The preset it started from ('custom' for a time-of-day blend: 'time 18.5').
     */
    name: string;
    /**
     * Gradient: straight up, at the horizon, below it.
     */
    sky: {
        zenith: string;
        horizon: string;
        ground: string;
    };
    /**
     *   Direction (degrees), colour, light intensity, disc size (degrees across; 0 = no disc) and glow strength around it. At night this is the moon.
     */
    sun: {
        azimuth: number;
        elevation: number;
        color: string;
        intensity: number;
        size: number;
        glow: number;
    };
    /**
     * Hemisphere fill.
     */
    ambient: {
        sky: string;
        ground: string;
        intensity: number;
    };
    /**
     * Image-based light from the sky (scene.environmentIntensity).
     */
    ibl: number;
    /**
     *   Distance haze toward `color` (default the horizon): density per metre, no haze nearer than `start` m, thinning
     *   above `height` m by `falloff` per metre (0 = the same at every height), `scatter` = how much it glows toward the sun.
     */
    haze: {
        color: string;
        density: number;
        start: number;
        height: number;
        falloff: number;
        scatter: number;
    };
    /**
     *   Sky clouds: coverage 0..1, lit and shaded colour, opacity, drift in m/s, size scale, layers (capped by the tier).
     */
    clouds: {
        coverage: number;
        color: string;
        shade: string;
        opacity: number;
        speed: number;
        scale: number;
        layers: number;
    };
    /**
     *   A cloud plane below the place: height in m (world y), lit / shaded colour, coverage, billow scale, drift m/s, radius m.
     */
    cloud_sea: {
        on: boolean;
        height: number;
        color: string;
        shade: string;
        coverage: number;
        scale: number;
        speed: number;
        radius: number;
    };
    /**
     * Star field strength 0..1 (night).
     */
    stars: number;
    /**
     * Tone-mapping exposure.
     */
    exposure: number;
    /**
     * Tone mapping.
     */
    tone: "neutral" | "aces" | "agx" | "none";
    /**
     * Glow around bright pixels (needs a PostFX; strength 0 = off).
     */
    bloom: {
        strength: number;
        radius: number;
        threshold: number;
    };
    /**
     * Multiplier on every emissive material while the environment is applied (night: signs carry the scene).
     */
    emissive: number;
    /**
     * The sun's shadow: on, the reach in m around the
     * camera (or the fitted bounds), PCF softness in texels, strength 0..1 (X9: how much of the sun it blocks; default 1).
     */
    shadow: {
        on: boolean;
        distance: number;
        softness: number;
        strength?: number;
    };
    /**
     * Y4: how much of the image-based light reaches matt surfaces (1 or none = all of it;
     * reflections keep all of it at any value).
     */
    ibl_diffuse?: number | undefined;
    /**
     * Z3: an emissive surface nearer than 2.5 m is held at this many bloom thresholds, easing to its
     * full value at 12 m, so a lamp at the camera does not bloom over the frame (default 1.15; 0 = off).
     */
    near_cap?: number | undefined;
    /**
     * X9: key : fill balance (lightBalance); 1 or none = as authored, 2 = fill halved and the
     * key raised, 0.5 = flatter.
     */
    contrast?: number | undefined;
    /**
     * A light from behind that
     * outlines the form (no shadow). Intensity 0 = off (every time-of-day preset; the looks turn it on).
     */
    rim: {
        color: string;
        intensity: number;
        azimuth: number;
        elevation: number;
    };
    /**
     * Studio light panels seen only in reflections (the IBL): a
     * large one above toward the sun and two side strips. Intensity 0 = off (time-of-day presets). panels (RL1, 0..24,
     * default 0) adds that many smaller panels around the dome so flat facets facing different ways reflect different values.
     * strip (X9, optional, linear brightness 0..20) adds long thin bright strips a glossy bevel reflects as a streak.
     * broad (X13, optional, linear 0..40; the looks set it) = one large soft box above and behind the camera, leaning to the
     * key, seen only in the specular of dark parts: their up and key-facing chamfers read as broad lit planes (applyBroadSoftbox).
     */
    softbox: {
        color: string;
        intensity: number;
        panels?: number;
        broad?: number;
    };
};
export type LookName = "studio" | "hangar" | "dusk" | "showroom" | "bay";
