// @ts-check
// Camera look as post-processing (package F1): depth of field, light shafts from the sun, radial speed streaks, a
// vignette and a colour grade (lift / gamma / gain, saturation, contrast, temperature) on a PostFX ('./postfx.js').
// Everything is off unless asked, so a PostFX without it renders exactly as before. Bloom stays the environment's
// (env.attachBloom; tune it with the environment's bloom {strength, radius, threshold}).
//
// Optional and separate: import it from '@rusticstack/agent-art-three/grade'.
//   const fx = createPostFX({ renderer, scene, camera });
//   const grade = await attachGrade(fx, { grade: 'dusk', vignette: 0.4, dof: { focus: 8 }, shafts: 0.6 }, { scene, camera, sunDir: [0.4, 0.2, -0.9] });
//   loop: grade.update(camera); fx.render();
//   grade.detach();   // before fx.dispose()
// After a context restore the PostFX rebuilds its composer; the grade puts fresh passes on the new one by itself.
import { Color, Vector2, Vector3 } from 'three';
import { GRADE_NAMES, GRADE_PRESETS, resolvePost } from './fxsim.js';
import { onContextRestored } from './state.js';

export { GRADE_NAMES, GRADE_PRESETS, resolvePost };

const GradeShader = {
  name: 'AAGradeShader',
  uniforms: {
    tDiffuse: { value: null }, uLift: { value: new Vector3() }, uGamma: { value: new Vector3(1, 1, 1) }, uGain: { value: new Vector3(1, 1, 1) },
    uSat: { value: 1 }, uContrast: { value: 1 }, uTemp: { value: 0 }, uVignette: { value: 0 }, uVigColor: { value: new Color() },
    uShafts: { value: 0 }, uSun: { value: new Vector2(0.5, 0.5) }, uSunOn: { value: 0 }, uStreaks: { value: 0 }, uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse; uniform vec3 uLift; uniform vec3 uGamma; uniform vec3 uGain; uniform float uSat; uniform float uContrast;
uniform float uTemp; uniform float uVignette; uniform vec3 uVigColor; uniform float uShafts; uniform vec2 uSun; uniform float uSunOn;
uniform float uStreaks; uniform float uAspect; varying vec2 vUv;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec4 src = texture2D(tDiffuse, vUv);
  vec3 c = src.rgb;
  if (uStreaks > 0.0) {
    // speed lines: blur along the ray from the centre, stronger toward the edges
    vec2 d = vUv - 0.5; float k = uStreaks * 0.06 * smoothstep(0.1, 0.7, length(d * vec2(uAspect, 1.0)));
    vec3 acc = c; for (int i = 1; i <= 8; i++) acc += texture2D(tDiffuse, vUv - d * k * float(i) / 8.0).rgb;
    c = acc / 9.0;
  }
  if (uShafts > 0.0 && uSunOn > 0.5) {
    // light shafts: bright pixels smeared toward the sun's place on screen
    // only the brightest pixels (the sun, its glow, a lit sky) feed them; a per-pixel offset hides the sample steps
    vec2 d = (vUv - uSun) * 0.6 / 48.0; float j = fract(sin(dot(vUv, vec2(12.9898, 78.233))) * 43758.5453);
    vec2 p = vUv - d * j; float w = 1.0; vec3 acc = vec3(0.0);
    for (int i = 0; i < 48; i++) { p -= d; vec3 s = texture2D(tDiffuse, clamp(p, 0.0, 1.0)).rgb; acc += s * smoothstep(1.5, 3.0, luma(s)) * w; w *= 0.96; }
    c += acc / 48.0 * uShafts;
  }
  c = c * uGain + uLift * (1.0 - c);
  c = pow(max(c, 0.0), 1.0 / max(uGamma, vec3(0.01)));
  c += vec3(uTemp, uTemp * 0.2, -uTemp) * 0.08 * luma(c);
  c = mix(vec3(luma(c)), c, uSat);
  c = (c - 0.18) * uContrast + 0.18;
  if (uVignette > 0.0) { vec2 v = (vUv - 0.5) * vec2(uAspect, 1.0); c = mix(c, uVigColor, uVignette * smoothstep(0.35, 0.95, length(v))); }
  gl_FragColor = vec4(max(c, 0.0), src.a);
}`,
};

/**
 * @typedef {object} Grade
 * @property {(post: Record<string, any> | string) => void} set Change the settings (the depth-of-field pass is only made by attachGrade).
 * @property {(camera?: import('three').Camera) => void} update Place the sun on screen for the shafts (call when the camera moves).
 * @property {(metres: number) => void} setFocus
 * @property {ReturnType<typeof resolvePost>} params
 * @property {() => void} detach Take the passes off the PostFX and free them.
 */

/**
 * @param {import('./postfx.js').PostFX} fx
 * @param {Record<string, any> | string} post {grade, vignette, dof:{focus, aperture, max_blur}, shafts, streaks} (see resolvePost)
 * @param {{ scene?: import('three').Scene, camera?: import('three').Camera, sunDir?: number[] }} [opts] scene + camera are needed for dof; sunDir (towards the sun) for shafts.
 * @returns {Promise<Grade>}
 */
export async function attachGrade(fx, post, opts = {}) {
  let params = resolvePost(post) ?? resolvePost({});
  if (!params) throw new Error('attachGrade: no settings');
  const { ShaderPass } = await import('three/addons/postprocessing/ShaderPass.js');
  /** @type {any} */ let bokeh = null;
  /** @type {any} */ let Bokeh = null;
  if (params.dof) {
    if (!opts.scene || !opts.camera) throw new Error('attachGrade dof needs { scene, camera } in the third argument');
    Bokeh = (await import('three/addons/postprocessing/BokehPass.js')).BokehPass;
  }
  /** @type {any} */ let pass = null;
  /** @type {any} */ let u = null;
  /** @type {any} */ let composer = null;
  const before = () => Math.max(0, composer.passes.length - 1);   // before the OutputPass
  // (re)make the passes on the PostFX's current composer: after a context restore the old ones belong to the lost context
  const insert = () => {
    composer = fx.composer;
    pass = new ShaderPass(GradeShader); u = pass.uniforms;
    const d = /** @type {any} */ (params).dof;
    bokeh = Bokeh && d ? new Bokeh(/** @type {any} */ (opts.scene), /** @type {any} */ (opts.camera), { focus: d.focus, aperture: d.aperture, maxblur: d.max_blur }) : null;
    if (bokeh) composer.insertPass(bokeh, before());
    composer.insertPass(pass, before());
  };
  insert();
  const sun = opts.sunDir ? new Vector3(...opts.sunDir).normalize() : null, tmp = new Vector3();
  const apply = () => {
    const g = /** @type {any} */ (params).grade;
    u.uLift.value.set(...g.lift); u.uGamma.value.set(...g.gamma); u.uGain.value.set(...g.gain);
    u.uSat.value = g.saturation; u.uContrast.value = g.contrast; u.uTemp.value = g.temperature;
    u.uVignette.value = g.vignette; u.uVigColor.value.set(g.vignette_color);
    u.uShafts.value = /** @type {any} */ (params).shafts; u.uStreaks.value = /** @type {any} */ (params).streaks;
    if (bokeh && params?.dof) { bokeh.uniforms.focus.value = params.dof.focus; bokeh.uniforms.aperture.value = params.dof.aperture; bokeh.uniforms.maxblur.value = params.dof.max_blur; }
  };
  apply();
  const r = /** @type {any} */ (composer).renderer;
  const unsubscribe = r ? onContextRestored(r, () => { insert(); apply(); grade.update(opts.camera); }) : () => {};
  /** @type {Grade} */
  const grade = {
    get params() { return params; },
    set(p) { params = resolvePost(p) ?? params; apply(); },
    setFocus(m) { if (bokeh) bokeh.uniforms.focus.value = m; },
    update(camera) {
      const cam = /** @type {any} */ (camera ?? opts.camera);
      if (!cam) return;
      u.uAspect.value = cam.aspect ?? 1;
      if (!sun) { u.uSunOn.value = 0; return; }
      tmp.copy(cam.position).addScaledVector(sun, 1000).project(cam);
      u.uSunOn.value = tmp.z < 1 ? 1 : 0;
      u.uSun.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5);
    },
    detach() {
      unsubscribe();
      composer.removePass(pass); pass.dispose();
      if (bokeh) { composer.removePass(bokeh); bokeh.dispose(); }
    },
  };
  grade.update(opts.camera);
  return grade;
}
