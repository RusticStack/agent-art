/** The two chunks, edited once. `soft` / `tinted` tell whether three's source still had the text the edit replaces. */
export function shadowChunks(): {
    pars: string;
    begin: string;
    soft: boolean;
    tinted: number;
};
/**
 * The uniforms the patched shaders read: uAaShadowTint (black = no tint) and uAaIblDiffuse (1 = three's own: how much
 * of the image-based light reaches matt surfaces; reflections are not touched).
 */
export function shadowUniforms(): {
    uAaShadowTint: {
        value: Color;
    };
    uAaIblDiffuse: {
        value: number;
    };
};
/**
 * Edit a material's shader (inside onBeforeCompile): the soft filter and the shadow tint.
 * @param {{ fragmentShader: string, uniforms: Record<string, any> }} shader
 * @param {{ uAaShadowTint: { value: Color }, uAaIblDiffuse: { value: number } }} uniforms From shadowUniforms(); shared by every material of one environment.
 */
export function patchShadow(shader: {
    fragmentShader: string;
    uniforms: Record<string, any>;
}, uniforms: {
    uAaShadowTint: {
        value: Color;
    };
    uAaIblDiffuse: {
        value: number;
    };
}): void;
/** Taps of the 2D shadow filter (three's own: 5). */
export const SHADOW_TAPS: 16;
import { Color } from 'three';
