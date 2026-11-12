// @ts-check
// A faceted sky (package F1): a low-poly gradient dome, flat angular cloud shapes in layers lit from the sun side, a
// sun disc with a glow, stars and thin haze bands at the horizon; the stylised low-poly look. It works with the
// environment helper: give it the environment and the sun disc sits where the environment's sun (and its shadows)
// are, while the environment keeps the lighting, haze and IBL. Its own sky dome is hidden while this one is shown.
//
// Optional and separate: import it from '@rusticstack/agent-art-three/skyfacets'.
//   const env = createEnvironment(FACET_SKIES.dusk.env); env.apply(scene, renderer, camera);
//   const sky = createFacetSky('dusk', { environment: env }); scene.add(sky.group);
//   each frame: sky.update(camera);   // keeps the dome around the camera, inside its far plane
//   sky.dispose();
import { AdditiveBlending, BackSide, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, Points, PointsMaterial } from 'three';
import { FACET_SKIES, FACET_SKY_NAMES, facetSkyData, resolveFacetSky, skyDir } from './fxsim.js';

export { FACET_SKIES, FACET_SKY_NAMES, resolveFacetSky, facetSkyData };

/**
 * @typedef {object} FacetSky
 * @property {Group} group Add it to the scene.
 * @property {ReturnType<typeof resolveFacetSky>} params
 * @property {(camera?: import('three').Camera) => void} update Centre on the camera and size to its far plane.
 * @property {() => { triangles: number, clouds: number, stars: number }} info
 * @property {() => void} dispose Remove it, free it, show the environment's own sky again.
 */

/** @param {{ positions: number[], colors?: number[] }} d */
const geometry = (d) => {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(d.positions, 3));
  if (d.colors) g.setAttribute('color', new Float32BufferAttribute(d.colors, 4));
  return g;
};

/**
 * @param {string | Record<string, any>} [spec] A preset (dusk, golden, day, night, storm) or {preset, ...overrides}.
 * @param {{ environment?: import('./environment.js').Environment, radius?: number }} [opts]
 * @returns {FacetSky}
 */
export function createFacetSky(spec = 'dusk', opts = {}) {
  const params = resolveFacetSky(spec);
  const env = opts.environment;
  const sunDir = env ? skyDir(env.params.sun.azimuth, env.params.sun.elevation) : undefined;
  const d = facetSkyData(params, sunDir ? { sunDir } : {});
  const group = new Group();
  group.name = 'facet_sky';
  group.userData.helper = true;
  // depth-tested at 0.85 of the far plane: drawn behind the scene (dome first), clouds never over a model
  const common = { depthWrite: false, depthTest: true, fog: false, toneMapped: true, vertexColors: true };
  const domeMat = new MeshBasicMaterial({ ...common, side: BackSide });
  const cloudMat = new MeshBasicMaterial({ ...common, side: DoubleSide, transparent: true });
  const glowMat = new MeshBasicMaterial({ ...common, side: DoubleSide, transparent: true, blending: AdditiveBlending });
  const parts = [new Mesh(geometry(d.dome), domeMat), new Mesh(geometry(d.clouds), cloudMat), new Mesh(geometry(d.glow), glowMat)];
  parts.forEach((m, i) => { m.renderOrder = -1000 + i; m.frustumCulled = false; group.add(m); });
  /** @type {Points | null} */ let stars = null;
  if (d.stars.positions.length) {
    stars = new Points(geometry(d.stars), new PointsMaterial({ color: 0xffffff, size: 1.5, sizeAttenuation: false, depthWrite: false, depthTest: true, fog: false, transparent: true, opacity: 0.85 }));
    stars.renderOrder = -999.5; stars.frustumCulled = false; group.add(stars);
  }
  const hadSky = env ? env.sky.visible : true;
  if (env) env.sky.visible = false;
  const R = opts.radius ?? 500;
  group.scale.setScalar(R);
  return {
    group, params,
    update(camera) {
      if (env) env.sky.visible = false;   // env.apply() shows its own dome again
      if (!camera) return;
      group.position.copy(camera.position);
      const far = /** @type {any} */ (camera).far;
      if (Number.isFinite(far) && far > 0) group.scale.setScalar(far * 0.85);
    },
    info: () => ({ triangles: (d.dome.positions.length + d.clouds.positions.length + d.glow.positions.length) / 9, clouds: params.clouds.count, stars: d.stars.positions.length / 3 }),
    dispose() {
      group.removeFromParent();
      for (const m of parts) { m.geometry.dispose(); /** @type {any} */ (m.material).dispose(); }
      if (stars) { stars.geometry.dispose(); /** @type {any} */ (stars.material).dispose(); }
      if (env) env.sky.visible = hadSky;
    },
  };
}
