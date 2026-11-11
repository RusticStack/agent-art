// Moved from web/src/viewers/model/shading.test.ts together with the code (packages/three/src/sun.js).
import { describe, expect, it } from 'vitest';
import { sunDirection, sunVector } from '../src/sun.js';

describe('sunDirection', () => {
  it('rises in the east at 6, peaks at noon, sets in the west at 18; never below 5°', () => {
    const a = sunDirection(6, 0), b = sunDirection(12, 0), c = sunDirection(18, 0);
    expect(a.elevation).toBeCloseTo(5); expect(a.azimuth).toBeCloseTo(90);
    expect(b.elevation).toBeCloseTo(75); expect(b.azimuth).toBeCloseTo(0);
    expect(c.elevation).toBeCloseTo(5); expect(c.azimuth).toBeCloseTo(270);
    for (let t = 6; t <= 18; t += 0.25) expect(sunDirection(t, 0).elevation).toBeGreaterThanOrEqual(5 - 1e-9);
    expect(sunDirection(2, 0).elevation).toBeCloseTo(5);   // clamped to 6:00
  });
  it('rotation adds to the azimuth and wraps to [0, 360)', () => {
    expect(sunDirection(12, 35).azimuth).toBeCloseTo(35);
    expect(sunDirection(6, 300).azimuth).toBeCloseTo(30);
    expect(sunDirection(18, 360).azimuth).toBeCloseTo(270);
    for (const r of [0, 90, 359, 360, 720]) { const z = sunDirection(9, r).azimuth; expect(z).toBeGreaterThanOrEqual(0); expect(z).toBeLessThan(360); }
  });
  it('warm and dim near the horizon, white and bright at noon', () => {
    const low = sunDirection(6, 0), noon = sunDirection(12, 0);
    expect(low.color).toBe(0xffb070);
    expect(sunDirection(6.25, 0).color).not.toBe(0xffffff);   // 6:15 is still below 15°
    expect(noon.color).toBe(0xffffff);
    expect(low.intensity).toBeCloseTo(1.2); expect(noon.intensity).toBeCloseTo(3.0);
    const v = sunVector(noon.azimuth, noon.elevation);
    expect(Math.hypot(v.x, v.y, v.z)).toBeCloseTo(1);
    expect(v.y).toBeGreaterThan(0.9);
  });
});
