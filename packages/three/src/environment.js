// @ts-check
// Sky, light and air for places (package E6): a gradient sky dome with a sun disc, glow, layered clouds and stars; a
// directional sun whose one shadow map follows the camera (or fits given bounds) with texel snapping, soft PCF edges
// and a bias sized to the shadow texel; a hemisphere fill and image-based light made from the same sky; distance and
// height haze that tints toward the horizon and glows toward the sun; a cloud-sea plane below the place; tone mapping
// and exposure; an emissive boost for night; optional bloom on a PostFX (three's UnrealBloomPass, loaded on demand).
//
//   const env = createEnvironment('pink_dusk');          // or { preset: 'pink_dusk', sun: { elevation: 6 } }, or { time: 18.5 }
//   env.apply(scene, renderer, camera);                   // adds the sky, sun and sea, sets fog, IBL, tone mapping
//   loop: env.update(dt, camera); renderer.render(scene, camera);
//
// Presets and tiers are plain data (envpresets.js). The sky and the cloud layer are one ShaderMaterial on WebGLRenderer
// (the runtime's renderer, S2 decision C); X2's volumetric clouds can replace `env.clouds` (see setCloudLayer()).
import {
  ACESFilmicToneMapping, AgXToneMapping, BackSide, Box3, CircleGeometry, Color, CustomBlending, DirectionalLight, DoubleSide, FogExp2, Group, HemisphereLight, Mesh,
  MeshBasicMaterial, NeutralToneMapping, NoToneMapping, OneFactor, PCFShadowMap, PlaneGeometry, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Vector2, Vector3, ZeroFactor,
} from 'three';
import { onContextRestored } from './state.js';
import { sunVector } from './sun.js';
import { applyOverrides, envTier, resolveEnvironment, lightBalance } from './envpresets.js';
import { patchShadow, shadowUniforms } from './shadowsoft.js';

/** @typedef {import('./envpresets.js').EnvParams} EnvParams */
/** @typedef {import('./envpresets.js').EnvTier} EnvTier */
/**
 * @typedef {object} EnvironmentOptions
 * @property {EnvTier} [tier] Performance tier: low | medium (default) | high. Shadow map size, bloom, cloud layers, noise octaves.
 * @property {number} [time] Starting cloud time in seconds (deterministic previews pass 0). Default 0.
 * @property {number} [iblInterval] A live day cycle (set({ time }) every frame) re-filters the sky lighting (PMREM, about
 *   1-3 ms on a desktop GPU) at most once per this many seconds of update() time, and only when the sky moved past a small
 *   threshold. Default 1. 0 = whenever it changed.
 */
/**
 * @typedef {object} ApplyOptions
 * @property {import('three').Object3D | import('three').Object3D[]} [shadowCasters] Objects whose meshes cast and receive the sun's shadow
 *   (transparent ones only receive). Without it, meshes keep their own castShadow / receiveShadow flags.
 * @property {boolean} [sky] Show the sky dome. Default true (false for a viewer that draws its own background).
 * @property {boolean} [cloudSea] Show the cloud sea when the parameters have one. Default true.
 */
/**
 * @typedef {object} Environment
 * @property {EnvParams} params The resolved parameters (read-only; change them with set()).
 * @property {EnvTier} tier
 * @property {Group} group Everything the environment adds to a scene: sky, cloud sea, sun (+ target), fill.
 * @property {Mesh} sky The sky dome (gradient, sun, clouds, stars). Drawn first, never writes depth.
 * @property {Mesh} cloudSea The cloud-sea plane (hidden when params.cloud_sea.on is false).
 * @property {DirectionalLight} sun
 * @property {DirectionalLight} rim The rim light (params.rim; hidden at intensity 0, no shadow).
 * @property {HemisphereLight} fill
 * @property {FogExp2} fog The haze (scene.fog while applied). Height falloff and sun glow are added to built-in materials.
 * @property {(scene: Scene, renderer: import('three').WebGLRenderer, camera?: import('three').Camera, opts?: ApplyOptions) => void} apply
 *   Put the environment on the scene and renderer (idempotent: call it again after adding models, it patches their materials).
 * @property {(dt?: number, camera?: import('three').Camera) => void} update Advance the clouds by dt seconds and move the shadow with the camera.
 * @property {(overrides: Record<string, any>) => void} set Change fields ({ sun: { elevation: 10 } }); the next apply / update shows them.
 * @property {(bounds: Box3 | import('three').Object3D | null) => void} fit Fit the shadow to these bounds (a whole place, up to about 200 m across for crisp edges) instead of following the camera; null = follow again.
 * @property {(fx: import('./postfx.js').PostFX) => Promise<import('three/addons/postprocessing/UnrealBloomPass.js').UnrealBloomPass | null>} attachBloom
 *   Add bloom to a PostFX (before its OutputPass). Null when the tier has no bloom or bloom.strength is 0. Loads three's UnrealBloomPass on first use.
 * @property {(fx: import('./postfx.js').PostFX) => void} detachBloom Take the bloom off a PostFX and free it (call it before disposing that PostFX).
 * @property {(mesh: Mesh | null) => void} setCloudLayer Replace the sky's built-in cloud layer by your own mesh (X2 volumetric clouds); null puts it back.
 * @property {(root: import('three').Object3D) => void} track Patch the materials of objects added after apply() (haze, emissive boost); apply() does the whole scene.
 * @property {(root: import('three').Object3D) => void} untrack Give an object's materials and shadow flags back (before removing it from the scene for good).
 * @property {{ start: number, base: number, falloff: number, scatter: number, sunDir: Vector3, sunColor: Color }} hazeTerms The haze's extra terms as plain values (start m, height m, falloff per m, sun scatter, sun direction, linear sun colour), kept current: envhaze.js reads them for node materials.
 * @property {Record<string, { value: any }>} hazeUniforms The GLSL uniforms of HAZE_CHUNKS (uAaHaze*): a ShaderMaterial of your own can share them.
 * @property {() => { name: string, tier: EnvTier, shadows: boolean, shadowMapSize: number, bloom: boolean, cloudLayers: number, pmremBuilds: number, cloudSea: boolean, haze: number, emissive: number, patched: number }} info
 * @property {() => void} dispose Take everything off the scene and renderer and give back what was there.
 */

const TONE = { neutral: NeutralToneMapping, aces: ACESFilmicToneMapping, agx: AgXToneMapping, none: NoToneMapping };
/** Lowest elevation the sun LIGHT takes (the visible disc keeps the true one): dusk shadows stay readable, not 50 m long. */
const MIN_LIGHT_ELEVATION = 15;
/** The largest half-width of a camera-following shadow (m): beyond it the shadow covers the area around the look point only. */
const MAX_FOLLOW_HALF = 150;
/** A following shadow's half-width in steps of 1.5x from 5 m (5, 7.5, 11.25 ...), capped: a dolly does not crawl the edges. @param {number} h */
const followHalf = (h) => Math.min(MAX_FOLLOW_HALF, 5 * 1.5 ** Math.max(0, Math.ceil(Math.log(Math.max(5, h) / 5) / Math.log(1.5) - 1e-9)));

const NOISE = /* glsl */ `
float aaHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float aaNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(aaHash(i), aaHash(i + vec2(1.0, 0.0)), u.x), mix(aaHash(i + vec2(0.0, 1.0)), aaHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float aaFbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < OCTAVES; i++) { s += a * aaNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
  return s / (1.0 - pow(0.5, float(OCTAVES)));
}`;

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 c = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position = vec4(c.xy, c.w * 0.99999, c.w);   // at the far plane, never clipped by the near plane
}`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunCos; uniform float uSunDisc; uniform float uSunGlow;
uniform float uTime; uniform float uCoverage; uniform vec3 uCloudColor; uniform vec3 uCloudShade; uniform float uCloudOpacity;
uniform float uCloudSpeed; uniform float uCloudScale; uniform float uCloudsOn; uniform float uStars;
varying vec3 vDir;
${NOISE}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h >= 0.0 ? mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(uHorizon, uGround, smoothstep(0.0, 0.22, -h));
  float cs = max(dot(d, uSunDir), 0.0);
  float above = smoothstep(-0.06, 0.02, uSunDir.y);
  col += uSunColor * uSunGlow * above * (0.22 * pow(cs, 5.0) + 0.5 * pow(cs, 48.0)) * (1.0 - 0.5 * smoothstep(0.0, 0.6, h));
  if (uStars > 0.0 && h > 0.0) {
    vec2 sp = vec2(atan(d.z, d.x), asin(h)) * 180.0;
    float st = smoothstep(0.9965, 1.0, aaHash(floor(sp)));
    col += vec3(st * uStars * smoothstep(0.0, 0.25, h) * 1.6);
  }
  float disc = uSunDisc * smoothstep(uSunCos - 0.00012, uSunCos + 0.00004, cs) * step(-0.01, h);
  col = mix(col, uSunColor * 18.0, disc);
  if (uCloudsOn > 0.5 && h > 0.0) {
    vec2 base = d.xz / (h + 0.12) * 0.6 * uCloudScale;
    float t = mix(0.78, 0.18, uCoverage);
    float cover = 0.0; float lit = 0.0;
    for (int i = 0; i < LAYERS; i++) {
      float fi = float(i);
      vec2 wind = vec2(1.0, 0.35 - 0.3 * fi) * uTime * uCloudSpeed * 0.0012 * (1.0 + 0.35 * fi);
      vec2 p = base * (1.0 + 0.85 * fi) + wind + fi * 17.3;
      float n = aaFbm(p);
      float c = smoothstep(t, t + 0.22, n) * (1.0 - 0.25 * fi);
      float n2 = aaFbm(p + uSunDir.xz * 0.09);
      lit = max(lit, c * clamp(0.6 + (n - n2) * 5.0, 0.0, 1.0));
      cover = max(cover, c);
    }
    cover *= smoothstep(0.0, 0.18, h) * uCloudOpacity;
    vec3 cc = mix(uCloudShade, uCloudColor, clamp(lit / max(cover, 1e-3), 0.0, 1.0));
    cc += uSunColor * above * 0.45 * pow(cs, 10.0);
    col = mix(col, cc, clamp(cover, 0.0, 1.0));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const SEA_VERTEX = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SEA_FRAGMENT = /* glsl */ `
uniform vec3 uColor; uniform vec3 uShade; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor;
uniform float uTime; uniform float uSpeed; uniform float uScale; uniform float uCoverage; uniform float uFade; uniform float uRadius; uniform vec3 uCentre;
varying vec3 vWorld;
${NOISE}
void main() {
  vec2 p = vWorld.xz * 0.012 * uScale + vec2(1.0, 0.4) * uTime * uSpeed * 0.012;
  float n = aaFbm(p);
  float n2 = aaFbm(p * 2.7 + 3.1);
  float b = clamp(n * 0.7 + n2 * 0.3, 0.0, 1.0);
  float c = smoothstep(0.62 - 0.5 * uCoverage, 0.95 - 0.4 * uCoverage, b);
  float lit = clamp(0.55 + (b - aaFbm(p + uSunDir.xz * 0.05)) * 4.0, 0.0, 1.0);
  vec3 col = mix(uShade, uColor, mix(0.12, 1.0, c * (0.35 + 0.65 * lit)));
  col += uSunColor * 0.18 * lit * smoothstep(-0.05, 0.3, uSunDir.y);
  float dist = length(vWorld - cameraPosition);
  col = mix(col, uHorizon, 1.0 - exp(-dist * uFade));
  float r = length(vWorld.xz - uCentre.xz) / uRadius;
  float alpha = mix(0.82, 0.97, c) * (1.0 - smoothstep(0.55, 1.0, r));
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// haze: three's FogExp2 (USE_FOG, FOG_EXP2, fogColor, fogDensity) extended with a start distance, height falloff and sun glow
const HAZE_PARS_VERTEX = '#include <fog_pars_vertex>\n#ifdef USE_FOG\nvarying vec3 vAaHazeRel;\n#endif';
const HAZE_VERTEX = '#include <fog_vertex>\n#ifdef USE_FOG\nvAaHazeRel = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;\n#endif';
const HAZE_PARS_FRAGMENT = '#include <fog_pars_fragment>\n#ifdef USE_FOG\nvarying vec3 vAaHazeRel;\nuniform float uAaHazeStart; uniform float uAaHazeBase; uniform float uAaHazeFalloff;\nuniform vec3 uAaHazeSunDir; uniform vec3 uAaHazeSunColor; uniform float uAaHazeScatter;\n#endif';
const HAZE_FRAGMENT = /* glsl */ `#ifdef USE_FOG
  {
    float hzLen = length(vAaHazeRel);
    float hzDist = max(hzLen - uAaHazeStart, 0.0);
    float hzK = uAaHazeFalloff;
    float hzA = hzK > 0.0 ? min(exp(-hzK * (cameraPosition.y - uAaHazeBase)), 4.0) : 1.0;
    float hzDy = vAaHazeRel.y;
    float hzAvg = abs(hzK * hzDy) > 1e-3 ? hzA * (1.0 - exp(-hzK * hzDy)) / (hzK * hzDy) : hzA;
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity * hzDist * hzAvg);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    vec3 hzDir = vAaHazeRel / max(hzLen, 1e-4);
    float hzSun = uAaHazeScatter * pow(max(dot(hzDir, uAaHazeSunDir), 0.0), 8.0);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(fogColor, uAaHazeSunColor, clamp(hzSun, 0.0, 1.0)), clamp(fogFactor, 0.0, 1.0));
  }
#endif`;

// Z3 (limit P4): a lamp right at the camera covers a large part of the frame, and its fixture stands a few centimetres
// from its own light: hundreds of times white over a big area, which the bloom turns into a flare over half the picture.
// The light leaving an emissive fragment near the camera is held at a cap just over the bloom threshold (still a lit lamp
// with a small glow); from 2.5 m to 12 m it eases back to the full value, so far lamps bloom as before. Surfaces that do
// not emit (a sunlit wall) are untouched. near_cap sets the cap in thresholds (default 1.15; 0 = off, the old behaviour).
const NEAR_CAP_PARS = '#include <common>\nuniform float uAaEmCap;';
const NEAR_CAP = /* glsl */ `#if defined( USE_FOG ) && ( defined( STANDARD ) || defined( PHONG ) || defined( LAMBERT ) || defined( TOON ) )
  if (uAaEmCap > 0.0 && max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b)) > 0.0) {
    float ncL = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
    float ncC = mix(min(uAaEmCap, ncL), ncL, smoothstep(2.5, 12.0, length(vAaHazeRel)));
    outgoingLight *= ncC / max(ncL, 1e-4);
  }
#endif
#include <opaque_fragment>`;

/**
 * The haze as GLSL, for your own ShaderMaterial (built-in materials get it automatically): put parsVertex / parsFragment
 * with your declarations, vertex after mvPosition is computed, fragment at the end of main(); define USE_FOG and FOG_EXP2,
 * declare fogColor / fogDensity (or set fog: true) and share env.hazeUniforms. Node materials: envhaze.js.
 */
export const HAZE_CHUNKS = Object.freeze({ parsVertex: HAZE_PARS_VERTEX, vertex: HAZE_VERTEX, parsFragment: HAZE_PARS_FRAGMENT, fragment: HAZE_FRAGMENT });

/** Materials this module patched: material -> how to undo it. @type {WeakMap<object, { own: boolean, prev: any, ownKey: boolean, prevKey: any, env: object }>} */
const patched = new WeakMap();

/**
 * The studio panels the IBL sees (params.softbox): a large softbox above toward the key light (the sun), a long strip on
 * each side and a low kicker opposite the key. Linear colours above 1 (the PMREM targets are half float). None at
 * intensity 0. The caller adds them to the PMREM scene and disposes them.
 * @param {EnvParams} p @returns {Mesh[]}
 */
function softboxes(p) {
  const k = (p.softbox?.intensity ?? 0) * lightBalance(p).softbox;
  const strip = Math.max(0, /** @type {any} */ (p.softbox)?.strip ?? 0);
  if (!(k > 0) && !(strip > 0)) return [];
  const base = new Color().set(p.softbox.color);
  // [azimuth offset from the key, elevation, width, height, strength]
  const layout = k > 0 ? [[0, 62, 0.9, 0.55, 1], [-95, 18, 0.16, 0.8, 0.55], [95, 18, 0.16, 0.8, 0.55], [180, 6, 1.1, 0.12, 0.3]] : [];
  // X9: softbox.strip = long thin bright strips a glossy bevel reflects as a streak: one high across the key side, one
  // lower on the far side (strength = strip / k so the strip's own value is `strip` x the colour)
  if (strip > 0) { const kk = k > 0 ? k : 1; layout.push([20, 40, 1.7, 0.05, strip / kk], [200, 22, 1.5, 0.04, (strip * 0.6) / kk]); }
  // RL1: softbox.panels adds that many smaller panels around the dome (golden-angle azimuths, a fixed elevation and
  // strength pattern): flat facets facing different ways then reflect different values. 0 / absent = the four above only.
  const n = Math.max(0, Math.min(24, Math.round(p.softbox?.panels ?? 0)));
  for (let i = 0; i < n; i++) {
    const h = (i * 0.6180339887) % 1, g = (i * 0.7548776662 + 0.31) % 1;
    layout.push([(i * 137.508) % 360, 8 + 70 * g, 0.12 + 0.3 * h, 0.08 + 0.25 * (1 - h), 0.2 + 0.8 * ((i * 0.5698402910 + 0.17) % 1)]);
  }
  return layout.map(([da, el, w, h, f]) => {
    const mat = new MeshBasicMaterial({ color: base.clone().multiplyScalar((k > 0 ? k : 1) * f), side: DoubleSide, toneMapped: false, depthTest: false, depthWrite: false });
    const mesh = new Mesh(new PlaneGeometry(w, h), mat);
    const v = sunVector(p.sun.azimuth + da, el);
    mesh.position.set(v.x * 0.8, v.y * 0.8, v.z * 0.8);
    mesh.lookAt(0, 0, 0);
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    mesh.updateMatrixWorld();
    return mesh;
  });
}

/** Merge override objects one level deep. @param {Record<string, any>} a @param {Record<string, any>} b */
const mergeOver = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = v && typeof v === 'object' && !Array.isArray(v) && o[k] && typeof o[k] === 'object' ? { ...o[k], ...v } : v; return o; };
/** @param {any} o */
const asArray = (o) => /** @type {any[]} */ ([]).concat(o);
/** @param {number} deg */
const rad = (deg) => (deg * Math.PI) / 180;
/** sRGB hex string -> linear Color. @param {string} hex @param {Color} [out] */
const col = (hex, out = new Color()) => out.set(hex);

/**
 * Create an environment. Nothing touches a scene or renderer until apply().
 * @param {string | Record<string, any>} [input] A preset name (noon, golden_hour, pink_dusk, night, overcast), or
 *   { preset?, time?, ...overrides } (see resolveEnvironment). Default 'noon'.
 * @param {EnvironmentOptions} [opts]
 * @returns {Environment}
 */
export function createEnvironment(input = 'noon', opts = {}) {
  const tierName = /** @type {EnvTier} */ (opts.tier ?? 'medium');
  const tier = envTier(tierName);
  let params = resolveEnvironment(input);
  /** The overrides given on top of the preset or the hour: set({time}) keeps them. @type {Record<string, any>} */
  let userOver = (() => { if (typeof input !== 'object' || !input) return {}; const { preset: _p, time: _t, name: _n, ...o } = input; return o; })();
  let time = opts.time ?? 0;
  const iblInterval = Math.max(0, opts.iblInterval ?? 1);
  /** Cloud layers: the params' count, capped by the tier (0 = none). */
  const layersOf = (/** @type {EnvParams} */ p) => Math.max(0, Math.min(Math.round(p.clouds.layers), tier.cloudLayers, 3));
  const defines = { OCTAVES: tier.octaves, LAYERS: Math.max(1, layersOf(params)) };

  const skyUniforms = {
    uZenith: { value: new Color() }, uHorizon: { value: new Color() }, uGround: { value: new Color() },
    uSunDir: { value: new Vector3(0, 1, 0) }, uSunColor: { value: new Color() }, uSunCos: { value: 1 }, uSunDisc: { value: 1 }, uSunGlow: { value: 0 },
    uTime: { value: 0 }, uCoverage: { value: 0 }, uCloudColor: { value: new Color() }, uCloudShade: { value: new Color() }, uCloudOpacity: { value: 1 },
    uCloudSpeed: { value: 0 }, uCloudScale: { value: 1 }, uCloudsOn: { value: 1 }, uStars: { value: 0 },
  };
  const skyMaterial = new ShaderMaterial({ name: 'agent-art sky', uniforms: skyUniforms, vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT, defines, side: BackSide, depthWrite: false, depthTest: false, fog: false });
  const skyGeometry = new SphereGeometry(1, 48, 24);
  const sky = new Mesh(skyGeometry, skyMaterial);
  sky.name = 'env_sky'; sky.frustumCulled = false; sky.renderOrder = -1e9; sky.userData.helper = true;

  const seaUniforms = {
    uColor: { value: new Color() }, uShade: { value: new Color() }, uHorizon: { value: new Color() }, uSunDir: skyUniforms.uSunDir, uSunColor: skyUniforms.uSunColor,
    uTime: skyUniforms.uTime, uSpeed: { value: 0 }, uScale: { value: 1 }, uCoverage: { value: 0.7 }, uFade: { value: 0.001 }, uRadius: { value: 2500 }, uCentre: { value: new Vector3() },
  };
  const seaMaterial = new ShaderMaterial({ name: 'agent-art cloud sea', uniforms: seaUniforms, vertexShader: SEA_VERTEX, fragmentShader: SEA_FRAGMENT, defines: { OCTAVES: tier.octaves }, transparent: true, depthWrite: false, fog: false });
  const seaGeometry = new CircleGeometry(1, 96);
  seaGeometry.rotateX(-Math.PI / 2);
  const cloudSea = new Mesh(seaGeometry, seaMaterial);
  cloudSea.name = 'env_cloud_sea'; cloudSea.frustumCulled = false; cloudSea.renderOrder = -1; cloudSea.userData.helper = true;

  const sun = new DirectionalLight(0xffffff, 1);
  sun.name = 'env_sun';
  const fill = new HemisphereLight(0xffffff, 0x444444, 1);
  fill.name = 'env_fill';
  const rim = new DirectionalLight(0xffffff, 0);
  rim.name = 'env_rim';
  rim.visible = false;
  const fog = new FogExp2(0xffffff, 0.003);
  const group = new Group();
  group.name = 'agent-art environment';
  group.userData.helper = true;
  group.add(sky, cloudSea, sun, sun.target, fill, rim, rim.target);

  const hazeUniforms = {
    uAaHazeStart: { value: 0 }, uAaHazeBase: { value: 0 }, uAaHazeFalloff: { value: 0 },
    uAaHazeSunDir: skyUniforms.uSunDir, uAaHazeSunColor: { value: new Color() }, uAaHazeScatter: { value: 0 },
    uAaEmCap: { value: 0 },
  };
  /** Y4: the shadow tint every tracked material reads (black = none). */
  const shadowU = shadowUniforms();

  /** @type {Mesh | null} */ let customClouds = null;
  /** @type {Box3 | null} */ let fitBox = null;
  /** @type {import('three').Camera | null} */ let lastCamera = null;
  /** @type {Scene | null} */ let scene = null;
  /** @type {import('three').WebGLRenderer | null} */ let renderer = null;
  /** @type {{ fog: any, environment: any, environmentIntensity: number, toneMapping: import('three').ToneMapping, exposure: number, shadows: boolean, shadowType: import('three').ShadowMapType } | null} */
  let saved = null;
  /** @type {import('three').WebGLRenderTarget | null} */ let envRT = null;
  let envDirty = true, dead = false, showSky = true, showSea = true, pmremBuilds = 0;
  /** What the softboxes in the IBL were built from. @type {string | null} */ let softboxSig = null;
  /** X9: the contrast multipliers of the current params (lightBalance). */ let bal = lightBalance({ ...params, contrast: 1 });
  /** @type {() => void} */ let unsubscribe = () => {};
  /** Materials patched for haze by this environment. @type {Set<import('three').Material>} */
  const hazed = new Set();
  /** emissiveIntensity before the boost. @type {Map<any, number>} */
  const boosted = new Map();
  /** Meshes whose shadow flags were changed. @type {Map<Mesh, { cast: boolean, receive: boolean }>} */
  const flagged = new Map();
  /** @type {{ fx: import('./postfx.js').PostFX, pass: any, composer: any }[]} */
  const blooms = [];

  // the sea and the sky follow whatever camera draws them. The sky's shader ignores its transform; the transform only keeps
  // the dome around the camera for passes that draw the scene with an override material (GTAO's normal and depth pass): seen
  // from inside, a front-side override draws nothing, so the sky never reaches the AO buffers.
  sky.onBeforeRender = (_r, _s, cam) => {
    const far = /** @type {any} */ (cam).far;
    sky.position.copy(cam.position);
    sky.scale.setScalar(far ? far * 0.9 : 1);
    sky.updateMatrixWorld();
  };
  cloudSea.onBeforeRender = (_r, _s, cam) => {
    const R = Math.max(50, Math.min(params.cloud_sea.radius, /** @type {any} */ (cam).far ? /** @type {any} */ (cam).far * 0.95 : params.cloud_sea.radius));
    cloudSea.scale.set(R, 1, R);
    cloudSea.position.set(cam.position.x, params.cloud_sea.height, cam.position.z);
    cloudSea.updateMatrixWorld();
    seaUniforms.uRadius.value = R;
    seaUniforms.uCentre.value.copy(cloudSea.position);
  };

  // scratch objects: refresh() and placeShadow() run every frame of a day cycle or a moving camera and allocate nothing
  const V = { dir: new Vector3(), centre: new Vector3(), fwd: new Vector3(), eye: new Vector3(), size: new Vector3(), up: new Vector3(), lx: new Vector3(), ly: new Vector3(), snapped: new Vector3() };
  const C = { a: new Color(), b: new Color() };
  /** What the IBL was last built from: zenith, horizon, ground (linear rgb) and the sun direction. */
  const iblSig = new Float32Array(12);
  let iblAge = Infinity;
  /** The sky's signature now, compared with the one the IBL was built from: true when it moved past the threshold. */
  const skyMoved = () => {
    const u = skyUniforms, now = [u.uZenith.value, u.uHorizon.value, u.uGround.value].flatMap((c) => [c.r, c.g, c.b]).concat(u.uSunDir.value.toArray());
    let d = 0;
    for (let i = 0; i < 12; i++) d = Math.max(d, Math.abs(now[i] - iblSig[i]));
    return d > 0.02;
  };
  const markIbl = () => { const u = skyUniforms; iblSig.set([u.uZenith.value, u.uHorizon.value, u.uGround.value].flatMap((c) => [c.r, c.g, c.b]).concat(u.uSunDir.value.toArray())); };

  /** Push params into uniforms, lights and fog (and the renderer's exposure, the IBL strength, the emissive boost once applied). */
  const refresh = () => {
    const p = params, sv = sunVector(p.sun.azimuth, p.sun.elevation);
    const dir = V.dir.set(sv.x, sv.y, sv.z).normalize();
    const nl = Math.max(1, layersOf(p));
    if (defines.LAYERS !== nl) { defines.LAYERS = nl; skyMaterial.needsUpdate = true; }
    col(p.sky.zenith, skyUniforms.uZenith.value);
    col(p.sky.horizon, skyUniforms.uHorizon.value);
    col(p.sky.ground, skyUniforms.uGround.value);
    if (p.cloud_sea.on) skyUniforms.uGround.value.lerp(col(p.cloud_sea.shade, C.a).lerp(col(p.cloud_sea.color, C.b), 0.5), 0.6);   // below the horizon the sea continues
    skyUniforms.uSunDir.value.copy(dir);
    col(p.sun.color, skyUniforms.uSunColor.value);
    skyUniforms.uSunCos.value = Math.cos(rad(Math.max(0.01, p.sun.size) / 2));
    skyUniforms.uSunDisc.value = p.sun.size > 0 ? 1 : 0;
    skyUniforms.uSunGlow.value = p.sun.glow;
    skyUniforms.uCoverage.value = p.clouds.coverage;
    col(p.clouds.color, skyUniforms.uCloudColor.value);
    col(p.clouds.shade, skyUniforms.uCloudShade.value);
    skyUniforms.uCloudOpacity.value = p.clouds.opacity;
    skyUniforms.uCloudSpeed.value = p.clouds.speed;
    skyUniforms.uCloudScale.value = p.clouds.scale;
    skyUniforms.uCloudsOn.value = customClouds || p.clouds.coverage <= 0 || layersOf(p) <= 0 ? 0 : 1;
    skyUniforms.uStars.value = p.stars;
    skyUniforms.uTime.value = time;
    // the cloud sea
    col(p.cloud_sea.color, seaUniforms.uColor.value);
    col(p.cloud_sea.shade, seaUniforms.uShade.value);
    col(p.haze.color, seaUniforms.uHorizon.value).lerp(col(p.sky.horizon, C.a), 0.5);
    seaUniforms.uSpeed.value = p.cloud_sea.speed;
    seaUniforms.uScale.value = p.cloud_sea.scale;
    seaUniforms.uCoverage.value = p.cloud_sea.coverage;
    seaUniforms.uFade.value = Math.max(0.0002, p.haze.density * 0.3);
    cloudSea.visible = showSea && p.cloud_sea.on;
    sky.visible = showSky;
    // lights: the light never goes below MIN_LIGHT_ELEVATION (the disc does)
    sun.color.set(p.sun.color);
    const fade = Math.max(0, Math.min(1, (p.sun.elevation + 4) / 8));   // the light fades in from 4 degrees below the horizon to 4 above
    bal = lightBalance(p);   // X9: contrast (key : fill); all 1 when contrast is 1 or absent
    sun.intensity = p.sun.intensity * bal.sun * fade * fade * (3 - 2 * fade);
    fill.color.set(p.ambient.sky);
    fill.groundColor.set(p.ambient.ground);
    fill.intensity = p.ambient.intensity * bal.ambient;
    // rim: a direction only (no shadow), hidden at 0 so the time-of-day presets render exactly as before
    const rv = sunVector(p.rim.azimuth, p.rim.elevation);
    rim.color.set(p.rim.color);
    rim.intensity = p.rim.intensity * bal.rim;
    rim.visible = p.rim.intensity > 0;
    rim.position.set(rv.x * 100, rv.y * 100, rv.z * 100);
    rim.target.position.set(0, 0, 0);
    rim.updateMatrixWorld(); rim.target.updateMatrixWorld();
    // the softboxes live in the IBL: a change re-filters it on the next apply()
    const sb = `${p.softbox.intensity}|${p.softbox.color}|${p.sun.azimuth}|${p.sun.elevation}|${p.softbox.panels ?? 0}|${bal.softbox}|${/** @type {any} */ (p.softbox).strip ?? 0}`;
    if (sb !== softboxSig) { if (softboxSig !== null) envDirty = true; softboxSig = sb; }
    // haze
    fog.color.set(p.haze.color);
    fog.density = p.haze.density;
    hazeUniforms.uAaHazeStart.value = p.haze.start;
    hazeUniforms.uAaHazeBase.value = p.haze.height;
    hazeUniforms.uAaHazeFalloff.value = p.haze.falloff;
    col(p.sun.color, hazeUniforms.uAaHazeSunColor.value);
    hazeUniforms.uAaHazeScatter.value = p.haze.scatter * Math.max(0, Math.min(1, (p.sun.elevation + 4) / 3));   // fades out as the sun sets (no step)
    nodeHaze.start = p.haze.start; nodeHaze.base = p.haze.height; nodeHaze.falloff = p.haze.falloff; nodeHaze.scatter = hazeUniforms.uAaHazeScatter.value;
    hazeUniforms.uAaEmCap.value = p.bloom.strength > 0 ? Math.max(0, Number(/** @type {any} */ (p).near_cap ?? 1.15)) * Math.max(p.bloom.threshold, 0.5) : 0;   // Z3 (P4)
    for (const b of blooms) if (b.pass) setBloom(b.pass);
    if (renderer) { renderer.toneMapping = TONE[params.tone] ?? NeutralToneMapping; renderer.toneMappingExposure = params.exposure; }
    if (scene && envRT && scene.environment === envRT.texture) scene.environmentIntensity = params.ibl * bal.ibl;
    for (const [m, v] of boosted) m.emissiveIntensity = v * params.emissive;
    shadowU.uAaShadowTint.value.set(/** @type {any} */ (p.shadow).tint ?? '#000000');   // Y4: shadow.tint
    shadowU.uAaIblDiffuse.value = Math.max(0, Number(/** @type {any} */ (p).ibl_diffuse ?? 1));   // Y4: ibl_diffuse
    placeShadow();
  };
  /** The haze terms for node materials (envhaze.js reads them by reference, every frame). */
  const nodeHaze = { start: 0, base: 0, falloff: 0, scatter: 0, sunDir: skyUniforms.uSunDir.value, sunColor: hazeUniforms.uAaHazeSunColor.value };

  /** @param {any} pass */
  const setBloom = (pass) => { pass.strength = params.bloom.strength; pass.radius = params.bloom.radius; pass.threshold = params.bloom.threshold; };

  /** Sun light position and shadow camera: fitted bounds, or the camera's surroundings, snapped to whole shadow texels. */
  function placeShadow() {
    const p = params;
    const el = Math.max(MIN_LIGHT_ELEVATION, p.sun.elevation), sv = sunVector(p.sun.azimuth, el);
    const dir = V.dir.set(sv.x, sv.y, sv.z).normalize();
    const want = p.shadow.on && sun.intensity > 0;
    const size = tier.shadowMapSize;
    sun.castShadow = want;
    if (sun.shadow.mapSize.x !== size) { sun.shadow.map?.dispose(); sun.shadow.map = null; sun.shadow.mapSize.set(size, size); }
    const centre = V.centre.set(0, 0, 0);
    let half, reach = 0;   // reach: extra depth so the shadow camera spans from above the camera down to the ground
    let softK = 1;
    if (fitBox && !fitBox.isEmpty()) {
      fitBox.getCenter(centre);
      // Y4: a small model gets a shadow map its own size (it used to be 2 m across at least: a 0.5 m prop's shadow edge
      // was a staircase of 2 px texels in a full-size frame). The softness keeps its width in metres down to a quarter.
      half = Math.max(0.05, fitBox.getSize(V.size).length() / 2);
      softK = Math.min(4, Math.max(1, 1 / half));
    } else {
      half = followHalf(p.shadow.distance / 2);
      if (lastCamera) {
        // follow the camera: looking down, centre on where the view ray meets the ground (y = 0), the area growing with
        // that distance in steps (powers of 1.5, so the texel grid holds on a dolly) up to MAX_FOLLOW_HALF; looking level or
        // up, centre on the camera's own ground footprint a little ahead. The depth range always reaches the ground.
        const fwd = lastCamera.getWorldDirection(V.fwd), eye = lastCamera.getWorldPosition(V.eye);
        if (fwd.y < -0.05) {
          const t = Math.max(0, -eye.y / fwd.y);
          centre.copy(eye).addScaledVector(fwd, t);
          half = followHalf(Math.max(p.shadow.distance / 2, t * 0.6));
        } else {
          fwd.y = 0;
          if (fwd.lengthSq() > 1e-6) fwd.normalize();
          // a person's eye level stands on its own floor (1.7 m below); a high camera's footprint is the ground
          centre.set(eye.x, eye.y <= half ? eye.y - 1.7 : 0, eye.z).addScaledVector(fwd, half * 0.6);
        }
        reach = Math.abs(eye.y - centre.y);
      }
    }
    // snap the centre to whole texels in light space: the shadow does not shimmer as the camera moves
    const texel = (2 * half) / size;
    const up = Math.abs(dir.y) > 0.99 ? V.up.set(1, 0, 0) : V.up.set(0, 1, 0);
    const lx = V.lx.crossVectors(up, dir).normalize(), ly = V.ly.crossVectors(dir, lx);
    const u = Math.round(centre.dot(lx) / texel) * texel, v = Math.round(centre.dot(ly) / texel) * texel, w = centre.dot(dir);
    const snapped = V.snapped.set(0, 0, 0).addScaledVector(lx, u).addScaledVector(ly, v).addScaledVector(dir, w);
    const pad = Math.min(20, Math.max(1, half * 4));   // Y4: was 20 m for every size (a depth bias of millimetres under a small prop)
    const back = half * 2 + pad + reach / Math.max(0.2, dir.y);   // from the light to the centre, covering everything up to the camera's height
    sun.target.position.copy(snapped);
    sun.position.copy(snapped).addScaledVector(dir, back);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    const cam = sun.shadow.camera;
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.near = Math.min(0.5, pad * 0.1); cam.far = back + half * 2 + pad;
    cam.updateProjectionMatrix();
    // bias sized to the texel: low-poly faces at grazing angles do not acne, contact shadows stay attached
    sun.shadow.normalBias = texel * 1.25;
    sun.shadow.bias = -0.00008;
    sun.shadow.radius = p.shadow.softness * softK;
    sun.shadow.intensity = Math.max(0, Math.min(1, p.shadow.strength ?? 1));   // X9: shadow.strength
  }

  /** The IBL: the same sky (no disc, no clouds) pre-filtered with PMREM on this renderer. */
  const ensureEnvMap = () => {
    if (!renderer || (!envDirty && envRT)) return envRT?.texture ?? null;
    markIbl(); iblAge = 0; pmremBuilds++;
    envRT?.dispose(); envRT = null;
    const s = new Scene();
    const m = skyMaterial.clone();
    m.uniforms = { ...skyMaterial.uniforms, uSunDisc: { value: 0 }, uCloudsOn: { value: 0 }, uStars: { value: 0 } };
    const dome = new Mesh(skyGeometry, m);
    dome.frustumCulled = false;
    dome.renderOrder = -1;
    s.add(dome);
    const boxes = softboxes(params);
    for (const b of boxes) s.add(b);
    try {
      const pm = new PMREMGenerator(renderer);
      envRT = pm.fromScene(s, 0.04);
      pm.dispose();
    } catch { envRT = null; }
    m.dispose();
    for (const b of boxes) { b.geometry.dispose(); /** @type {MeshBasicMaterial} */ (b.material).dispose(); }
    envDirty = false;
    return envRT?.texture ?? null;
  };

  /** @param {import('three').Material} m */
  const patchHaze = (m) => {
    const mm = /** @type {any} */ (m);
    if (patched.has(m) || !mm.fog || mm.isShaderMaterial || mm.isNodeMaterial) return;
    const own = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile'), ownKey = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey');
    const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
    patched.set(m, { own, prev, ownKey, prevKey, env: api });
    /** @param {any} shader @param {any} r */
    m.onBeforeCompile = function (shader, r) {
      prev.call(this, shader, r);
      patchShadow(shader, shadowU);   // Y4: 16-tap soft shadows and the shadow tint
      Object.assign(shader.uniforms, hazeUniforms);
      shader.vertexShader = shader.vertexShader.replace('#include <fog_pars_vertex>', HAZE_PARS_VERTEX).replace('#include <fog_vertex>', HAZE_VERTEX);
      shader.fragmentShader = shader.fragmentShader.replace('#include <fog_pars_fragment>', HAZE_PARS_FRAGMENT).replace('#include <fog_fragment>', HAZE_FRAGMENT)
        .replace('#include <common>', NEAR_CAP_PARS).replace('#include <opaque_fragment>', NEAR_CAP);
    };
    m.customProgramCacheKey = function () { return `${prevKey.call(this)}|agent-art-haze|shadow16|emnear`; };
    m.needsUpdate = true;
    hazed.add(m);
  };
  /** @param {import('three').Material} m */
  const unpatchHaze = (m) => {
    const p = patched.get(m);
    if (!p || p.env !== api) return;
    const mm = /** @type {any} */ (m);
    if (p.own) m.onBeforeCompile = p.prev; else delete mm.onBeforeCompile;
    if (p.ownKey) m.customProgramCacheKey = p.prevKey; else delete mm.customProgramCacheKey;
    patched.delete(m);
    m.needsUpdate = true;
  };
  /** @param {any} m */
  const boost = (m) => {
    if (!m.emissive || !(m.emissive.r + m.emissive.g + m.emissive.b > 0 || m.emissiveMap)) return;
    if (!boosted.has(m)) boosted.set(m, m.emissiveIntensity ?? 1);
    m.emissiveIntensity = /** @type {number} */ (boosted.get(m)) * params.emissive;
  };
  /** @param {import('three').Object3D} root */
  const track = (root) => {
    root.traverse((o) => {
      const mesh = /** @type {Mesh} */ (o);
      if (!mesh.isMesh || o.userData.helper || group === o || o.parent === group) return;
      for (const m of asArray(mesh.material)) { patchHaze(m); boost(m); }
    });
  };
  /** @param {import('three').Object3D[]} roots */
  const setCasters = (roots) => {
    for (const root of roots) root.traverse((o) => {
      const m = /** @type {Mesh} */ (o);
      if (!m.isMesh || o.userData.helper) return;
      if (!flagged.has(m)) flagged.set(m, { cast: m.castShadow, receive: m.receiveShadow });
      const receiveBefore = m.receiveShadow;
      m.castShadow = !asArray(m.material).some((x) => x.transparent);
      m.receiveShadow = true;
      if (m.receiveShadow !== receiveBefore) for (const x of asArray(m.material)) x.needsUpdate = true;
    });
  };

  /** @type {Environment} */
  const api = {
    get params() { return params; },
    tier: tierName, group, sky, cloudSea, sun, rim, fill, fog,
    apply(sc, r, camera, o = {}) {
      if (dead) return;
      if (scene && scene !== sc) throw new Error('createEnvironment: this environment is applied to another scene; dispose() it or create one per scene');
      if (!scene) {
        scene = sc; renderer = r;
        saved = { fog: sc.fog, environment: sc.environment, environmentIntensity: sc.environmentIntensity, toneMapping: r.toneMapping, exposure: r.toneMappingExposure, shadows: r.shadowMap.enabled, shadowType: r.shadowMap.type };
        unsubscribe = onContextRestored(r, () => { envRT = null; envDirty = true; sun.shadow.map = null; });
        sc.add(group);
      }
      if (o.sky !== undefined) showSky = o.sky;
      if (o.cloudSea !== undefined) showSea = o.cloudSea;
      if (camera) lastCamera = camera;
      refresh();
      sc.fog = fog;
      const tex = ensureEnvMap();
      if (tex) { sc.environment = tex; sc.environmentIntensity = params.ibl * bal.ibl; }
      r.toneMapping = TONE[params.tone] ?? NeutralToneMapping;
      r.toneMappingExposure = params.exposure;
      const shadowsBefore = r.shadowMap.enabled;
      // Y4: another light of the scene that casts (a rig's spot or point key) keeps the shadow maps on when the sun is off
      let others = false;
      sc.traverse((x) => { const l = /** @type {any} */ (x); if (l.isLight && l !== sun && l.castShadow && l.visible) others = true; });
      r.shadowMap.enabled = saved?.shadows || (params.shadow.on && sun.castShadow) || others;
      r.shadowMap.type = PCFShadowMap;
      if (o.shadowCasters) setCasters(asArray(o.shadowCasters));
      track(sc);
      if (shadowsBefore !== r.shadowMap.enabled) sc.traverse((x) => { const m = /** @type {Mesh} */ (x); if (m.isMesh) for (const mat of asArray(m.material)) mat.needsUpdate = true; });
    },
    update(dt = 0, camera) {
      if (dead) return;
      time += dt;
      skyUniforms.uTime.value = time;
      if (camera) { lastCamera = camera; if (!fitBox) placeShadow(); }
      // a live day cycle: the sky lighting is re-filtered when the sky moved past the threshold, at most every iblInterval s
      iblAge += dt;
      if (scene && renderer && envRT && iblAge >= iblInterval && skyMoved()) { envDirty = true; const tex = ensureEnvMap(); if (tex) { scene.environment = tex; scene.environmentIntensity = params.ibl * bal.ibl; } }
      for (const b of blooms) if (b.composer !== b.fx.composer) { b.composer = b.fx.composer; b.pass = null; void attach(b); }   // PostFX rebuilt after a context restore
    },
    set(overrides) {
      if (dead) return;
      // cheap enough for every frame: uniforms, lights, fog, exposure and the emissive boost; no scene walk, no PMREM here
      // (update() re-filters the sky lighting on its own schedule; apply() patches newly added models)
      const { time: hour, ...rest } = overrides || {};
      if (hour !== undefined) {
        if (typeof hour !== 'number' || !Number.isFinite(hour)) throw new Error(`time must be an hour 0-24, got ${JSON.stringify(hour)}`);
        params = applyOverrides(resolveEnvironment({ time: hour }), userOver);
      }
      params = applyOverrides(params, rest);
      userOver = mergeOver(userOver, rest);
      if (!envRT) envDirty = true;
      refresh();
      if (scene) cloudSea.visible = showSea && params.cloud_sea.on;
    },
    fit(b) {
      if (!b) fitBox = null;
      else fitBox = /** @type {Box3} */ (b).isBox3 ? /** @type {Box3} */ (b).clone() : new Box3().setFromObject(/** @type {import('three').Object3D} */ (b));
      placeShadow();
    },
    async attachBloom(fx) {
      if (dead || !tier.bloom || !(params.bloom.strength > 0)) return null;
      const had = blooms.find((x) => x.fx === fx);
      if (had) return had.pass ?? attach(had);   // idempotent: one bloom pass per PostFX
      const b = { fx, pass: null, composer: fx.composer };
      blooms.push(b);
      return attach(b);
    },
    detachBloom(fx) {
      for (let i = blooms.length - 1; i >= 0; i--) {
        const b = blooms[i];
        if (b.fx !== fx) continue;
        if (b.pass) { if (b.composer.passes.includes(b.pass)) b.composer.removePass(b.pass); b.pass.dispose(); }
        blooms.splice(i, 1);
      }
    },
    setCloudLayer(mesh) {
      if (customClouds) group.remove(customClouds);
      customClouds = mesh;
      if (mesh) group.add(mesh);
      refresh();
    },
    track(root) { if (!dead) track(root); },
    get hazeTerms() { return nodeHaze; },
    get hazeUniforms() { return hazeUniforms; },
    untrack(root) {
      root.traverse((o) => {
        const mesh = /** @type {Mesh} */ (o);
        if (!mesh.isMesh) return;
        const f = flagged.get(mesh);
        if (f) { mesh.castShadow = f.cast; mesh.receiveShadow = f.receive; flagged.delete(mesh); }
        for (const m of asArray(mesh.material)) {
          if (hazed.has(m)) { unpatchHaze(m); hazed.delete(m); }
          if (boosted.has(m)) { m.emissiveIntensity = boosted.get(m); boosted.delete(m); }
        }
      });
    },
    info() {
      return {
        name: params.name, tier: tierName, shadows: sun.castShadow, shadowMapSize: tier.shadowMapSize, bloom: blooms.some((b) => b.pass), cloudLayers: skyUniforms.uCloudsOn.value ? layersOf(params) : 0, pmremBuilds,
        cloudSea: cloudSea.visible, haze: params.haze.density, emissive: params.emissive, patched: hazed.size,
      };
    },
    dispose() {
      if (dead) return;
      dead = true;
      unsubscribe();
      for (const m of hazed) unpatchHaze(m);
      hazed.clear();
      for (const [m, v] of boosted) m.emissiveIntensity = v;
      boosted.clear();
      for (const [m, f] of flagged) { m.castShadow = f.cast; m.receiveShadow = f.receive; }
      flagged.clear();
      for (const b of blooms) if (b.pass) { if (b.composer.passes.includes(b.pass)) b.composer.removePass(b.pass); b.pass.dispose(); }
      blooms.length = 0;
      if (scene && saved) {
        scene.remove(group);
        if (scene.fog === fog) scene.fog = saved.fog;
        if (envRT && scene.environment === envRT.texture) { scene.environment = saved.environment; scene.environmentIntensity = saved.environmentIntensity; }
      }
      if (renderer && saved) { renderer.toneMapping = saved.toneMapping; renderer.toneMappingExposure = saved.exposure; renderer.shadowMap.enabled = saved.shadows; renderer.shadowMap.type = saved.shadowType; }
      envRT?.dispose(); envRT = null;
      sun.shadow.map?.dispose(); sun.shadow.map = null;
      sun.dispose(); rim.dispose(); fill.dispose();
      skyGeometry.dispose(); skyMaterial.dispose(); seaGeometry.dispose(); seaMaterial.dispose();
      scene = null; renderer = null;
    },
  };

  /** Build the bloom pass for one PostFX and put it before its last pass (the OutputPass). @param {{ fx: import('./postfx.js').PostFX, pass: any, composer: any }} b */
  async function attach(b) {
    const { UnrealBloomPass } = await import('three/addons/postprocessing/UnrealBloomPass.js');
    if (dead) return null;
    const composer = b.fx.composer;
    const w = composer.renderTarget1.width, h = composer.renderTarget1.height;
    const pass = new UnrealBloomPass(new Vector2(w, h), params.bloom.strength, params.bloom.radius, params.bloom.threshold);
    // add the glow to the colour only: the alpha channel stays the scene's (transparent previews keep their background)
    pass.blendMaterial.blending = CustomBlending;
    pass.blendMaterial.blendSrc = OneFactor; pass.blendMaterial.blendDst = OneFactor;
    pass.blendMaterial.blendSrcAlpha = ZeroFactor; pass.blendMaterial.blendDstAlpha = OneFactor;
    setBloom(pass);
    composer.insertPass(pass, Math.max(0, composer.passes.length - 1));
    b.pass = pass; b.composer = composer;
    return pass;
  }

  refresh();
  return api;
}
