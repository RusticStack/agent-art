// The pure camera maths (src/views.js) and frameObject (src/frame.js). The viewer keeps its own copy of the maths
// tests in web/src/viewers/model/views.test.ts (they run through the viewer's re-exports).
import { describe, expect, it } from 'vitest';
import { Box3, Mesh, BoxGeometry, PerspectiveCamera, Vector3 } from 'three';
import { ISO, POLE, VIEW_PRESETS, frameDistance, fromSpherical, lerpSpherical, opposite, presetAngles, toSpherical, wrapPi } from '../src/views.js';
import { frameObject } from '../src/frame.js';

describe('views', () => {
  it('presetAngles for the six presets', () => {
    expect(presetAngles('front')).toEqual({ azimuth: 0, polar: Math.PI / 2 });
    expect(presetAngles('back')).toEqual({ azimuth: Math.PI, polar: Math.PI / 2 });
    expect(presetAngles('right')).toEqual({ azimuth: Math.PI / 2, polar: Math.PI / 2 });
    expect(presetAngles('left')).toEqual({ azimuth: -Math.PI / 2, polar: Math.PI / 2 });
    expect(presetAngles('top').polar).toBe(POLE);
    expect(presetAngles('bottom').polar).toBe(Math.PI - POLE);
    const f = fromSpherical({ ...presetAngles('front'), radius: 1 }), r = fromSpherical({ ...presetAngles('right'), radius: 1 }), t = fromSpherical({ ...presetAngles('top'), radius: 1 });
    expect(f.z).toBeCloseTo(1); expect(r.x).toBeCloseTo(1); expect(t.y).toBeCloseTo(1, 3);
  });
  it('opposite pairs', () => {
    expect(VIEW_PRESETS.map(opposite)).toEqual(['back', 'front', 'left', 'right', 'bottom', 'top']);
    for (const v of VIEW_PRESETS) expect(opposite(opposite(v))).toBe(v);
  });
  it('lerpSpherical takes the short way across ±π and hits both ends exactly', () => {
    const a = { azimuth: Math.PI - 0.1, polar: 1, radius: 2 }, b = { azimuth: -Math.PI + 0.1, polar: 2, radius: 4 };
    const mid = lerpSpherical(a, b, 0.5);
    expect(Math.abs(mid.azimuth)).toBeCloseTo(Math.PI);
    expect(mid.polar).toBeCloseTo(1.5); expect(mid.radius).toBeCloseTo(3);
    expect(lerpSpherical(a, b, 0)).toEqual(a);
    expect(lerpSpherical(a, b, 1)).toEqual(b);
    expect(wrapPi(3 * Math.PI)).toBeCloseTo(Math.PI);
  });
  it('frameDistance for a tall and a wide aspect; spherical round trip', () => {
    const wide = frameDistance(1, 45, 2), tall = frameDistance(1, 45, 0.5);
    expect(wide).toBeCloseTo(1 / Math.sin((22.5 * Math.PI) / 180));
    expect(tall).toBeGreaterThan(wide);
    const v = { x: 1, y: 2, z: -3 }, w = fromSpherical(toSpherical(v));
    expect(w.x).toBeCloseTo(1); expect(w.y).toBeCloseTo(2); expect(w.z).toBeCloseTo(-3);
  });
  it('ISO is the three-quarter direction the viewer starts in (0.9, 0.6, 1.1)', () => {
    const o = fromSpherical({ ...ISO, radius: Math.hypot(0.9, 0.6, 1.1) });
    expect(o.x).toBeCloseTo(0.9); expect(o.y).toBeCloseTo(0.6); expect(o.z).toBeCloseTo(1.1);
  });
});

describe('frameObject', () => {
  const box = () => new Box3(new Vector3(-1, 0, -2), new Vector3(1, 2, 2));
  it('fit "sphere": looks at the box centre from the named side, far enough for the bounding sphere', () => {
    const cam = new PerspectiveCamera(45, 1.5, 0.01, 1000);
    const r = frameObject(cam, box(), { view: 'front', fit: 'sphere' });
    expect(r.target.toArray()).toEqual([0, 1, 0]);
    expect(r.position.x).toBeCloseTo(0); expect(r.position.y).toBeCloseTo(1); expect(r.position.z).toBeCloseTo(r.distance);
    expect(r.distance).toBeCloseTo(frameDistance(r.radius, 45, 1.5) * 1.1);
    expect(cam.near).toBeCloseTo(r.distance / 200); expect(cam.far).toBeCloseTo(r.distance * 200);
    const dir = new Vector3(); cam.getWorldDirection(dir);
    expect(dir.z).toBeCloseTo(-1);
    expect(r.fit).toBe('sphere');
    expect(frameObject(cam, box(), { view: 'right' }).position.x).toBeGreaterThan(1);
    expect(frameObject(cam, box(), { view: 'side' }).position.x).toBeGreaterThan(1);
    expect(frameObject(cam, box(), { view: 'top' }).position.y).toBeGreaterThan(5);
  });
  it('iso is the default; margin, fov and an Object3D work', () => {
    const cam = new PerspectiveCamera(45, 1, 0.1, 100);
    const mesh = new Mesh(new BoxGeometry(2, 2, 2));
    const a = frameObject(cam, mesh), b = frameObject(cam, mesh, { margin: 2.2 });
    expect(b.distance).toBeCloseTo(a.distance * 2);
    expect(a.position.x).toBeGreaterThan(0); expect(a.position.y).toBeGreaterThan(0); expect(a.position.z).toBeGreaterThan(0);
    frameObject(cam, mesh, { fov: 30 });
    expect(cam.fov).toBe(30);
  });
  /** Largest |NDC| over the eight corners of `b` as seen by `cam` (<= 1 means everything is in view). */
  const extent = (cam, b) => {
    cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    let mx = 0, my = 0;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      const v = new Vector3(x, y, z).project(cam); mx = Math.max(mx, Math.abs(v.x)); my = Math.max(my, Math.abs(v.y));
    }
    return { x: mx, y: my };
  };
  it('fit "box" (default): every corner is in view and the box touches the frame, from every view and aspect', () => {
    const long = new Box3(new Vector3(-5, 0, -0.5), new Vector3(5, 1, 0.5));
    for (const aspect of [16 / 9, 1, 0.5]) for (const view of ['iso', 'front', 'back', 'right', 'left', 'top', 'bottom']) {
      const cam = new PerspectiveCamera(45, aspect);
      const r = frameObject(cam, long, { view, margin: 1 });
      const e = extent(cam, long);
      expect(Math.max(e.x, e.y), `${view} @${aspect}`).toBeCloseTo(1, 2);   // margin 1: the tightest corner sits on the frame edge
      expect(e.x).toBeLessThanOrEqual(1.0001); expect(e.y).toBeLessThanOrEqual(1.0001);
      expect(r.fit).toBe('box');
    }
  });
  it('a long asset fills the frame width with the box fit, about half of it with the sphere fit', () => {
    const long = new Box3(new Vector3(-5, 0, -0.5), new Vector3(5, 1, 0.5));
    const box_ = new PerspectiveCamera(45, 16 / 9), sph = new PerspectiveCamera(45, 16 / 9);
    frameObject(box_, long, { view: 'front' }); frameObject(sph, long, { view: 'front', fit: 'sphere' });
    expect(extent(box_, long).x).toBeGreaterThan(0.85); expect(extent(box_, long).x).toBeLessThanOrEqual(1);
    expect(extent(sph, long).x).toBeLessThan(0.6);
  });
  it('the box fit is never farther away than the sphere fit (the sphere contains the box)', () => {
    for (const view of ['iso', 'front', 'top']) {
      const a = frameObject(new PerspectiveCamera(45, 1.5), box(), { view }), b = frameObject(new PerspectiveCamera(45, 1.5), box(), { view, fit: 'sphere' });
      expect(a.distance).toBeLessThanOrEqual(b.distance + 1e-9);
    }
  });
  it('throws on an empty object, an unknown view and an unknown fit', () => {
    expect(() => frameObject(new PerspectiveCamera(), box(), { fit: /** @type {any} */ ('circle') })).toThrow('unknown fit');
    const cam = new PerspectiveCamera();
    expect(() => frameObject(cam, new Box3())).toThrow('no geometry');
    expect(() => frameObject(cam, box(), { view: /** @type {any} */ ('sideways') })).toThrow('unknown view');
  });
});
