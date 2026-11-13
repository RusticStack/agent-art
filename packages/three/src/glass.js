// @ts-check
// X13: canopy / window glass from an Agent Art file (material extras.glass = {reflect, streak}). loadAsset applies it;
// a scene built some other way calls applyGlass(root) once after the load.
//   - the set's reflection is lifted (envMapIntensity 1 + 2 reflect) so the softboxes show on the pane;
//   - a strip light's bright streak: two long strip lights behind and above the camera, reflected in the pane (a view
//     space band of the reflected direction, so a flat pane catches it as a line across, at any camera);
//   - no depth write: emissive screens and holograms inside (drawn after the glass) still show through it.
// Only materials that carry extras.glass change; nothing else in the scene is touched.

/** @typedef {{ reflect: number, streak: number }} GlassParams */

// two strips on a diagonal band (view space) of the reflected direction, above the horizon, brighter at grazing
const CHUNK = '{vec3 aaR=reflect(-geometryViewDir,normal);float aaD=dot(aaR,vec3(.8,.6,0));'
  + 'float aaB=(1.-smoothstep(.012,.045,abs(aaD-.12)))+.6*(1.-smoothstep(.008,.03,abs(aaD+.22)));aaB*=smoothstep(-.35,.15,aaR.y);'
  + 'outgoingLight+=uAaGlassStreak*min(aaB,1.)*(.45+.35*pow(1.-saturate(dot(normal,geometryViewDir)),2.))*2.6;}\n#include <opaque_fragment>';

const c01 = (/** @type {unknown} */ v, /** @type {number} */ d) => { const x = Number(v ?? d); return x >= 0 ? Math.min(1, x) : d; };

/**
 * Apply the glass of every material under root that carries extras.glass. Returns how many materials changed and an
 * undo (restores envMapIntensity, depthWrite and the shader).
 * @param {import('three').Object3D} root
 * @returns {{ materials: number, dispose: () => void }}
 */
export function applyGlass(root) {
  /** @type {any[][]} */
  const done = [];
  root.traverse((o) => {
    for (const m of /** @type {any[]} */ ([]).concat(/** @type {any} */ (o).isMesh ? /** @type {any} */ (o).material : [])) {
      const g = m?.userData?.glass;
      if (!g || typeof g !== 'object' || m.isNodeMaterial || m.isShaderMaterial || done.some((d) => d[0] === m)) continue;
      const reflect = c01(g.reflect, 0.7), streak = reflect * c01(g.streak, 1), prev = m.onBeforeCompile;
      done.push([m, m.envMapIntensity, m.depthWrite, prev, m.customProgramCacheKey]);
      m.envMapIntensity = (m.envMapIntensity ?? 1) * (1 + 2 * reflect);
      m.depthWrite = false;
      if (streak > 0) {
        m.onBeforeCompile = (/** @type {any} */ sh, /** @type {any} */ r) => {
          prev?.call(m, sh, r);
          sh.uniforms.uAaGlassStreak = { value: streak };
          sh.fragmentShader = `uniform float uAaGlassStreak;\n${sh.fragmentShader.replace('#include <opaque_fragment>', CHUNK)}`;
        };
        m.customProgramCacheKey = () => 'agent-art-glass';
      }
      m.needsUpdate = true;
    }
  });
  return {
    materials: done.length,
    dispose() {
      for (const [m, env, depth, before, key] of done) Object.assign(m, { envMapIntensity: env, depthWrite: depth, onBeforeCompile: before, customProgramCacheKey: key, needsUpdate: true });
      done.length = 0;
    },
  };
}