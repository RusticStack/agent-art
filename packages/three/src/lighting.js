// @ts-check
// Lighting rigs: key / fill / rim lights, an image-based environment, a shadow setup fitted to the asset's
// bounds, a ground shadow catcher, tone mapping and exposure, as one object a consumer applies and disposes.
// No external image files: the environment is three's RoomEnvironment or a procedural sky, both pre-filtered
// with PMREMGenerator on the renderer.
//
//   studio        what the web viewer's "Rendered" mode shows: a sun-like key light that follows a time of
//                 day, RoomEnvironment at 0.35 as the fill, soft PCF shadows on a ground catcher. Fill and rim
//                 lights exist but are off by default so the look stays exactly the viewer's.
//   exterior_day  a fixed high sun (warm white), sky-dome environment, hemisphere fill, a cool rim from behind.
//   interior      a warm overhead key, RoomEnvironment as the room's bounce, a soft hemisphere fill, a faint rim.
// exterior_day and interior are first versions: simple, physically plausible, to be tuned with the preview.
import {
  BackSide, Box3, Color, DirectionalLight, Float32BufferAttribute, HemisphereLight, Mesh, MeshBasicMaterial, NeutralToneMapping, PCFShadowMap,
  PlaneGeometry, PMREMGenerator, Scene, ShadowMaterial, SphereGeometry, Vector3,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { onContextRestored } from './state.js';
import { sunDirection, sunVector } from './sun.js';

/** @typedef {'studio' | 'exterior_day' | 'interior'} RigName */
/**
 * What apply() takes; every field is optional and idempotent (applying the same params twice changes nothing).
 * @typedef {object} RigParams
 * @property {boolean} [key] Key light on. Default true.
 * @property {boolean} [fill] Hemisphere fill light on. Default per rig (studio off).
 * @property {boolean} [rim] Rim light on. Default per rig (studio off).
 * @property {number} [time] studio only: time of day 6..18 h that places and colours the key light. Default 10.
 * @property {number} [rotate] Degrees: turns the key / rim light and the environment about +Y. Default 35 (studio),
 *   0 for the others.
 * @property {boolean} [shadows] Key light casts shadows onto the model and the ground. Default true.
 * @property {number} [shadowMapSize] Default 2048.
 * @property {boolean | number} [environment] Image-based lighting on (true), off (false), or its intensity. Default true.
 * @property {boolean} [ground] Shadow catcher plane under the asset. Default true.
 * @property {import('three').ToneMapping} [toneMapping] Default NeutralToneMapping.
 * @property {number} [exposure] Default 1.
 */
/**
 * @typedef {object} RigBounds
 * @property {Vector3} center
 * @property {number} radius Bounding sphere radius.
 * @property {number} minY Lowest point: the ground catcher sits just under it.
 * @property {number} diag Box diagonal.
 */
/**
 * @typedef {object} LightingRig
 * @property {RigName} name
 * @property {(params?: RigParams) => void} apply Bring lights, environment, shadows, ground, tone mapping and exposure in line with `params`.
 * @property {(bounds: Box3 | RigBounds | import('three').Object3D) => void} update Fit the key light's position and shadow camera and the ground catcher to the asset (an Object3D is measured with Box3.setFromObject).
 * @property {(casters: import('three').Object3D | import('three').Object3D[] | null) => void} setShadowCasters Objects whose meshes cast and receive the key light's shadows (the ground catcher always receives). Applied on the next apply(); `null` puts the meshes' flags back. Transparent materials do not cast.
 * @property {() => void} resetGpu Drop what lives on the GPU (environment map, shadow map); the next apply() rebuilds it.
 *   Called by the runtime itself after a WebGL context restore.
 * @property {() => void} dispose Release everything the rig created and put the scene back (environment null, lights removed).
 * @property {() => { key: boolean, fill: boolean, rim: boolean, lights: number, environment: boolean, shadows: boolean, shadowMapSize: number }} info What is on right now (`lights` = visible lights).
 * @property {import('three').Texture | null} environment The pre-filtered environment while it is applied, else null (a scene background can use it).
 * @property {import('three').DirectionalLight | null} keyLight The key light once created.
 */

/**
 * @typedef {object} RigContext
 * @property {import('three').WebGLRenderer} renderer
 * @property {import('three').Scene} scene
 * @property {import('three').Object3D | import('three').Object3D[]} [shadowCasters] Same as rig.setShadowCasters(), at creation. Without it the asset casts and receives nothing: a rig lights, it does not edit your meshes.
 */

/**
 * What the rigs of one renderer / scene share, so that they do not undo each other: one live rig per scene (it owns
 * scene.environment), and per renderer the shadow switch is kept on while any rig wants it and the tone mapping is
 * given back by the last rig out.
 * @typedef {object} RigRecord
 * @property {string} name
 * @property {() => boolean} shadowsOn
 */
/** @type {WeakMap<object, RigRecord>} scene -> its live rig */
const sceneRigs = new WeakMap();
/** @type {WeakMap<object, { rigs: Set<RigRecord>, toneMapping: import('three').ToneMapping, exposure: number, setToneMapping: import('three').ToneMapping, setExposure: number }>} renderer -> live rigs and the tone mapping to give back */
const rendererRigs = new WeakMap();

/**
 * @typedef {object} Preset
 * @property {'room' | 'sky'} env
 * @property {number} envIntensity
 * @property {{ clock: true } | { color: number, intensity: number, azimuth: number, elevation: number }} key
 * @property {{ sky: number, ground: number, intensity: number }} fill
 * @property {{ color: number, intensity: number, elevation: number }} rim Rim azimuth is the key's plus 180 degrees.
 * @property {boolean} fillOn
 * @property {boolean} rimOn
 * @property {number} rotate
 */
/** @type {Record<RigName, Preset>} */
const PRESETS = {
  studio: {
    env: 'room', envIntensity: 0.35, key: { clock: true },
    fill: { sky: 0xdfe8ff, ground: 0x445066, intensity: 0.3 }, rim: { color: 0xaec6ff, intensity: 0.9, elevation: 25 }, fillOn: false, rimOn: false, rotate: 35,
  },
  exterior_day: {
    env: 'sky', envIntensity: 0.8, key: { color: 0xfff2e0, intensity: 3, azimuth: 35, elevation: 50 },
    fill: { sky: 0xa9c7ff, ground: 0x8a7a64, intensity: 0.7 }, rim: { color: 0xc4d8ff, intensity: 1, elevation: 20 }, fillOn: true, rimOn: true, rotate: 0,
  },
  interior: {
    env: 'room', envIntensity: 0.6, key: { color: 0xffe8cc, intensity: 1.6, azimuth: 20, elevation: 70 },
    fill: { sky: 0xfff3e4, ground: 0x2b2926, intensity: 0.45 }, rim: { color: 0xbfd2ff, intensity: 0.5, elevation: 30 }, fillOn: true, rimOn: true, rotate: 0,
  },
};
/** The rig names, for pickers and error messages. */
export const RIG_NAMES = /** @type {readonly RigName[]} */ (Object.keys(PRESETS));

/**
 * @param {RigName} name `studio`, `exterior_day` or `interior` (anything else throws, naming the three)
 * @param {RigContext} ctx
 * @returns {LightingRig}
 */
export function createLightingRig(name, { renderer, scene, shadowCasters }) {
  const preset = PRESETS[/** @type {RigName} */ (name)];
  if (!preset) throw new Error(`createLightingRig: unknown rig '${name}' (use ${RIG_NAMES.join(', ')})`);
  const other = sceneRigs.get(scene);
  if (other) throw new Error(`createLightingRig: this scene already has a live '${other.name}' rig; dispose() it before creating another one (two rigs would fight over scene.environment and the renderer's shadow and tone-mapping state)`);
  /** @type {Required<RigParams>} */
  let p = defaults(preset);
  /** @type {RigBounds} */
  let bounds = { center: new Vector3(), radius: 1, minY: 0, diag: 1 };
  /** @type {DirectionalLight | null} */ let key = null;
  /** @type {HemisphereLight | null} */ let fill = null;
  /** @type {DirectionalLight | null} */ let rim = null;
  /** @type {Mesh<PlaneGeometry, ShadowMaterial> | null} */ let ground = null;
  /** @type {import('three').WebGLRenderTarget | null} */ let envRT = null;
  let envActive = false, shadowsEnabled = false, shadowsEver = false, dead = false;
  /** update() has fitted the lights to something (else apply() fits them to the shadow casters, see fitLazily). */
  let fitted = false;
  /** The environment texture this rig put on the scene (it stays set after resetGpu() disposed it, so it can still be taken off). @type {import('three').Texture | null} */
  let ownedEnv = null;
  /** @type {Set<import('three').Object3D>} */ const casterRoots = new Set();
  /** Mesh flags before the rig touched them. @type {Map<import('three').Mesh, { cast: boolean, receive: boolean }>} */
  const touched = new Map();
  const record = /** @type {RigRecord} */ ({ name, shadowsOn: () => shadowsEnabled });
  sceneRigs.set(scene, record);
  let shared = rendererRigs.get(renderer);
  if (!shared) { shared = { rigs: new Set(), toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure, setToneMapping: renderer.toneMapping, setExposure: renderer.toneMappingExposure }; rendererRigs.set(renderer, shared); }
  const sharedState = shared;
  sharedState.rigs.add(record);
  const unsubscribe = onContextRestored(renderer, () => api.resetGpu());
  if (shadowCasters) for (const o of /** @type {import('three').Object3D[]} */ ([]).concat(shadowCasters)) casterRoots.add(o);

  const ensureKey = () => {
    if (!key) {
      key = new DirectionalLight(0xffffff, 2);
      key.shadow.bias = -0.0004;
      key.shadow.normalBias = 0.02;
      key.visible = false;
      scene.add(key, key.target);
      fitLights();
    }
    return key;
  };
  const ensureFill = () => {
    if (!fill) { fill = new HemisphereLight(preset.fill.sky, preset.fill.ground, preset.fill.intensity); fill.visible = false; scene.add(fill); }
    return fill;
  };
  const ensureRim = () => {
    if (!rim) { rim = new DirectionalLight(preset.rim.color, preset.rim.intensity); rim.visible = false; scene.add(rim, rim.target); fitLights(); }
    return rim;
  };
  const ensureGround = () => {
    if (!ground) {
      ground = new Mesh(new PlaneGeometry(1, 1), new ShadowMaterial({ opacity: 0.4 }));
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      ground.userData.helper = true;
      ground.visible = false;
      scene.add(ground);
      fitGround();
    }
    return ground;
  };
  const ensureEnv = () => {
    if (envRT) return envRT.texture;
    try {
      const pm = new PMREMGenerator(renderer);
      const src = preset.env === 'sky' ? skyScene(keyAzimuthBase(preset), 'elevation' in preset.key ? preset.key.elevation : 50) : new RoomEnvironment();
      envRT = pm.fromScene(src, preset.env === 'sky' ? 0.02 : 0.04);
      pm.dispose();
      /** @type {any} */ (src).dispose?.();
    } catch { envRT = null; }
    return envRT?.texture ?? null;
  };

  /** Key light direction, colour and intensity for the current params. */
  const keyDirection = () => {
    if ('clock' in preset.key) return sunDirection(p.time, p.rotate);
    const az = ((preset.key.azimuth + p.rotate) % 360 + 360) % 360;
    return { azimuth: az, elevation: preset.key.elevation, color: preset.key.color, intensity: preset.key.intensity };
  };
  function fitGround() {
    if (!ground) return;
    const s = Math.max(4, bounds.radius * 8);
    ground.scale.set(s, s, 1);
    ground.position.set(bounds.center.x, bounds.minY - bounds.diag * 1e-4, bounds.center.z);
  }
  function fitLights() {
    const r = bounds.radius, c = bounds.center;
    if (key) {
      const d = keyDirection(), v = sunVector(d.azimuth, d.elevation);
      key.color.setHex(d.color);
      key.intensity = d.intensity;
      key.position.set(c.x + v.x * r * 3, c.y + v.y * r * 3, c.z + v.z * r * 3);
      key.target.position.copy(c);
      key.target.updateMatrixWorld();
      // shadow camera: the asset's bounding sphere plus a margin
      const cam = key.shadow.camera;
      cam.left = -1.2 * r; cam.right = 1.2 * r; cam.top = 1.2 * r; cam.bottom = -1.2 * r;
      cam.near = 0.1; cam.far = 6 * r;
      cam.updateProjectionMatrix();
    }
    if (rim) {
      const d = keyDirection(), v = sunVector((d.azimuth + 180) % 360, preset.rim.elevation);
      rim.position.set(c.x + v.x * r * 3, c.y + v.y * r * 3, c.z + v.z * r * 3);
      rim.target.position.copy(c);
      rim.target.updateMatrixWorld();
    }
  }
  /**
   * apply() before any update(): the key light, its shadow camera and the ground would sit on a unit sphere at the origin,
   * which cuts or blurs the shadows of anything bigger or elsewhere. Fit them to the registered shadow casters instead, or
   * else to what the scene holds besides the rig's own objects. An empty scene stays unfitted (nothing to shadow yet) and
   * the next apply() tries again, until an update() has fitted the rig for good.
   */
  const fitLazily = () => {
    if (fitted) return;
    const box = new Box3();
    const own = new Set([key, key?.target, fill, rim, rim?.target, ground]);
    const roots = casterRoots.size ? [...casterRoots] : scene.children.filter((o) => !own.has(/** @type {any} */ (o)) && !o.userData.helper);
    for (const o of roots) box.expandByObject(o);
    if (!box.isEmpty()) api.update(box);
  };
  /** Any live rig on this renderer wants the shadow map on. */
  const anyShadows = () => [...sharedState.rigs].some((r) => r.shadowsOn());
  /**
   * Make the registered casters' meshes cast and receive (or give their flags back). Ground catchers and helpers
   * (userData.helper) are left alone; a mesh with a transparent material receives but does not cast.
   * @param {boolean} on
   */
  const syncCasters = (on) => {
    for (const root of casterRoots) root.traverse((o) => {
      const m = /** @type {import('three').Mesh} */ (o);
      if (!m.isMesh || m.userData.helper || m === ground) return;
      let t = touched.get(m);
      if (!t && on) { t = { cast: m.castShadow, receive: m.receiveShadow }; touched.set(m, t); }
      if (!t) return;
      const mats = /** @type {import('three').Material[]} */ ([]).concat(m.material);
      const receiveBefore = m.receiveShadow;
      if (on) { m.castShadow = !mats.some((x) => x.transparent); m.receiveShadow = true; }
      else { m.castShadow = t.cast; m.receiveShadow = t.receive; touched.delete(m); }
      if (m.receiveShadow !== receiveBefore) for (const x of mats) x.needsUpdate = true;
    });
  };
  /** Shadow receivers and casters need a program rebuild when shadowMap.enabled flips. */
  const flagShadowMaterials = () => {
    scene.traverse((o) => {
      const m = /** @type {import('three').Mesh} */ (o);
      if (!m.isMesh || !(m.castShadow || m.receiveShadow)) return;
      for (const mat of /** @type {import('three').Material[]} */ ([]).concat(m.material)) mat.needsUpdate = true;
    });
  };

  /** @type {LightingRig} */
  const api = {
    name: /** @type {RigName} */ (name),
    apply(params = {}) {
      if (dead) return;
      fitLazily();
      p = { ...p, ...stripUndefined(params) };
      // lights
      if (p.key || key) { const k = ensureKey(); k.visible = p.key; }
      if (p.fill || fill) ensureFill().visible = p.fill;
      if (p.rim || rim) ensureRim().visible = p.rim;
      fitLights();
      // environment + tone mapping
      const envOn = p.environment !== false && p.environment !== 0;
      const tex = envOn ? ensureEnv() : null;
      envActive = !!tex;
      if (envOn) {
        scene.environment = tex; ownedEnv = tex;
        scene.environmentIntensity = typeof p.environment === 'number' ? p.environment : preset.envIntensity;
        scene.environmentRotation.y = (p.rotate * Math.PI) / 180;
      } else if (ownedEnv && scene.environment === ownedEnv) { scene.environment = null; ownedEnv = null; }
      renderer.toneMapping = sharedState.setToneMapping = p.toneMapping;
      renderer.toneMappingExposure = sharedState.setExposure = p.exposure;
      // shadows: the key light casts, the model and the ground receive
      const want = p.shadows && !!key && key.visible;
      if (key) {
        key.castShadow = want;
        const size = p.shadowMapSize;
        if (key.shadow.mapSize.x !== size) { key.shadow.map?.dispose(); key.shadow.map = null; key.shadow.mapSize.set(size, size); }
        if (!want && key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; }
      }
      syncCasters(want);
      if (want !== shadowsEnabled) {
        shadowsEnabled = want;
        shadowsEver = shadowsEver || want;
        renderer.shadowMap.type = PCFShadowMap;
        renderer.shadowMap.needsUpdate = true;
        flagShadowMaterials();
      }
      if (shadowsEver) renderer.shadowMap.enabled = anyShadows();
      // ground catcher
      if (p.ground || ground) ensureGround().visible = p.ground;
    },
    update(b) {
      if (dead) return;
      if (/** @type {Box3} */ (b).isBox3 || /** @type {any} */ (b).isObject3D) {
        const box = /** @type {Box3} */ (b).isBox3 ? /** @type {Box3} */ (b) : new Box3().setFromObject(/** @type {import('three').Object3D} */ (b)), size = box.getSize(new Vector3());
        const diag = size.length() || 1;
        bounds = { center: box.getCenter(new Vector3()), radius: Math.max(1e-3, diag / 2), minY: box.min.y, diag };
      } else {
        const r = /** @type {RigBounds} */ (b);
        bounds = { center: r.center.clone(), radius: Math.max(1e-3, r.radius), minY: r.minY, diag: r.diag || r.radius * 2 || 1 };
      }
      fitted = true;
      ensureGround();
      fitGround();
      fitLights();
    },
    setShadowCasters(casters) {
      if (dead) return;
      syncCasters(false);
      casterRoots.clear();
      if (casters) for (const o of /** @type {import('three').Object3D[]} */ ([]).concat(casters)) casterRoots.add(o);
      if (shadowsEnabled) syncCasters(true);
    },
    resetGpu() {
      if (envRT) { envRT.dispose(); envRT = null; }
      // three's onContextRestore keeps shadowMap.enabled / type / autoUpdate / needsUpdate across initGLContext(), so those
      // survive. What does not survive is the GL side: the key light's shadow render target belongs to the lost context. Drop
      // it so the next render allocates a fresh one, and re-run the "shadows turned on" branch of apply() (it sets the type
      // and flags every shadow material for a rebuild).
      shadowsEnabled = false;
      if (key) key.shadow.map = null;
    },
    info() {
      const lights = [key, fill, rim].filter((l) => l?.visible).length;
      return { key: !!key?.visible, fill: !!fill?.visible, rim: !!rim?.visible, lights, environment: envActive, shadows: shadowsEnabled, shadowMapSize: p.shadowMapSize };
    },
    get environment() { return envActive && envRT ? envRT.texture : null; },
    get keyLight() { return key; },
    dispose() {
      if (dead) return;
      dead = true;
      unsubscribe();
      syncCasters(false);
      if (envRT) { envRT.dispose(); envRT = null; }
      envActive = false;
      if (ownedEnv && scene.environment === ownedEnv) scene.environment = null;
      ownedEnv = null;
      for (const l of [key, rim]) if (l) { l.shadow.map?.dispose(); l.shadow.map = null; l.dispose(); scene.remove(l, l.target); }
      if (fill) { fill.dispose(); scene.remove(fill); }
      key = rim = null; fill = null;
      if (ground) { scene.remove(ground); ground.geometry.dispose(); ground.material.dispose(); ground = null; }
      shadowsEnabled = false;
      if (sceneRigs.get(scene) === record) sceneRigs.delete(scene);
      sharedState.rigs.delete(record);
      if (shadowsEver) renderer.shadowMap.enabled = anyShadows();
      if (sharedState.rigs.size === 0) {
        // the last rig out gives the tone mapping back, unless somebody else changed it since
        if (renderer.toneMapping === sharedState.setToneMapping) renderer.toneMapping = sharedState.toneMapping;
        if (renderer.toneMappingExposure === sharedState.setExposure) renderer.toneMappingExposure = sharedState.exposure;
        rendererRigs.delete(renderer);
      }
    },
  };
  return api;
}

/** @param {Preset} preset @returns {Required<RigParams>} */
function defaults(preset) {
  return {
    key: true, fill: preset.fillOn, rim: preset.rimOn, time: 10, rotate: preset.rotate, shadows: true, shadowMapSize: 2048,
    environment: true, ground: true, toneMapping: NeutralToneMapping, exposure: 1,
  };
}
/** @param {Record<string, any>} o */
function stripUndefined(o) { return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)); }
/** @param {Preset} preset */
function keyAzimuthBase(preset) { return 'azimuth' in preset.key ? preset.key.azimuth : 0; }

/**
 * A procedural sky for PMREMGenerator: a vertex-coloured dome (zenith blue, pale horizon, brown ground) and a
 * bright sun disc where the key light is. Colours are linear; the disc is above 1 (the PMREM targets are half float).
 * `dispose()` frees its geometry and materials.
 * @param {number} azimuthDeg @param {number} elevationDeg
 */
function skyScene(azimuthDeg, elevationDeg) {
  const scene = /** @type {Scene & { dispose(): void }} */ (new Scene());
  const R = 10;
  const dome = new SphereGeometry(R, 32, 16);
  const pos = dome.getAttribute('position');
  const zenith = new Color().setRGB(0.12, 0.3, 0.72), horizon = new Color().setRGB(0.72, 0.8, 0.9), floor = new Color().setRGB(0.2, 0.17, 0.14);
  const col = new Float32Array(pos.count * 3), tmp = new Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / R;
    if (y >= 0) tmp.lerpColors(horizon, zenith, Math.sqrt(y)); else tmp.lerpColors(horizon, floor, Math.min(1, -y * 4));
    col.set([tmp.r, tmp.g, tmp.b], i * 3);
  }
  dome.setAttribute('color', new Float32BufferAttribute(col, 3));
  const domeMat = new MeshBasicMaterial({ vertexColors: true, side: BackSide, toneMapped: false });
  const sunMat = new MeshBasicMaterial({ color: new Color().setRGB(30, 28, 24), toneMapped: false });
  const disc = new Mesh(new SphereGeometry(0.7, 16, 8), sunMat);
  const v = sunVector(azimuthDeg, elevationDeg);
  disc.position.set(v.x * (R - 1), v.y * (R - 1), v.z * (R - 1));
  scene.add(new Mesh(dome, domeMat), disc);
  scene.dispose = () => { dome.dispose(); domeMat.dispose(); disc.geometry.dispose(); sunMat.dispose(); };
  return scene;
}
