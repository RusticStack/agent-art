// @vitest-environment jsdom
// @ts-check
// Presentation looks (V3c): look presets as environments (rim light, softbox reflections) and createStudio().
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('three', async () => (await import('./fakes.js')).fakeThree());
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from 'three';
import { made } from './fakes.js';
import { createRenderer } from '../src/renderer.js';
import { createEnvironment } from '../src/environment.js';
import { ENV_NAMES, LOOK_NAMES, LOOK_PRESETS, applyOverrides, resolveEnvironment, timeOfDay, lightBalance } from '../src/envpresets.js';
import { createStudio } from '../src/studio.js';

describe('look presets', () => {
  it('three looks resolve as environment presets with a rim light and softboxes on, no haze or clouds', () => {
    expect(LOOK_NAMES).toEqual(['studio', 'hangar', 'dusk', 'showroom', 'bay']);   // RL1 added the facet-readable looks
    for (const n of LOOK_NAMES) {
      const p = resolveEnvironment(n);
      expect(p.name).toBe(n);
      expect(p.rim.intensity).toBeGreaterThan(0);
      expect(p.softbox.intensity).toBeGreaterThan(0);
      expect(p.haze.density).toBe(0);
      expect(p.clouds.coverage).toBe(0);
      expect(p.cloud_sea.on).toBe(false);
      expect(p.sun.size).toBe(0);
      // V3c looks: brighter exposure; RL1 looks: ACES below 1 so a white hull stays below clipping
      if (p.tone === 'aces') expect(p.exposure).toBeLessThan(1); else expect(p.exposure).toBeGreaterThanOrEqual(1);
    }
  });
  it('time-of-day presets keep the rim and softboxes off (renders unchanged); overrides can turn them on', () => {
    for (const n of ENV_NAMES) { const p = resolveEnvironment(n); expect(p.rim.intensity).toBe(0); expect(p.softbox.intensity).toBe(0); }
    expect(timeOfDay(12).rim.intensity).toBe(0);
    expect(resolveEnvironment({ preset: 'noon', rim: { intensity: 2 } }).rim).toMatchObject({ intensity: 2, azimuth: 215 });
    expect(applyOverrides(resolveEnvironment('hangar'), { softbox: { intensity: 6 } }).softbox.intensity).toBe(6);
    expect(() => resolveEnvironment({ preset: 'hangar', rim: { strength: 2 } })).toThrow(/rim has no "strength"/);
    expect(() => resolveEnvironment('hanger')).toThrow(/did you mean "hangar"/);
  });
  it('LOOK_PRESETS has every field a time-of-day preset has', () => {
    const keys = Object.keys(resolveEnvironment('noon')).sort();
    for (const n of LOOK_NAMES) expect(['name', ...Object.keys(LOOK_PRESETS[n])].sort()).toEqual(keys);
  });
});

describe('createStudio', () => {
  /** @type {any} */ let renderer;
  beforeEach(async () => { made.reset(); renderer = await createRenderer(); });

  it('stages the look: rim visible, catcher under the model, IBL with softboxes, shadows; dispose gives the scene back', () => {
    const scene = new Scene();
    const ship = new Mesh(new BoxGeometry(4, 1, 10), new MeshStandardMaterial({ emissive: 0x40e0ff }));
    ship.position.y = 2;
    scene.add(ship);
    const studio = createStudio('hangar', { tier: 'low' });
    studio.stage(scene, renderer, { models: ship, camera: new PerspectiveCamera() });
    expect(studio.environment.rim.visible).toBe(true);
    // X9: the look's contrast (key : fill) scales the rim like the rest of the fill
    expect(studio.environment.rim.intensity).toBeCloseTo(LOOK_PRESETS.hangar.rim.intensity * lightBalance(resolveEnvironment('hangar')).rim, 6);
    expect(studio.catcher.visible).toBe(true);
    expect(studio.catcher.position.y).toBeCloseTo(1.5, 2);
    expect(scene.environment).toBeTruthy();
    expect(ship.castShadow).toBe(true);
    expect(studio.info()).toMatchObject({ look: 'hangar', shadows: true });
    expect(studio.info().diag).toBeCloseTo(Math.hypot(4, 1, 10), 3);
    studio.dispose();
    expect(scene.children).toEqual([ship]);
    expect(scene.environment).toBe(null);
  });
  it('the time-of-day environment keeps its rim hidden', () => {
    const env = createEnvironment('noon');
    expect(env.rim.visible).toBe(false);
  });
  it('unknown looks throw with the names; overrides pass through', () => {
    expect(() => createStudio('noon')).toThrow(/studio, hangar, dusk/);
    const s = createStudio({ preset: 'studio', rim: { intensity: 4 } });
    expect(s.environment.params.rim.intensity).toBe(4);
    s.dispose();
  });
});
