// @vitest-environment jsdom
// E7 review 2: a vista next to createEnvironment on a fake renderer. env.apply(scene, r, cam, { shadowCasters: scene })
// must not turn vista meshes into shadow casters, and track() must not patch their materials.
import { describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from 'three';
import { FakeRenderer } from './fakes.js';
import { createEnvironment } from '../src/environment.js';
import { createVista } from '../src/vista.js';

describe('vista with an environment', () => {
  it('shadowCasters: scene leaves every vista mesh alone (no cast, no receive, no material patch)', () => {
    const scene = new Scene();
    const deck = new Mesh(new BoxGeometry(40, 1, 40), new MeshStandardMaterial());
    scene.add(deck);
    const env = createEnvironment('pink_dusk');
    const renderer = new FakeRenderer();
    const vista = createVista(scene, env, { seed: 2, bounds: deck });
    env.apply(scene, /** @type {any} */ (renderer), new PerspectiveCamera(), { shadowCasters: scene });
    expect(deck.castShadow).toBe(true);
    let meshes = 0;
    vista.group.traverse((o) => {
      if (!(/** @type {any} */ (o).isMesh || /** @type {any} */ (o).isPoints)) return;
      meshes++;
      expect(o.castShadow).toBe(false);
      expect(o.receiveShadow).toBe(false);
      expect(o.userData.helper).toBe(true);
      expect(Object.prototype.hasOwnProperty.call(/** @type {any} */ (o).material, 'onBeforeCompile')).toBe(false);
    });
    expect(meshes).toBeGreaterThan(4);
    vista.dispose();
    env.dispose();
  });
});
