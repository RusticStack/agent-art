// applyHolograms and createLeaves (E5): which materials become holograms, the content layout (planar or around a
// column), billboards, tiers and dispose; leaves from the crown materials, deterministic seeds, kinds and dispose.
// The shaders on a GPU are drawn by the headless preview (test/e5-dressing.test.js renders a place).
import { describe, expect, it } from 'vitest';
import { BoxGeometry, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3 } from 'three';
import { applyHolograms, HOLO_CONTENT, HOLO_RENDER_ORDER } from '../src/holo.js';
import { createLeaves } from '../src/leaves.js';

const holoMat = (hologram) => { const m = new MeshStandardMaterial({ transparent: true, opacity: 0.6 }); m.userData.hologram = hologram; return m; };

describe('applyHolograms', () => {
  it('replaces only marked materials, keeps the colour map, and dispose puts them back', () => {
    const plain = new MeshStandardMaterial(), hm = holoMat({ content: 'bars', seed: 3, scroll: 0.5 });
    const screen = new Mesh(new BoxGeometry(1.6, 0.9, 0.02), hm), base = new Mesh(new BoxGeometry(2, 0.5, 0.5), plain);
    const root = new Group(); root.add(screen, base);
    const h = applyHolograms(root);
    expect(h.meshes).toBe(1);
    expect(h.materials).toBe(1);
    expect(base.material).toBe(plain);
    const sm = /** @type {any} */ (screen.material);
    expect(sm).not.toBe(hm);
    expect(sm.uniforms.uContent.value).toBe(HOLO_CONTENT.indexOf('bars'));
    expect(sm.uniforms.uCyl.value).toBe(0);
    expect(sm.transparent && !sm.depthWrite).toBe(true);
    h.update(2.5);
    expect(sm.uniforms.uTime.value).toBe(2.5);
    h.dispose();
    expect(screen.material).toBe(hm);
  });
  it('lays content around a column, and a low tier stands still', () => {
    const col = new Mesh(new CylinderGeometry(0.5, 0.5, 1.4, 16), holoMat({ content: 'ticker', scroll: 0.6 }));
    const root = new Group(); root.add(col);
    const h = applyHolograms(root, { tier: 'low' });
    const u = /** @type {any} */ (col.material).uniforms;
    expect(u.uCyl.value).toBe(1);
    h.update(9);
    expect(u.uTime.value).toBe(0);
    expect(u.uScroll.value).toBe(0);
    h.dispose();
  });
  it('turns a billboard to the camera and restores its rotation', () => {
    const card = new Mesh(new BoxGeometry(1, 1, 0.02), holoMat({ content: 'arrow', billboard: true }));
    const root = new Group(); root.add(card);
    const h = applyHolograms(root), cam = new PerspectiveCamera();
    cam.position.set(5, 1, 0); cam.updateMatrixWorld();
    h.update(1, cam);
    expect(card.rotation.y).toBeCloseTo(Math.PI / 2, 3);
    h.dispose();
    expect(card.rotation.y).toBeCloseTo(0, 6);
  });
  it('a billboard under a rotated parent still faces the camera (the yaw is in the parent frame)', () => {
    const card = new Mesh(new BoxGeometry(1, 1, 0.02), holoMat({ content: 'arrow', billboard: true }));
    const parent = new Group(); parent.rotation.y = Math.PI / 2; parent.position.set(2, 0, 0); parent.add(card);
    const root = new Group(); root.add(parent);
    const h = applyHolograms(root), cam = new PerspectiveCamera();
    cam.position.set(2, 1, 10); cam.updateMatrixWorld();
    h.update(1, cam);
    root.updateMatrixWorld(true);
    // the card's local +z, in world space, points at the camera
    const front = new Vector3(0, 0, 1).transformDirection(card.matrixWorld);
    const to = cam.position.clone().sub(card.getWorldPosition(new Vector3())).setY(0).normalize();
    expect(front.dot(to)).toBeGreaterThan(0.999);
    h.dispose();
  });
  it('NaN or Infinity in update keeps the last good state', () => {
    const card = new Mesh(new BoxGeometry(1, 1, 0.02), holoMat({ content: 'arrow', billboard: true }));
    const root = new Group(); root.add(card);
    const h = applyHolograms(root), cam = new PerspectiveCamera();
    cam.position.set(5, 1, 0); cam.updateMatrixWorld();
    h.update(2, cam);
    const u = /** @type {any} */ (card.material).uniforms;
    h.update(Number.NaN, cam);
    h.update(Number.POSITIVE_INFINITY);
    expect(u.uTime.value).toBe(2);
    cam.position.set(Number.NaN, 0, 0); cam.updateMatrixWorld();
    h.update(3, cam);
    expect(card.rotation.y).toBeCloseTo(Math.PI / 2, 3);
    expect(Number.isFinite(card.rotation.y)).toBe(true);
    h.dispose();
  });
  it('holograms draw after glass, water and the vista (renderOrder), restored on dispose', () => {
    const glassMat = new MeshStandardMaterial({ transparent: true, opacity: 0.3 });
    const glass = new Mesh(new BoxGeometry(4, 3, 0.05), glassMat), water = new Mesh(new BoxGeometry(6, 0.02, 6), new MeshStandardMaterial({ transparent: true, opacity: 0.8 }));
    const screen = new Mesh(new BoxGeometry(1.6, 0.9, 0.02), holoMat({ content: 'glyphs' }));
    const root = new Group(); root.add(glass, water, screen);
    const h = applyHolograms(root);
    expect(screen.renderOrder).toBe(HOLO_RENDER_ORDER);
    expect(screen.renderOrder).toBeGreaterThan(glass.renderOrder);
    expect(screen.renderOrder).toBeGreaterThan(water.renderOrder);
    expect(HOLO_RENDER_ORDER).toBeGreaterThan(0); // the vista and the cloud sea draw at 0 or below (environment.js: -1, -1e9)
    expect(/** @type {any} */ (screen.material).transparent).toBe(true);
    h.dispose();
    expect(screen.renderOrder).toBe(0);
  });
});

/** A "tree": trunk + a blossom crown material named as the exporter names it. */
function tree(name = 'plant_blossom_f2a2c4') {
  const crown = new MeshStandardMaterial(); crown.name = name;
  const g = new Group();
  const c = new Mesh(new BoxGeometry(2, 1.5, 2), crown); c.position.y = 4;
  const t = new Mesh(new BoxGeometry(0.3, 3, 0.3), new MeshStandardMaterial()); t.position.y = 1.5;
  const floor = new Mesh(new BoxGeometry(10, 0.2, 10), new MeshStandardMaterial()); floor.position.y = -0.1;
  g.add(c, t, floor);
  return g;
}

describe('createLeaves', () => {
  it('spawns from the crowns, the colour from the material name, deterministic by seed; dispose removes it', () => {
    const root = tree();
    const a = createLeaves(root, { tier: 'low', seed: 7 });
    expect(a.count).toBe(120);
    expect(a.sources).toBeGreaterThan(0);
    expect(a.mesh.parent).toBe(root);
    expect(a.mesh.material.uniforms.uColor.value.getHexString()).toBe('f2a2c4');
    const o1 = Array.from(a.mesh.geometry.attributes.aOrigin.array.slice(0, 6));
    for (let i = 0; i < a.count; i++) expect(a.mesh.geometry.attributes.aOrigin.array[i * 3 + 1]).toBeGreaterThan(2.5);
    expect(a.mesh.material.uniforms.uGround.value).toBeCloseTo(-0.2, 5);
    a.dispose();
    expect(root.children.includes(a.mesh)).toBe(false);
    const b = createLeaves(root, { tier: 'low', seed: 7 });
    expect(Array.from(b.mesh.geometry.attributes.aOrigin.array.slice(0, 6))).toEqual(o1);
    b.update(3);
    expect(b.mesh.material.uniforms.uTime.value).toBe(3);
    b.update(Number.NaN); b.update(Number.NEGATIVE_INFINITY);
    expect(b.mesh.material.uniforms.uTime.value).toBe(3);
    b.dispose();
  });
  it('density and tier set the count; no crown, no mesh; leaves are found from instanced trees too', () => {
    expect(createLeaves(tree(), { tier: 'high', density: 0.5 }).count).toBe(450);
    expect(createLeaves(tree('bark_6e4c3c')).mesh).toBe(null);
    const crown = new MeshStandardMaterial(); crown.name = 'plant_leaf_5aa85a';
    const inst = new InstancedMesh(new BoxGeometry(2, 1, 2), crown, 2), m = new Matrix4();
    inst.setMatrixAt(0, m.makeTranslation(0, 5, 0)); inst.setMatrixAt(1, m.makeTranslation(20, 5, 0));
    const root = new Group(); root.add(inst);
    const l = createLeaves(root, { kind: 'leaves', ground: 0 });
    const xs = [], arr = l.mesh.geometry.attributes.aOrigin.array;
    for (let i = 0; i < l.count; i++) xs.push(arr[i * 3]);
    expect(Math.max(...xs)).toBeGreaterThan(15);
    expect(Math.min(...xs)).toBeLessThan(5);
    expect(new Vector3(...l.mesh.material.uniforms.uDir.value.toArray()).y).toBe(0);
  });
});
