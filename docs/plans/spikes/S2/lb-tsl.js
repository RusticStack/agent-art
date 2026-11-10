// Option A / C: layer-blend and decal materials as TSL node materials. The same module runs on
// WebGPURenderer (WebGPU or its WebGL 2 backend) and on WebGLRenderer + WebGLNodesHandler (option C).
import { MeshStandardNodeMaterial } from 'three/webgpu';
import { texture, uv, vertexColor, uniform, mix, smoothstep, normalMap, float, parallaxUV, max, materialColor, materialRoughness } from 'three/tsl';
import { Color, Vector2 } from 'three';

/**
 * Two tiling PBR layers (albedo, normal, ORM + height in ORM.a) blended by vertex colour R, sharpened by
 * layer B's height. UV-scaled tiling per layer (tile = tiles per UV unit; for a fixed texel density
 * the caller sets tile = surface metres * density / texture px). Baked AO on UV1 multiplies the layer AO.
 * Returns the material and the graph pieces so the decal material can extend them.
 */
export function layerBlendGraph(T, opts = {}) {
  const u = {
    tileA: uniform(new Vector2(...(opts.tileA ?? [2, 2]))),
    tileB: uniform(new Vector2(...(opts.tileB ?? [3, 3]))),
    tintA: uniform(new Color(opts.tintA ?? 0xffffff)),
    tintB: uniform(new Color(opts.tintB ?? 0xffffff)),
    contrast: uniform(opts.contrast ?? 6.0),
  };
  const uvA = uv(0).mul(u.tileA), uvB = uv(0).mul(u.tileB);
  const ormA = texture(T.a.orm, uvA), ormB = texture(T.b.orm, uvB);
  // weight: vertex colour R, pushed by layer B's height so the edge follows the texture, not the triangles
  const w = smoothstep(0.35, 0.65, vertexColor().r.add(ormB.a.sub(0.5).mul(u.contrast).mul(0.1))).toVar();
  const color = mix(texture(T.a.albedo, uvA).rgb.mul(u.tintA), texture(T.b.albedo, uvB).rgb.mul(u.tintB), w);
  const nTex = mix(texture(T.a.normal, uvA).rgb, texture(T.b.normal, uvB).rgb, w);
  const orm = mix(ormA.rgb, ormB.rgb, w);
  return { u, w, color, nTex, orm };
}

export function layerBlendMaterial(T, opts = {}) {
  const g = layerBlendGraph(T, opts);
  const m = new MeshStandardNodeMaterial();
  m.colorNode = g.color;
  m.normalNode = normalMap(g.nTex);
  m.roughnessNode = g.orm.g;
  m.metalnessNode = g.orm.b;
  m.aoNode = g.orm.r.mul(texture(T.ao, uv(1)).r); // baked AO / lightmap channel on UV1
  m.userData.uniforms = g.u;
  return m;
}

/**
 * Floating decal polygon: re-evaluates the layer blend beneath it (uv0 + vertex colour copied from the
 * surface) and blends colour, normal and roughness from the decal atlas on uv1, with parallax from the
 * atlas height. Alpha = coverage of any channel. Baked AO comes from uv2 (the surface's UV1).
 */
export function decalMaterial(T, opts = {}) {
  const g = layerBlendGraph(T, opts);
  const D = T.decal;
  const height = texture(D.mask, uv(1)).a;
  const dUv = parallaxUV(uv(1), height.sub(0.5).mul(opts.parallax ?? 0.04)).toVar();
  const dCol = texture(D.color, dUv), dMask = texture(D.mask, dUv), dN = texture(D.normal, dUv).rgb;
  const m = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.colorNode = mix(g.color, dCol.rgb, dCol.a);
  m.normalNode = normalMap(mix(g.nTex, dN, dMask.r));
  m.roughnessNode = mix(g.orm.g, dMask.g, dMask.r);
  m.metalnessNode = mix(g.orm.b, float(0), dCol.a);
  m.aoNode = g.orm.r.mul(texture(T.ao, uv(2)).r);
  m.opacityNode = max(dCol.a, dMask.r);
  return m;
}

/** Upgrade a glTF-loaded MeshStandardMaterial in place: keep its maps and factors, add a tint and a
 *  wear layer driven by vertex colour if present (here: a constant), returning a node material. */
export function upgradeStandard(src, T) {
  const m = new MeshStandardNodeMaterial();
  m.copy(src); // MeshStandardNodeMaterial extends MeshStandardMaterial: maps, factors, flags carry over
  const base = materialColor.rgb; // colour factor x map, as three would compute it
  const wearUv = uv(0).mul(4);
  const wv = texture(T.b.orm, wearUv).a.sub(0.62).mul(8).clamp(0, 1); // scratches where steel height is high
  m.colorNode = mix(base, texture(T.b.albedo, wearUv).rgb, wv.mul(0.6));
  m.roughnessNode = mix(materialRoughness, float(0.25), wv.mul(0.6));
  return m;
}

