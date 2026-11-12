// @ts-check
// Presentation looks for a game or a viewer: the setup Agent Art's preview uses for look:"studio" | "hangar" | "dusk".
// One call gives a dark neutral backdrop, a key light with soft shadows, a fill, a rim light, softbox reflections, a
// contact-shadow catcher under the model, bloom on emissives and ambient occlusion sized to the model.
//
//   const studio = createStudio('hangar');
//   studio.stage(scene, renderer, { models: [ship], camera });   // backdrop, lights, IBL, shadows, catcher
//   const fx = createPostFX({ renderer, scene, camera });          // './postfx.js'
//   await studio.attach(fx);                                       // bloom + AO radius fitted to the model
//   loop: studio.update(dt, camera); fx.render();
//   studio.dispose();
//
// The look's numbers are plain data (LOOK_PRESETS in './envpresets.js') and override field by field like any
// environment: createStudio({ preset: 'hangar', rim: { intensity: 3 } }).
import { Box3, Mesh, PlaneGeometry, ShadowMaterial, Vector3 } from 'three';
import { createEnvironment } from './environment.js';
import { LOOK_NAMES, LOOK_PRESETS } from './envpresets.js';

export { LOOK_NAMES, LOOK_PRESETS };

/**
 * @typedef {object} StudioOptions
 * @property {import('./envpresets.js').EnvTier} [tier] Environment tier (shadow map size, bloom). Default 'medium'.
 * @property {number} [catcher] Contact-shadow strength 0..1 under the model (0 = no catcher). Default 0.45.
 */
/**
 * @typedef {object} StageOptions
 * @property {import('three').Object3D | import('three').Object3D[]} models What is shown: casts and receives the key light's shadow, sets the fit.
 * @property {import('three').Camera} [camera]
 * @property {Box3} [bounds] Fit to these bounds instead of the models'.
 */
/**
 * @typedef {object} Studio
 * @property {import('./environment.js').Environment} environment The environment underneath (set() changes fields live).
 * @property {Mesh} catcher The contact-shadow plane (hidden when the catcher strength is 0).
 * @property {(scene: import('three').Scene, renderer: import('three').WebGLRenderer, opts: StageOptions) => void} stage
 *   Put the look on the scene and fit the shadow, the catcher and the AO radius to the models. Call again after adding models.
 * @property {(fx: import('./postfx.js').PostFX) => Promise<void>} attach Bloom on, and the AO pass sized to the model (radius 0.12 x its diagonal).
 * @property {(fx: import('./postfx.js').PostFX) => void} detach Take the bloom off before disposing that PostFX.
 * @property {(dt?: number, camera?: import('three').Camera) => void} update
 * @property {() => { look: string, diag: number } & ReturnType<import('./environment.js').Environment['info']>} info
 * @property {() => void} dispose Remove everything the studio added and give the scene and renderer back.
 */

/**
 * @param {import('./envpresets.js').LookName | string | ({ preset: string } & Record<string, any>)} [look] A look name
 *   (studio, hangar, dusk), or { preset: <look>, ...overrides }. Default 'hangar'.
 * @param {StudioOptions} [opts]
 * @returns {Studio}
 */
export function createStudio(look = 'hangar', opts = {}) {
  const spec = typeof look === 'string' ? { preset: look } : { ...look };
  if (!LOOK_NAMES.includes(/** @type {any} */ (spec.preset))) throw new Error(`createStudio: unknown look "${spec.preset}" (use ${LOOK_NAMES.join(', ')})`);
  const environment = createEnvironment(spec, { tier: opts.tier ?? 'medium', time: 0 });
  const strength = Math.max(0, Math.min(1, opts.catcher ?? 0.45));
  const catcher = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: strength }));
  catcher.name = 'studio_catcher';
  catcher.rotation.x = -Math.PI / 2;
  catcher.receiveShadow = true;
  catcher.userData.helper = true;
  catcher.visible = false;
  /** @type {import('three').Scene | null} */ let scene = null;
  let diag = 1;
  return {
    environment,
    catcher,
    stage(sc, renderer, o) {
      const models = /** @type {import('three').Object3D[]} */ ([]).concat(o.models);
      if (scene !== sc) { scene?.remove(catcher); scene = sc; sc.add(catcher); }
      const box = o.bounds ? o.bounds.clone() : models.reduce((b, m) => b.expandByObject(m), new Box3());
      if (box.isEmpty()) box.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5));
      diag = box.getSize(new Vector3()).length() || 1;
      const c = box.getCenter(new Vector3()), rad = Math.max(0.5, diag / 2);
      catcher.scale.set(rad * 8, rad * 8, 1);
      catcher.position.set(c.x, box.min.y - diag * 1e-4, c.z);
      catcher.visible = strength > 0;
      environment.apply(sc, renderer, o.camera, { shadowCasters: models });
      environment.fit(new Box3().copy(box).expandByScalar(rad * 0.6));
    },
    async attach(fx) {
      await environment.attachBloom(fx);
      fx.setAO({ strength: 1, radius: 0.12 * diag, distanceFallOff: 1, thickness: 1 });
    },
    detach(fx) { environment.detachBloom(fx); },
    update(dt = 0, camera) { environment.update(dt, camera); },
    info() { return { look: environment.params.name, diag, ...environment.info() }; },
    dispose() {
      scene?.remove(catcher);
      catcher.geometry.dispose();
      catcher.material.dispose();
      environment.dispose();
      scene = null;
    },
  };
}
