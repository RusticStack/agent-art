// @ts-check
// X13: a broad softbox for chamfers on dark parts. One large soft area light above and behind the camera, leaning to
// the key's side, seen ONLY in specular reflection: a bevel or chamfer that turns up toward the camera mirrors it and
// reads as a broad lit plane, while flat faces (their mirror direction points at the camera, the floor or the far sky)
// stay dark. It is added to the image-based specular radiance of MeshStandard / MeshPhysical materials, so Fresnel and
// roughness shape it like any reflection; diffuse light is untouched, and pale base colours (white paint) get none of
// it, so a white model looks the same.
//   const box = applyBroadSoftbox(model, { strength: 8 });
//   per camera: box.update(camera, keyDir);   // keyDir = toward the key light (world)
//   box.dispose();
// The preview applies it with the look's softbox.broad (0 = off).
// Y7: what the box adds is capped in output terms (linear, before exposure and tone mapping), so a plain dark chamfer
// sits a little above a mid-grey card in every look and at every view angle (the cap used to be on the radiance, so
// Fresnel took a grazing chamfer to near white). A material flagged as an edge highlight (glTF material extras
// edge_highlight {amount}, written by the model builder for edge_highlight bevels) gets a higher cap: its bevel reads
// as a bright rim, about 1.5 x a plain chamfer at amount 0.4, still under the bloom threshold. opts.ceiling and
// opts.highlight set the two caps; ceiling: Infinity = the box as it was.
import { Vector2, Vector3 } from 'three';

const CHUNK = /* glsl */ `#include <lights_fragment_maps>
	float aaEnvRatio = 1.0;
	float aaSeen = 0.0;
	#if defined( RE_IndirectSpecular )
	{
		vec3 aaR = reflect( - geometryViewDir, geometryNormal );
		// a wide, short box: wide across the frame (a whole bevel along a part catches it), short in elevation, never behind
		float aaH = mix( 0.12, 0.2, material.roughness );
		float aaK = ( 1.0 - smoothstep( aaH, aaH + 0.08, abs( aaR.y - uAaBoxDir.y ) ) ) * ( 1.0 - smoothstep( 0.8, 1.1, abs( aaR.x - uAaBoxDir.x ) ) ) * smoothstep( 0.25, 0.5, aaR.z );
		vec3 aaL = vec3( 0.2126, 0.7152, 0.0722 );
		float aaDark = 1.0 - smoothstep( 0.1, 0.35, dot( diffuseColor.rgb, aaL ) );
		// every dark part reflects the box about as a 0.1 reflectance would (a dark metal's colour is its reflectance, a
		// polymer's 0.04): up to 6 x, so its chamfers read; the same level keeps them under the bloom threshold
		float aaS = max( dot( material.specularColor, aaL ), 0.005 );
		float aaBoost = clamp( 0.1 / aaS, 1.0, 6.0 );
		// up to the box's level, not on top of a softbox the environment already shows there (no bloom blob)
		// Y4: specular only in effect: a rough surface (cloth, a matt ground, rubber) scatters the box into an even
		// white haze over the whole face, so it fades out from roughness 0.55 and is gone at 0.75
		float aaGloss = 1.0 - smoothstep( 0.55, 0.75, material.roughness );
		float aaEnv = max( dot( radiance, aaL ), 1e-5 );
		aaSeen = aaK * aaDark * aaGloss;
		radiance = max( radiance, vec3( min( uAaBox * aaBoost * ( 1.0 + 3.0 * uAaHl ), ( 0.9 + 6.0 * uAaHl ) / aaS ) * aaSeen ) );
		aaEnvRatio = aaEnv / max( dot( radiance, aaL ), 1e-5 );
	}
	#endif`;
const CHUNK_END = /* glsl */ `#include <lights_fragment_end>
	if ( aaSeen > 0.0 ) {
		// with the box the surface leaves at most the cap (all its light together), or what it gave without the box when
		// that was more; the cap fades in over the box's soft edge
		vec3 aaL2 = vec3( 0.2126, 0.7152, 0.0722 );
		float aaSpec = dot( reflectedLight.indirectSpecular, aaL2 );
		float aaRest = dot( reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular, aaL2 );
		float aaCap = mix( uAaCap.x, uAaCap.y, uAaHl ) * smoothstep( 0.0, 0.3, aaSeen );
		float aaMax = max( aaSpec * aaEnvRatio, aaCap - aaRest );
		if ( aaSpec > aaMax ) reflectedLight.indirectSpecular *= aaMax / aaSpec;
	}`;

/**
 * The two caps for a tone mapping curve, so a plain dark chamfer lands a little above a mid-grey card and an edge
 * highlight about 1.45 x that in the picture: pass the result on to applyBroadSoftbox.
 * @param {string} [tone] "aces" | "neutral" | any other name (read as neutral)
 * @returns {{ ceiling: number, highlight: number }}
 */
export function broadCaps(tone) {
  return tone === 'aces' ? { ceiling: 0.33, highlight: 2.3 } : { ceiling: 0.41, highlight: 0.95 };
}

/**
 * @param {import('three').Object3D | import('three').Object3D[]} roots
 * @param {{ strength?: number, ceiling?: number, highlight?: number, exposure?: number }} [opts] strength = the box's radiance (linear; 0 = off). Default 8.
 *   ceiling = the most the box adds on a plain chamfer and highlight = on an edge-highlight bevel of amount 0.4 or more
 *   (the surface's whole output luminance, linear, at exposure 1; defaults 0.41 and 0.95, see broadCaps); exposure = the renderer's tone mapping exposure
 *   (default 1), so the caps hold the same picture level in every look.
 * @returns {{ materials: number, update: (camera: import('three').Camera, keyDir?: number[] | null) => void, dispose: () => void }}
 */
export function applyBroadSoftbox(roots, opts = {}) {
  const strength = Math.max(0, Number(opts.strength ?? 8) || 0);
  const box = { value: strength }, dir = { value: new Vector3(0, 0.6, 0.8).normalize() };
  const ex = Math.max(0.05, Number(opts.exposure ?? 1) || 1), fin = (/** @type {unknown} */ v, /** @type {number} */ d) => (v === Infinity ? 1e6 : Math.max(0, Number(v ?? d) || 0) / ex);
  const cap = { value: new Vector2(fin(opts.ceiling, 0.41), fin(opts.highlight, 0.95)) };
  /** @type {Map<any, { before: any, key: any }>} */
  const done = new Map();
  if (strength > 0) for (const root of /** @type {import('three').Object3D[]} */ ([]).concat(roots)) root.traverse((o) => {
    const mesh = /** @type {any} */ (o);
    if (!mesh.isMesh || mesh.userData.helper) return;
    for (const m of /** @type {any[]} */ ([]).concat(mesh.material ?? [])) {
      if (done.has(m) || !m.isMeshStandardMaterial || m.isNodeMaterial || m.transparent) continue;
      done.set(m, { before: m.onBeforeCompile, key: m.customProgramCacheKey });
      const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
      m.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ r) => {
        prev?.call(m, shader, r);
        shader.uniforms.uAaBox = box; shader.uniforms.uAaBoxDir = dir; shader.uniforms.uAaCap = cap;
        // an edge-highlight bevel (the builder's material flag): 0..1 of the way from the plain cap to the highlight cap
        const hl = Math.min(1, Math.max(0, Number(m.userData?.edge_highlight?.amount ?? 0) || 0) / 0.4);
        shader.uniforms.uAaHl = { value: hl * hl };   // squared: even steps in the picture after tone mapping
        shader.fragmentShader = `uniform float uAaBox;\nuniform vec3 uAaBoxDir;\nuniform vec2 uAaCap;\nuniform float uAaHl;\n${shader.fragmentShader.replace('#include <lights_fragment_maps>', CHUNK).replace('#include <lights_fragment_end>', CHUNK_END)}`;
      };
      m.customProgramCacheKey = () => `${prevKey ? prevKey.call(m) : ''}|agent-art-broadbox`;
      m.needsUpdate = true;
    }
  });
  const side = new Vector3(), k = new Vector3();
  return {
    materials: done.size,
    update(camera, keyDir) {
      // view space: up and back toward the camera, leaning a third toward the key's side of the frame
      let s = 0.1;
      if (keyDir && camera) { camera.updateMatrixWorld(); k.set(keyDir[0], keyDir[1], keyDir[2]).transformDirection(camera.matrixWorldInverse); s = k.x >= 0 ? 0.1 : -0.1; }
      dir.value.copy(side.set(s, 0.55, 0.8)).normalize();
    },
    dispose() {
      for (const [m, b] of done) { m.onBeforeCompile = b.before; m.customProgramCacheKey = b.key; m.needsUpdate = true; }
      done.clear();
    },
  };
}
