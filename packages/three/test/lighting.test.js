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

  it('apply() before update() fits the key light, shadow camera and ground to the scene, not to a unit sphere at the origin', () => {
    const big = new Mesh(new BoxGeometry(20, 10, 20), new MeshStandardMaterial());
    big.position.set(50, 5, 0);
    scene.add(big);
    const rig = createLightingRig('studio', { renderer: /** @type {any} */ (renderer), scene });
    rig.apply();
    const cam = /** @type {import('three').OrthographicCamera} */ (rig.keyLight?.shadow.camera);
    expect(cam.right).toBeGreaterThan(15);   // 1.2 x the bounding-sphere radius (~15), not 1.2
    expect(rig.keyLight?.target.position.x).toBeCloseTo(50);
    const ground = /** @type {import('three').Mesh} */ (scene.children.find((o) => /** @type {any} */ (o).material?.type === 'ShadowMaterial'));
    expect(ground.position.x).toBeCloseTo(50);
    // an explicit update() wins and is not undone by the next apply()
    rig.update(new Box3(new Vector3(-1, 0, -1), new Vector3(1, 2, 1)));
    rig.apply();
    expect(rig.keyLight?.target.position.x).toBeCloseTo(0);
  });

  it('apply() on an empty scene stays unfitted and fits on a later apply() once the scene has content', () => {
    const rig = createLightingRig('studio', { renderer: /** @type {any} */ (renderer), scene });
    rig.apply();
    expect(rig.keyLight?.target.position.x).toBeCloseTo(0);
    const m = model(); m.position.set(-30, 0, 0);
    rig.apply();
    expect(rig.keyLight?.target.position.x).toBeCloseTo(-30);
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

describe('rig ownership (shared renderer and scene state)', () => {
  const R = () => /** @type {any} */ (renderer);

  it('two live rigs on one scene are refused with a clear message; after dispose a new one is fine', () => {
    const a = createLightingRig('studio', { renderer: R(), scene });
    expect(() => createLightingRig('interior', { renderer: R(), scene })).toThrow(/already has a live 'studio' rig.*dispose\(\)/);
    a.dispose();
    expect(() => createLightingRig('interior', { renderer: R(), scene })).not.toThrow();
  });

  it('apply the new rig before disposing the old one (different scenes, one renderer): the old dispose leaves the new rig\'s environment, shadows and tone mapping alone', () => {
    const sceneB = new Scene();
    const a = createLightingRig('studio', { renderer: R(), scene });
    a.apply();
    const b = createLightingRig('exterior_day', { renderer: R(), scene: sceneB });
    b.apply({ toneMapping: 4, exposure: 1.5 });
    a.dispose();
    expect(sceneB.environment).toBe(b.environment); expect(b.environment).not.toBeNull();
    expect(renderer.shadowMap.enabled).toBe(true);        // b still wants shadows
    expect(b.info()).toMatchObject({ environment: true, shadows: true });
    expect(renderer.toneMapping).toBe(4); expect(renderer.toneMappingExposure).toBe(1.5);   // b's, not given back to the creation value yet
    b.dispose();
    expect(renderer.shadowMap.enabled).toBe(false);
  });

  it('the tone mapping and exposure the renderer had are restored when the last rig goes', () => {
    renderer.toneMapping = 6; renderer.toneMappingExposure = 0.7;   // ACESFilmic, set by the host app
    const rig = createLightingRig('studio', { renderer: R(), scene });
    rig.apply({ toneMapping: NeutralToneMapping, exposure: 1.2 });
    expect(renderer.toneMapping).toBe(NeutralToneMapping);
    rig.dispose();
    expect(renderer.toneMapping).toBe(6); expect(renderer.toneMappingExposure).toBe(0.7);
  });

  it('does not give back a tone mapping somebody else set after the rig did', () => {
    const rig = createLightingRig('studio', { renderer: R(), scene });
    rig.apply();
    renderer.toneMapping = 2;
    rig.dispose();
    expect(renderer.toneMapping).toBe(2);
  });

  it('dispose removes only the environment this rig put on the scene', () => {
    const rig = createLightingRig('studio', { renderer: R(), scene });
    rig.apply();
    expect(scene.environment).not.toBeNull();
    const theirs = /** @type {any} */ ({ isTexture: true });
    scene.environment = theirs;                 // the host replaced it
    rig.dispose();
    expect(scene.environment).toBe(theirs);
    const rig2 = createLightingRig('studio', { renderer: R(), scene });
    rig2.apply({ environment: false });
    expect(scene.environment).toBe(theirs);     // a rig with no environment of its own does not null the host's
    rig2.dispose();
  });

  it('dispose after resetGpu still takes its (now freed) environment off the scene', () => {
    const rig = createLightingRig('studio', { renderer: R(), scene });
    rig.apply();
    rig.resetGpu();
    rig.dispose();
    expect(scene.environment).toBeNull();
  });
});

describe('shadow casters', () => {
  const R = () => /** @type {any} */ (renderer);
  const asset = () => {
    const root = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial());
    const glass = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ transparent: true }));
    root.add(glass); scene.add(root);
    return { root, glass };
  };

  it('without the option a rig does not touch the asset (a rig lights, it does not edit meshes)', () => {
    const { root } = asset();
    const rig = createLightingRig('studio', { renderer: R(), scene });
    rig.apply();
    expect(root.castShadow).toBe(false);
  });

  it('the shadowCasters option makes the asset cast and receive; transparent meshes receive only; the ground catcher is untouched', () => {
    const { root, glass } = asset();
    const rig = createLightingRig('studio', { renderer: R(), scene, shadowCasters: root });
    rig.update(root);                          // an Object3D is measured for the key light and ground
    rig.apply();
    expect([root.castShadow, root.receiveShadow]).toEqual([true, true]);
    expect([glass.castShadow, glass.receiveShadow]).toEqual([false, true]);
    const ground = /** @type {import('three').Mesh} */ (scene.children.find((o) => /** @type {any} */ (o).material?.type === 'ShadowMaterial'));
    expect(ground.castShadow).toBe(false);
    expect(rig.keyLight?.castShadow).toBe(true);
  });

  it('shadows off puts the flags back; setShadowCasters swaps the set; dispose gives every flag back', () => {
    const a = asset(), b = asset();
    a.root.receiveShadow = true;   // the file's own value must survive
    const rig = createLightingRig('studio', { renderer: R(), scene, shadowCasters: [a.root] });
    rig.apply();
    expect(a.root.castShadow).toBe(true);
    rig.apply({ shadows: false });
    expect([a.root.castShadow, a.root.receiveShadow]).toEqual([false, true]);
    rig.apply({ shadows: true });
    rig.setShadowCasters(b.root);
    expect(a.root.castShadow).toBe(false); expect(b.root.castShadow).toBe(true);
    rig.setShadowCasters(null);
    expect(b.root.castShadow).toBe(false);
    rig.setShadowCasters([a.root, b.root]);
    expect(a.root.castShadow && b.root.castShadow).toBe(true);
    rig.dispose();
    expect([a.root.castShadow, b.root.castShadow, b.root.receiveShadow]).toEqual([false, false, false]);
    expect(a.root.receiveShadow).toBe(true);
  });

  it('flipping receiveShadow marks the materials for a program rebuild', () => {
    const { root } = asset();
    const rig = createLightingRig('studio', { renderer: R(), scene, shadowCasters: root });
    const mat = /** @type {any} */ (root.material);
    const v = mat.version;
    rig.apply();
    expect(mat.version).toBeGreaterThan(v);
  });
});
