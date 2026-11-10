// @vitest-environment jsdom
// Lighting rigs on the real three scene graph with a fake renderer and a fake PMREM / RoomEnvironment.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
vi.mock('three/addons/environments/RoomEnvironment.js', async () => ({ RoomEnvironment: (await import('./fakes.js')).FakeRoom }));
import { Box3, BoxGeometry, Mesh, MeshStandardMaterial, NeutralToneMapping, Scene, Vector3, WebGLRenderTarget } from 'three';
import { FakeRenderer, made } from './fakes.js';
import { createRenderer } from '../src/renderer.js';
import { createLightingRig, RIG_NAMES } from '../src/lighting.js';

/** @type {FakeRenderer} */ let renderer;
/** @type {Scene} */ let scene;
beforeEach(async () => {
  made.reset();
  renderer = /** @type {any} */ (await createRenderer());
  scene = new Scene();
});
afterEach(() => vi.restoreAllMocks());

const lights = () => scene.children.filter((o) => /** @type {any} */ (o).isLight && o.visible);
const model = () => { const m = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardMaterial()); m.castShadow = m.receiveShadow = true; scene.add(m); return m; };

describe('createLightingRig', () => {
  it('has three named rigs and rejects other names', () => {
    expect(RIG_NAMES).toEqual(['studio', 'exterior_day', 'interior']);
    expect(() => createLightingRig('moonlit', { renderer: /** @type {any} */ (renderer), scene })).toThrow('unknown rig');
  });

  it('studio reproduces the viewer\'s Rendered mode: one sun-like key with soft shadows, room environment at 0.35, a ground catcher, Neutral tone mapping', () => {
    const rig = createLightingRig('studio', { renderer: /** @type {any} */ (renderer), scene });
    rig.update(new Box3(new Vector3(-1, 0, -1), new Vector3(1, 2, 1)));
    rig.apply({ time: 10, rotate: 35, shadowMapSize: 1024 });
    expect(rig.info()).toEqual({ key: true, fill: false, rim: false, lights: 1, environment: true, shadows: true, shadowMapSize: 1024 });
    const key = /** @type {import('three').DirectionalLight} */ (rig.keyLight);
    expect(key.castShadow).toBe(true);
    expect(key.shadow.bias).toBe(-0.0004); expect(key.shadow.normalBias).toBe(0.02);
    expect(key.shadow.mapSize.x).toBe(1024);
    expect(scene.environment).toBe(made.envTargets[0].texture);
    expect(rig.environment).toBe(made.envTargets[0].texture);
    expect(scene.environmentIntensity).toBe(0.35);
    expect(scene.environmentRotation.y).toBeCloseTo((35 * Math.PI) / 180);
    expect(made.pmrem[0].dispose).toHaveBeenCalledTimes(1);   // generator and room are one-shot
    expect(made.rooms[0].disposeSpy).toHaveBeenCalledTimes(1);
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
    expect(renderer.shadowMap.enabled).toBe(true);
    const ground = /** @type {import('three').Mesh} */ (scene.children.find((o) => /** @type {any} */ (o).material?.type === 'ShadowMaterial'));
    expect(ground.visible).toBe(true); expect(ground.receiveShadow).toBe(true);
    expect(ground.position.y).toBeLessThan(0);   // just under the lowest point
    // the key sits at 3 radii (half the box diagonal) from the centre, the shadow camera spans that sphere plus 20 %
    const r = Math.hypot(2, 2, 2) / 2;
    expect(key.position.distanceTo(new Vector3(0, 1, 0))).toBeCloseTo(r * 3);
    expect(key.shadow.camera.right).toBeCloseTo(1.2 * r);
  });

  it('exterior_day and interior add fill and rim lights and their own environments', () => {
    const ext = createLightingRig('exterior_day', { renderer: /** @type {any} */ (renderer), scene });
    ext.apply();
    expect(ext.info()).toMatchObject({ key: true, fill: true, rim: true, lights: 3, environment: true });
    expect(scene.environmentIntensity).toBe(0.8);
    expect(made.rooms).toHaveLength(0);   // a sky dome, not the room
    ext.dispose();
    const int = createLightingRig('interior', { renderer: /** @type {any} */ (renderer), scene });
    int.apply();
    expect(int.info()).toMatchObject({ lights: 3, environment: true });
    expect(scene.environmentIntensity).toBe(0.6);
    expect(made.rooms).toHaveLength(1);
  });

  it('apply is idempotent: no new objects, no PMREM run, no material rebuild', () => {
    const rig = createLightingRig('studio', { renderer: /** @type {any} */ (renderer), scene });
    const m = model();
    rig.update(new Box3().setFromObject(m));
    rig.apply();
    const v = m.material.version, n = scene.children.length;
    rig.apply(); rig.apply({});
    rig.apply({ key: undefined });
    expect(m.material.version).toBe(v);
    expect(scene.children.length).toBe(n);
    expect(made.pmrem).toHaveLength(1);
    expect(made.envTargets).toHaveLength(1);
  });

  it('parameters: environment off or as an intensity, shadows off, key off, ground off', () => {
    const rig = createLightingRig('studio', { renderer: /** @type {any} */ (renderer), scene });
    rig.apply({ environment: false, shadows: false, ground: false });
    expect(scene.environment).toBeNull(); expect(rig.info()).toMatchObject({ environment: false, shadows: false });
    expect(renderer.shadowMap.enabled).toBe(false);
    rig.apply({ environment: 0.9, shadows: true, ground: true });
    expect(scene.environmentIntensity).toBe(0.9); expect(rig.info().shadows).toBe(true);
    rig.apply({ key: false });
    expect(rig.info()).toMatchObject({ key: false, lights: 0, shadows: false });
  });

  it('resetGpu drops the environment and the shadow target; the next apply rebuilds them; a context restore does it by itself', () => {
    const rig = createLightingRig('studio', { renderer: /** @type {any} */ (renderer), scene });
    rig.apply();
    const key = /** @type {import('three').DirectionalLight} */ (rig.keyLight);
    key.shadow.map = new WebGLRenderTarget(4, 4);
    renderer.domElement.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(made.envTargets[0].dispose).toHaveBeenCalledTimes(1);
    expect(key.shadow.map).toBeNull();
    expect(rig.environment).toBeNull();
    renderer.shadowMap.needsUpdate = false;
    rig.apply();
    expect(made.envTargets).toHaveLength(2);
    expect(renderer.shadowMap.needsUpdate).toBe(true);   // the "shadows turned on" branch ran again
  });

  it('dispose puts the scene back and is idempotent; apply after it does nothing', () => {
    const rig = createLightingRig('exterior_day', { renderer: /** @type {any} */ (renderer), scene });
    rig.apply();
    const ground = /** @type {import('three').Mesh} */ (scene.children.find((o) => /** @type {any} */ (o).material?.type === 'ShadowMaterial'));
    const gs = vi.spyOn(ground.geometry, 'dispose'), ms = vi.spyOn(/** @type {any} */ (ground.material), 'dispose');
    rig.dispose(); rig.dispose();
    expect(scene.environment).toBeNull();
    expect(scene.children).toHaveLength(0);
    expect(made.envTargets[0].dispose).toHaveBeenCalledTimes(1);
    expect(gs).toHaveBeenCalledTimes(1); expect(ms).toHaveBeenCalledTimes(1);
    expect(renderer.shadowMap.enabled).toBe(false);
    rig.apply();
    expect(scene.children).toHaveLength(0);
  });
});
