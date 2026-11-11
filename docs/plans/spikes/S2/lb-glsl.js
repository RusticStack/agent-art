// Option B: the same layer-blend material on WebGLRenderer, as a MeshStandardMaterial patched with
// onBeforeCompile. Chunk names and chunk text (normal_fragment_maps, aomap_fragment, ...) are internal
// to WebGLRenderer; this is the dependency option B carries.
import { MeshStandardMaterial, ShaderChunk, Vector2, Color } from 'three';

export function layerBlendMaterial(T, opts = {}) {
  // normalMap and aoMap are set so three emits the tangent frame (USE_NORMALMAP_TANGENTSPACE), the UV
  // varyings and the AO path; their samples are then replaced by the blended values.
  const m = new MeshStandardMaterial({ normalMap: T.a.normal, aoMap: T.ao, roughness: 1, metalness: 1 });
  T.ao.channel = 1; // baked AO on UV1 (three's native channel support)
  const uniforms = {
    lbAlbA: { value: T.a.albedo }, lbNrmA: { value: T.a.normal }, lbOrmA: { value: T.a.orm },
    lbAlbB: { value: T.b.albedo }, lbNrmB: { value: T.b.normal }, lbOrmB: { value: T.b.orm },
    lbTileA: { value: new Vector2(...(opts.tileA ?? [2, 2])) }, lbTileB: { value: new Vector2(...(opts.tileB ?? [3, 3])) },
    lbTintA: { value: new Color(opts.tintA ?? 0xffffff) }, lbTintB: { value: new Color(opts.tintB ?? 0xffffff) },
    lbContrast: { value: opts.contrast ?? 6.0 },
  };
  m.userData.uniforms = uniforms;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 color;\nvarying vec4 vLbColor;\nvarying vec2 vLbUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvLbColor = color;\nvLbUv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D lbAlbA, lbNrmA, lbOrmA, lbAlbB, lbNrmB, lbOrmB;
uniform vec2 lbTileA, lbTileB; uniform vec3 lbTintA, lbTintB; uniform float lbContrast;
varying vec4 vLbColor; varying vec2 vLbUv;
vec2 lbUvA; vec2 lbUvB; float lbW; vec3 lbOrm;`)
      // after map_fragment: compute the blend once, write albedo
      .replace('#include <map_fragment>', `
lbUvA = vLbUv * lbTileA; lbUvB = vLbUv * lbTileB;
vec4 lbOB = texture2D(lbOrmB, lbUvB);
lbW = smoothstep(0.35, 0.65, vLbColor.r + (lbOB.a - 0.5) * lbContrast * 0.1);
lbOrm = mix(texture2D(lbOrmA, lbUvA).rgb, lbOB.rgb, lbW);
diffuseColor.rgb *= mix(texture2D(lbAlbA, lbUvA).rgb * lbTintA, texture2D(lbAlbB, lbUvB).rgb * lbTintB, lbW);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * lbOrm.g;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * lbOrm.b;')
      .replace('#include <normal_fragment_maps>', ShaderChunk.normal_fragment_maps.replaceAll(
        'texture2D( normalMap, vNormalMapUv ).xyz',
        'mix(texture2D(lbNrmA, lbUvA).xyz, texture2D(lbNrmB, lbUvB).xyz, lbW)'))
      .replace('#include <aomap_fragment>', ShaderChunk.aomap_fragment.replace(
        'texture2D( aoMap, vAoMapUv ).r', '(texture2D( aoMap, vAoMapUv ).r * lbOrm.r)'));
    m.userData.shader = sh;
  };
  m.customProgramCacheKey = () => 'lb-v1';
  return m;
}

/** In-place upgrade of a glTF-loaded MeshStandardMaterial (option B: patch the loaded object itself). */
export function upgradeStandard(m, T) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.lbAlbB = { value: T.b.albedo }; sh.uniforms.lbOrmB = { value: T.b.orm };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLbUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvLbUv = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D lbAlbB, lbOrmB; varying vec2 vLbUv; float lbWv;')
      .replace('#include <map_fragment>', `#include <map_fragment>
lbWv = clamp((texture2D(lbOrmB, vLbUv * 4.0).a - 0.62) * 8.0, 0.0, 1.0) * 0.6;
diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(lbAlbB, vLbUv * 4.0).rgb, lbWv);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.25, lbWv);');
  };
  m.customProgramCacheKey = () => 'lb-up-v1';
  m.needsUpdate = true;
  return m;
}
