// createLamps (E5): lamps read from extras.light nodes (as the exporter writes them), a warm pool on the floor under
// each, a fixed number of real lights moved to the nearest lamps, tiers, levels by environment, dispose.
// The look on a GPU is checked by the headless preview (docs/plans/evidence/E5 night sheets).
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D, PerspectiveCamera, Vector3 } from 'three';
import { createLamps, lampLevel, LAMP_TIERS } from '../src/lamps.js';

/** A deck 40 x 40 at y 0 with lamps (empty light_<n> nodes with extras.light) and an awning over one of them. */
function place(n = 10) {
  const root = new Group();
  const deck = new Mesh(new BoxGeometry(40, 0.4, 40), new MeshStandardMaterial()); deck.position.y = -0.2;
  root.add(deck);
  for (let i = 0; i < n; i++) {
    const L = new Object3D(); L.name = `light_${i}`;
    L.position.set(-18 + i * 4, 5, 0);
    L.userData.light = { type: 'point', color: '#ffc080', intensity: 1.2, range: 13 };
    // the lamp's own head under the light point (the floor search skips it) and a post
    const head = new Mesh(new BoxGeometry(0.5, 0.1, 0.5), new MeshStandardMaterial()); head.position.set(L.position.x, 5.12, 0);
    const post = new Mesh(new BoxGeometry(0.12, 5, 0.12), new MeshStandardMaterial()); post.position.set(L.position.x + 0.8, 2.5, 0);
    root.add(L, head, post);
  }
  return root;
}

describe('createLamps', () => {
  it('finds the lamps, puts a pool on the floor under each (one draw call) and a fixed number of real lights', () => {
    const root = place(10);
    const lamps = createLamps(root, { tier: 'medium' });
    expect(lamps.lamps.length).toBe(10);
    expect(lamps.pools).toBe(10);
    expect(lamps.lights).toBe(LAMP_TIERS.medium);
    for (const L of lamps.lamps) expect(L.floor).toBeCloseTo(0, 3);
    expect(lamps.info().draw_calls).toBe(1);
    const pool = /** @type {any} */ (lamps.group.children.find((c) => c.name === 'aa_lamp_pools'));
    expect(pool.count).toBe(10);
    expect(pool.material.depthWrite).toBe(false);
    // warm: red over blue
    const c = lamps.lamps[0].color;
    expect(c.r).toBeGreaterThan(c.b);
    lamps.dispose();
    expect(root.children.includes(lamps.group)).toBe(false);
  });
  it('moves the real lights to the lamps nearest the camera, deterministically', () => {
    const root = place(10);
    const cam = new PerspectiveCamera(); cam.position.set(18, 1.7, 3); cam.updateMatrixWorld();
    const lamps = createLamps(root, { tier: 'low', camera: cam });
    const lights = /** @type {any[]} */ (lamps.group.children.filter((c) => /** @type {any} */ (c).isPointLight));
    expect(lights.length).toBe(2);
    const xs = lights.map((l) => l.position.x).sort((a, b) => a - b);
    expect(xs).toEqual([14, 18]);
    for (const l of lights) { expect(l.intensity).toBeGreaterThan(0); expect(l.castShadow).toBe(false); expect(l.position.y).toBeLessThan(5); }
    cam.position.set(-18, 1.7, 3); cam.updateMatrixWorld();
    lamps.update(cam);
    expect(lights.map((l) => l.position.x).sort((a, b) => a - b)).toEqual([-18, -14]);
    cam.position.set(Number.NaN, 0, 0); cam.updateMatrixWorld();
    lamps.update(cam); // ignored
    expect(lights.map((l) => l.position.x).sort((a, b) => a - b)).toEqual([-18, -14]);
    const again = createLamps(place(10), { tier: 'low', camera: cam });
    expect(again.lamps.map((L) => L.pos.toArray())).toEqual(lamps.lamps.map((L) => L.pos.toArray()));
    lamps.dispose(); again.dispose();
  });
  it('levels: off at noon, a share at dusk, full at night; setLevel scales pools and lights', () => {
    expect(lampLevel({ name: 'noon', sun: { elevation: 62 } })).toBe(0);
    expect(lampLevel({ name: 'night', sun: { elevation: 38 } })).toBe(1);
    const dusk = lampLevel({ name: 'pink_dusk', sun: { elevation: 4 }, stars: 0.08 });
    expect(dusk).toBeGreaterThan(0.2); expect(dusk).toBeLessThan(0.6);
    expect(lampLevel(null)).toBe(0);
    const lamps = createLamps(place(4), { tier: 'high', level: 1 });
    expect(lamps.lights).toBe(4); // never more lights than lamps
    const pool = /** @type {any} */ (lamps.group.children.find((c) => c.name === 'aa_lamp_pools'));
    lamps.setLevel(0);
    expect(lamps.group.visible).toBe(false);
    lamps.setLevel(0.5);
    expect(lamps.group.visible).toBe(true);
    expect(pool.material.color.r).toBeCloseTo(0.5, 5);
    lamps.setLevel(Number.NaN);
    expect(lamps.group.visible).toBe(false);
    lamps.dispose();
  });
  it('an uplight gets a small pool at its foot; a lamp over nothing gets no pool; lights inside a canopy pool on the floor below', () => {
    const root = new Group();
    const deck = new Mesh(new BoxGeometry(20, 0.4, 20), new MeshStandardMaterial()); deck.position.y = -0.2; root.add(deck);
    const roof = new Mesh(new BoxGeometry(6, 0.2, 4), new MeshStandardMaterial()); roof.position.set(0, 3.2, 0); root.add(roof);
    const under = new Object3D(); under.position.set(0, 2.9, 0); under.userData.light = { type: 'point', intensity: 0.8, range: 6 }; root.add(under);
    const up = new Object3D(); up.position.set(6, 0.15, 6); up.userData.light = { type: 'spot', intensity: 1, range: 6, dir: [0, 1, 0] }; root.add(up);
    const air = new Object3D(); air.position.set(40, 5, 40); air.userData.light = { type: 'point', intensity: 1, range: 8 }; root.add(air);
    const off = new Object3D(); off.position.set(2, 3, 2); off.userData.light = { type: 'point', intensity: 0, range: 8 }; root.add(off);
    const lamps = createLamps(root, { tier: 'low' });
    expect(lamps.lamps.length).toBe(3); // intensity 0 is not a lamp
    const byX = (x) => /** @type {any} */ (lamps.lamps.find((L) => L.pos.x === x));
    expect(byX(0).floor).toBeCloseTo(0, 3); // under the canopy: the floor, not the roof above
    expect(byX(6).up).toBe(true);
    expect(byX(40).floor).toBe(null);
    expect(lamps.pools).toBe(2);
    expect(byX(0).color.getHexString()).toBe('ffb870'); // no colour: about 3000 K
    lamps.dispose();
  });
  it('a place without lamps adds nothing visible', () => {
    const root = new Group(); root.add(new Mesh(new BoxGeometry(4, 0.2, 4), new MeshStandardMaterial()));
    const lamps = createLamps(root);
    expect(lamps.lamps.length).toBe(0);
    expect(lamps.lights).toBe(0);
    expect(lamps.info().draw_calls).toBe(0);
    lamps.update(new PerspectiveCamera());
    lamps.dispose();
    expect(new Vector3().length()).toBe(0);
  });
});
