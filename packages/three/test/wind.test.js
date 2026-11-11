// applyWind (E4): which meshes sway, the per-instance _winddir data, the patched vertex shader, node materials
// without TSL, and dispose. The shader running on a GPU is checked in the browser harness (scripts/browser-tests.mjs).
import { describe, expect, it } from 'vitest';
import { BoxGeometry, BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3, ShaderLib } from 'three';
import { applyWind, WIND_GLSL } from '../src/wind.js';

/** A 3 m tall box with _wind = [height / 3, 1] (what the exporter writes for foliage). */
function plantGeo() {
  const g = new BoxGeometry(0.5, 3, 0.5); g.translate(0, 1.5, 0);
  const p = g.attributes.position, w = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { w[i * 2] = p.getY(i) / 3; w[i * 2 + 1] = 1; }
  g.setAttribute('_wind', new BufferAttribute(w, 2));
  return g;
}

describe('applyWind', () => {
  it('sways only meshes with _wind, on a clone of their material; the original material and geometry are untouched', () => {
    const mat = new MeshStandardMaterial(), other = new Mesh(new BoxGeometry(), mat);
    const geo = plantGeo(), tree = new Mesh(geo, mat);
    const root = new Group(); root.add(tree, other);
    const w = applyWind(root);
    expect(w.meshes).toBe(1);
    expect(w.materials).toBe(1);
    expect(tree.material).not.toBe(mat);
    expect(other.material).toBe(mat);
    expect(tree.geometry).not.toBe(geo);
    expect(tree.geometry.attributes.position).toBe(geo.attributes.position); // shared, not copied
    expect(geo.attributes._winddir).toBeUndefined();
    expect(tree.geometry.attributes._winddir.itemSize).toBe(4);
    w.dispose();
    expect(tree.material).toBe(mat);
    expect(tree.geometry).toBe(geo);
  });

  it('writes the world wind direction into each instance\'s local space, and a phase from its position', () => {
    const inst = new InstancedMesh(plantGeo(), new MeshStandardMaterial(), 3);
    const m = new Matrix4();
    inst.setMatrixAt(0, m.identity());
    inst.setMatrixAt(1, m.makeRotationY(Math.PI / 2).setPosition(5, 0, 0));
    inst.setMatrixAt(2, m.makeScale(2, 2, 2).setPosition(-5, 0, 3));
    const w = applyWind(inst, { direction: [1, 0, 0] });
    const a = inst.geometry.attributes._winddir;
    expect(a.isInstancedBufferAttribute).toBe(true);
    expect(a.count).toBe(3);
    // instance 0: local = world
    expect([a.getX(0), a.getY(0), a.getZ(0)].map((v) => +v.toFixed(5))).toEqual([1, 0, 0]);
    // instance 1 is turned 90 degrees about y: world +x is local +z; its local vector maps back to world +x
    const l1 = new Vector3(a.getX(1), a.getY(1), a.getZ(1));
    inst.getMatrixAt(1, m);
    const back = l1.clone().transformDirection(m);
    expect(back.x).toBeCloseTo(1, 5);
    // instance 2 is scaled 2x: its local vector is half as long, so the world sway stays in metres
    expect(Math.hypot(a.getX(2), a.getY(2), a.getZ(2))).toBeCloseTo(0.5, 5);
    // neighbours do not move in step
    expect(new Set([a.getW(0), a.getW(1), a.getW(2)].map((v) => v.toFixed(4))).size).toBe(3);
    w.setDirection([0, 0, 1]);
    expect(inst.geometry.attributes._winddir.getZ(0)).toBeCloseTo(1, 5);
    w.dispose();
  });

  it('patches the vertex shader after <begin_vertex> with live uniforms, and keys the program apart', () => {
    const tree = new Mesh(plantGeo(), new MeshStandardMaterial());
    const w = applyWind(tree, { strength: 0.2 });
    const mat = /** @type {any} */ (tree.material);
    const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: '' };
    mat.onBeforeCompile(shader, null);
    expect(shader.vertexShader).toContain('attribute vec2 _wind;');
    expect(shader.vertexShader).toContain('attribute vec4 _winddir;');
    expect(shader.vertexShader.indexOf(WIND_GLSL)).toBeGreaterThan(shader.vertexShader.indexOf('#include <begin_vertex>'));
    expect(mat.customProgramCacheKey()).toContain('aa-wind');
    const u = /** @type {any} */ (shader.uniforms);
    expect(u.uAAWindStrength.value).toBe(0.2);
    w.update(3.5); w.set({ strength: 0.4, flutter: 0.01 });
    expect(u.uAAWindTime.value).toBe(3.5);
    expect(u.uAAWindStrength.value).toBe(0.4);
    expect(u.uAAWindFlutter.value).toBe(0.01);
    w.dispose();
  });

  it('twice on one scene: the second call takes the meshes over, the shader is patched once, dispose of either is safe', () => {
    const mat = new MeshStandardMaterial(), tree = new Mesh(plantGeo(), mat), geo = tree.geometry;
    const w1 = applyWind(tree, { strength: 0.2 });
    const w2 = applyWind(tree, { strength: 0.5 });
    expect(w2.meshes).toBe(1);
    const m2 = /** @type {any} */ (tree.material);
    expect(m2).not.toBe(mat);
    const shader = { uniforms: {}, vertexShader: ShaderLib.standard.vertexShader, fragmentShader: '' };
    m2.onBeforeCompile(shader, null);
    expect(shader.vertexShader.split('attribute vec2 _wind;').length).toBe(2);   // declared once
    expect(/** @type {any} */ (shader.uniforms).uAAWindStrength.value).toBe(0.5);
    w1.dispose();   // the first control let go already: nothing changes
    expect(tree.material).toBe(m2);
    w2.dispose();
    expect(tree.material).toBe(mat);
    expect(tree.geometry).toBe(geo);
    // a patched material handed in again is not patched twice
    const w3 = applyWind(new Mesh(plantGeo(), m2.clone()));
    w3.dispose();
  });

  it('shadows sway (patched depth and distance materials) and the bounds grow by the largest sway', () => {
    const tree = new Mesh(plantGeo(), new MeshStandardMaterial());
    tree.geometry.computeBoundingSphere();
    const r0 = /** @type {any} */ (tree.geometry.boundingSphere).radius;
    const w = applyWind(tree, { strength: 0.5, flutter: 0.1 });
    const t = /** @type {any} */ (tree);
    for (const sm of [t.customDepthMaterial, t.customDistanceMaterial]) {
      const shader = { uniforms: {}, vertexShader: (sm.isMeshDistanceMaterial ? ShaderLib.distance : ShaderLib.depth).vertexShader, fragmentShader: '' };
      sm.onBeforeCompile(shader, null);
      expect(shader.vertexShader.indexOf(WIND_GLSL)).toBeGreaterThan(shader.vertexShader.indexOf('#include <begin_vertex>'));
      expect(sm.customProgramCacheKey()).toContain('aa-wind');
    }
    expect(t.geometry.boundingSphere.radius).toBeCloseTo(r0 + 0.6, 5);
    w.set({ strength: 1 });
    expect(t.geometry.boundingSphere.radius).toBeCloseTo(r0 + 1.1, 5);
    // a plant scaled 2x: the same world sway is half as much in its local units
    const big = new Mesh(plantGeo(), new MeshStandardMaterial()); big.scale.setScalar(2);
    const w2 = applyWind(big, { strength: 0.5, flutter: 0.1 });
    expect(/** @type {any} */ (big.geometry.boundingSphere).radius).toBeCloseTo(r0 + 0.3, 5);
    w2.dispose(); w.dispose();
    expect(t.customDepthMaterial).toBeUndefined();
    expect(t.customDistanceMaterial).toBeUndefined();
  });

  it('a node material needs the TSL module (clear error); no _wind = nothing to do', () => {
    const tree = new Mesh(plantGeo(), /** @type {any} */ (Object.assign(new MeshStandardMaterial(), { isNodeMaterial: true })));
    expect(() => applyWind(tree)).toThrow(/three\/tsl/);
    const w = applyWind(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    expect(w.meshes).toBe(0);
    expect(w.materials).toBe(0);
  });
});
