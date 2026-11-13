// @ts-check
// Y4: soft shadows with a colour. Two edits to three's own shader chunks, applied per material by the environment
// (createEnvironment patches every lit material it tracks):
// - the 2D percentage-closer filter takes 16 taps on a rotated disc instead of 5, then an S-curve. A wide `softness`
//   gives a smooth penumbra with no grain and no texel steps at a grazing light, and the core of the shadow stays at
//   full strength (the curve keeps 0, 0.5 and 1 where they were).
// - a shadow lets through `uAaShadowTint` of its own light (linear rgb). Black = three's plain shadow, bit for bit.
//   A warm dark colour ("#3a2418") gives the warm shadow of a low lamp instead of the fill's blue-black.
// One tint per render (a uniform shared by every light's shadow). Point light shadows keep three's cube filter and
// get the tint only.
import { Color, ShaderChunk } from 'three';

/** Taps of the 2D shadow filter (three's own: 5). */
export const SHADOW_TAPS = 16;

/** @type {{ pars: string, begin: string, soft: boolean, tinted: number } | null} */
let made = null;
/** The two chunks, edited once. `soft` / `tinted` tell whether three's source still had the text the edit replaces. */
export function shadowChunks() {
  if (made) return made;
  const taps = /shadow = \(\s*(?:texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( \d, 5, phi \) \* radius, shadowCoord\.z \) \)\s*\+?\s*){5}\) \* 0\.2;/;
  const src = ShaderChunk.shadowmap_pars_fragment;
  const loop = `shadow = 0.0;
				for ( int aaI = 0; aaI < ${SHADOW_TAPS}; aaI ++ ) shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( aaI, ${SHADOW_TAPS}, phi ) * radius, shadowCoord.z ) );
				shadow /= ${SHADOW_TAPS}.0;
				shadow = shadow * shadow * ( 3.0 - 2.0 * shadow );`;
  const soft = taps.test(src);
  let tinted = 0;
  const begin = ShaderChunk.lights_fragment_begin.replace(/directLight\.color \*= \( directLight\.visible && receiveShadow \) \? (get(?:Point)?Shadow\([^;]*?\)) : 1\.0;/g, (_m, call) => { tinted++; return `directLight.color *= ( directLight.visible && receiveShadow ) ? mix( uAaShadowTint, vec3( 1.0 ), ${call} ) : vec3( 1.0 );`; });
  made = { pars: soft ? src.replace(taps, loop) : src, begin, soft, tinted };
  return made;
}

/**
 * The uniforms the patched shaders read: uAaShadowTint (black = no tint) and uAaIblDiffuse (1 = three's own: how much
 * of the image-based light reaches matt surfaces; reflections are not touched).
 */
export function shadowUniforms() { return { uAaShadowTint: { value: new Color(0, 0, 0) }, uAaIblDiffuse: { value: 1 } }; }

/** After three's own chunk: the image-based irradiance scaled (the softboxes live in the IBL to be reflected, not to fill shadows). */
const IBL_DIFFUSE = `#include <lights_fragment_maps>
	#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
		iblIrradiance *= uAaIblDiffuse;
	#endif`;

/**
 * Edit a material's shader (inside onBeforeCompile): the soft filter and the shadow tint.
 * @param {{ fragmentShader: string, uniforms: Record<string, any> }} shader
 * @param {{ uAaShadowTint: { value: Color }, uAaIblDiffuse: { value: number } }} uniforms From shadowUniforms(); shared by every material of one environment.
 */
export function patchShadow(shader, uniforms) {
  const c = shadowChunks(), f = shader.fragmentShader;
  if (!f.includes('#include <shadowmap_pars_fragment>')) return;
  shader.uniforms.uAaShadowTint = uniforms.uAaShadowTint;
  shader.uniforms.uAaIblDiffuse = uniforms.uAaIblDiffuse;
  shader.fragmentShader = `uniform vec3 uAaShadowTint;\nuniform float uAaIblDiffuse;\n${f.replace('#include <shadowmap_pars_fragment>', c.pars).replace('#include <lights_fragment_begin>', c.begin).replace('#include <lights_fragment_maps>', IBL_DIFFUSE)}`;
}
