// createInterior (T3): area lights from extras.light (type area) become RectAreaLights of the exported size facing their
// dir; interior markers (extras.marker "interior") give per-room fog while the camera is inside; door leaves and drawn
// groups turn or slide about their node origin (the exported pivot) and ease to their target; dispose puts it all back.
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Fog, Group, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, RectAreaLight, Scene, Vector3 } from 'three';
import { createInterior, INTERIOR_TIERS, DOOR_RE } from '../src/interior.js';

/** Two rooms as the exporter writes them: light_<n> nodes, interior_<n> markers, a door leaf node and a shutter. */
function place() {
  const scene = new Scene(), root = new Group();
  scene.add(root);
  root.add(new Mesh(new BoxGeometry(20, 0.2, 8), new MeshStandardMaterial()));
  const L = (name, at, light) => { const n = new Object3D(); n.name = name; n.position.set(...at); n.userData.light = light; root.add(n); return n; };
  L('light_0', [-5, 2.9, 0], { type: 'area', color: '#ffeedd', intensity: 2, range: 6, size: [1.2, 0.6], dir: [0, -1, 0] });
  L('light_1', [5, 2.9, 0], { type: 'area', color: '#ddeeff', intensity: 1, range: 6, size: [2, 0.3], dir: [1, 0, 0] });
  L('light_2', [0, 2.9, 0], { type: 'point', color: '#ffffff', intensity: 1, range: 6 });
  const M = (name, box, haze) => { const n = new Object3D(); n.name = name; n.position.set((box[0] + box[3]) / 2, box[1], (box[2] + box[5]) / 2); n.userData = { marker: 'interior', box, lights: 1, ...(haze ? { haze } : {}) }; root.add(n); };
  M('interior_0', [-10, 0, -4, 0, 3, 4], { color: '#ff8040', density: 0.08 });
  M('interior_1', [0, 0, -4, 10, 3, 4], { color: '#4080ff', density: 0.02 });
  const door = new Object3D(); door.name = 'cabin_door0_0'; door.position.set(0, 0, -0.15); root.add(door);
  const shutter = new Object3D(); shutter.name = 'front_shutter'; shutter.position.set(3, 2, 4); root.add(shutter);
  return { scene, root, door, shutter };
}

describe('createInterior', () => {
  it('makes RectAreaLights of the exported size, facing their dir, brightest first within the tier', () => {
    const { scene, root } = place();
    const it0 = createInterior(scene, { root, tier: 'medium' });
    expect(it0.areaFound).toBe(2);
    expect(it0.lights.length).toBe(2);
    const [a, b] = it0.lights;
    expect(a).toBeInstanceOf(RectAreaLight);
    expect(a.userData.source).toBe('light_0');
    expect([a.width, a.height]).toEqual([1.2, 0.6]);
    expect(a.intensity).toBeCloseTo(8, 5);
    // a RectAreaLight shines along its -z: that is the exported dir
    const fwd = new Vector3(0, 0, -1).applyQuaternion(a.quaternion);
    expect(fwd.y).toBeCloseTo(-1, 5);
    expect(new Vector3(0, 0, -1).applyQuaternion(b.quaternion).x).toBeCloseTo(1, 5);
    expect(createInterior(new Scene(), { root, tier: 'low' }).lights.length).toBeLessThanOrEqual(INTERIOR_TIERS.low);
    it0.dispose();
    expect(scene.getObjectByName('aa_interior')).toBeUndefined();
  });

  it('sets the fog of the room the camera is in and restores the scene fog outside', () => {
    const { scene, root } = place();
    const own = new Fog(0x000000, 10, 100);
    scene.fog = own;
    const it0 = createInterior(scene, { root, volumes: true });
    expect(it0.rooms.map((r) => r.name)).toEqual(['interior_0', 'interior_1']);
    const cam = new PerspectiveCamera();
    cam.position.set(-5, 1.6, 0);
    expect(it0.update(cam)?.name).toBe('interior_0');
    expect(/** @type {any} */ (scene.fog).density).toBeCloseTo(0.08, 5);
    expect(/** @type {any} */ (scene.fog).color.r).toBeGreaterThan(/** @type {any} */ (scene.fog).color.b);
    cam.position.set(5, 1.6, 0);
    expect(it0.update(cam)?.name).toBe('interior_1');
    expect(/** @type {any} */ (scene.fog).density).toBeCloseTo(0.02, 5);
    cam.position.set(0, 10, 30);
    expect(it0.update(cam)).toBe(null);
    expect(scene.fog).toBe(own);
    expect(it0.group.children.filter((c) => c.name.endsWith('_haze')).length).toBe(2);
    it0.dispose();
    expect(scene.fog).toBe(own);
  });

  it('opens door leaves and drawn groups about their pivots, easing, and closes them on dispose', () => {
    const { scene, root, door, shutter } = place();
    expect(DOOR_RE.test('cabin_door0_0')).toBe(true);
    const it0 = createInterior(scene, { root, groups: [{ match: /shutter/, slide: [0, -1.5, 0] }], speed: 2 });
    expect(it0.movers.length).toBe(2);
    expect(it0.open()).toBe(1);
    it0.update(undefined, 0.25);
    expect(door.rotation.y).toBeCloseTo(Math.PI / 4, 5); // half way after 0.25 s at speed 2
    it0.update(undefined, 1);
    expect(door.rotation.y).toBeCloseTo(Math.PI / 2, 5);
    expect(door.position.z).toBeCloseTo(-0.15, 9); // turns about its own origin (the pivot)
    expect(it0.open('front_shutter', 1)).toBe(1);
    it0.update(undefined, 1);
    expect(shutter.position.y).toBeCloseTo(0.5, 5);
    it0.dispose();
    expect(door.rotation.y).toBe(0);
    expect(shutter.position.y).toBe(2);
  });
});
