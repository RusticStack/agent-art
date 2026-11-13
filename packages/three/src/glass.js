// @ts-check
// X13: canopy / window glass from an Agent Art file (material extras.glass = {reflect, streak}). loadAsset applies it;
// a scene built some other way calls applyGlass(root) once after the load.
//   - the set's reflection is lifted (envMapIntensity 1 + 2 reflect) so the softboxes show on the pane;
//   - a strip light's bright streak: two long strip lights behind and above the camera, reflected in the pane (a view
//     space band of the reflected direction, so a flat pane catches it as a line across, at any camera);
//   - no depth write: emissive screens and holograms inside (drawn after the glass) still show through it.
// Only materials that carry extras.glass change; nothing else in the scene is touched.

/** @typedef {{ reflect: number, streak: number }} GlassParams */

/** The diagonal band the two strips sit on (view space, unit). */
const BAND = [0.8, 0.6, 0];

const CHUNK = /* glsl */ `
	{
		vec3 aaR = reflect( - geometryViewDir, normal );
		float aaD = dot( aaR, vec3( ${BAND.map((v) => v.toFixed(3)).join(', ')} ) );
		float aaB = ( 1.0 - smoothstep( 0.012, 0.045, abs( aaD - 0.12 ) ) ) + 0.6 * ( 1.0 - smoothstep( 0.008, 0.03, abs( aaD + 0.22 ) ) );
		aaB *= smoothstep( - 0.35, 0.15, aaR.y );
		float aaF = 0.45 + 0.35 * pow( 1.0 - saturate( dot( normal, geometryViewDir ) ), 2.0 );
		outgoingLight += uAaGlassStreak * min( aaB, 1.0 ) * aaF * vec3( 2.6 );
	}
	#include <opaque_fragment>`;

/**
 * Glass of one material, or null. @param {any} m @returns {GlassParams | null}
 */
export function glassOf(m) {
  const g = m?.userData?.glass;
  if (!g || typeof g !== 'object') return null;
  const n = (/** @type {unknown} */ v, /** @type {number} */ d) => { const x = Number(v ?? d); return Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d; };
  return { reflect: n(g.reflect, 0.7), streak: n(g.streak, 1) };
}

/**
 * Apply the glass of every material under root that carries extras.glass. Returns how many materials changed and an
 * undo (restores envMapIntensity, depthWrite and the shader).
 * @param {import('three').Object3D} root
 * @returns {{ materials: number, dispose: () => void }}
 */
export function applyGlass(root) {
  /** @type {Map<any, { env: number, depth: boolean, before: any, key: any }>} */
  const done = new Map();
  root.traverse((o) => {
    const mesh = /** @type {any} */ (o);
    if (!mesh.isMesh) return;
    for (const m of /** @type {any[]} */ ([]).concat(mesh.material ?? [])) {
      if (done.has(m) || m.isNodeMaterial || m.isShaderMaterial) continue;
      const g = glassOf(m);
      if (!g) continue;
      done.set(m, { env: m.envMapIntensity, depth: m.depthWrite, before: m.onBeforeCompile, key: m.customProgramCacheKey });
      m.envMapIntensity = (m.envMapIntensity ?? 1) * (1 + 2 * g.reflect);
      m.depthWrite = false;
      const streak = g.reflect * g.streak;
      if (streak > 0) {
        const prev = m.onBeforeCompile;
        m.onBeforeCompile = (/** @type {any} */ shader, /** @type {any} */ r) => {
          prev?.call(m, shader, r);
          shader.uniforms.uAaGlassStreak = { value: streak };
          shader.fragmentShader = `uniform float uAaGlassStreak;\n${shader.fragmentShader.replace('#include <opaque_fragment>', CHUNK)}`;
        };
        m.customProgramCacheKey = () => 'agent-art-glass';
      }
      m.needsUpdate = true;
    }
  });
  return {
    materials: done.size,
    dispose() {
      for (const [m, b] of done) { m.envMapIntensity = b.env; m.depthWrite = b.depth; m.onBeforeCompile = b.before; m.customProgramCacheKey = b.key; m.needsUpdate = true; }
      done.clear();
    },
  };
}
