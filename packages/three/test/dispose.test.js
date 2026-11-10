// Moved from web/src/viewers/model/logic.test.ts together with the code (packages/three/src/dispose.js).
import { describe, expect, it, vi } from 'vitest';
import { disposeModel, disposeObject } from '../src/dispose.js';

describe('disposeModel', () => {
  const tex = () => ({ isTexture: true, dispose: vi.fn() });
  const mat = (o = {}) => ({ dispose: vi.fn(), userData: {}, ...o });
  const node = (o, kids = []) => {
    const n = { ...o, traverse(fn) { fn(n); for (const k of kids) k.traverse(fn); } };
    return n;
  };
  it('disposes every geometry, material and texture exactly once', () => {
    const albedo = tex(), normal = tex(), shared = tex(), dep = tex(), checker = tex(), orig = tex();
    const sharedMat = mat({ map: albedo, normalMap: normal });
    const other = mat({ map: checker, lightMap: shared, aoMap: shared, userData: { origMap: orig } });   // UV checker on
    const g1 = { dispose: vi.fn() }, g2 = { dispose: vi.fn() }, g3 = { dispose: vi.fn() }, skel = { dispose: vi.fn() };
    const axesMat = mat();
    const root = node({}, [
      node({ isMesh: true, geometry: g1, material: sharedMat }),
      node({ isMesh: true, geometry: g2, material: sharedMat, skeleton: skel }),
      node({ isMesh: true, geometry: g3, material: [other, sharedMat] }, [node({ isLine: true, geometry: g1, material: axesMat })]),
    ]);
    const n = disposeModel(root, [dep, shared], new Set([checker]));
    for (const r of [albedo, normal, shared, dep, orig, g1, g2, g3, skel, sharedMat, other, axesMat]) expect(r.dispose).toHaveBeenCalledTimes(1);
    expect(checker.dispose).not.toHaveBeenCalled();
    expect(other.map).toBe(orig);   // original restored before disposal
    expect(n).toBe(12);
  });
  it('disposes the original material kept by a channel view', () => {
    const origMat = mat({ map: tex() });
    const root = node({}, [node({ isMesh: true, geometry: { dispose: vi.fn() }, material: mat(), userData: { origMat } })]);
    disposeModel(root);
    expect(origMat.dispose).toHaveBeenCalledTimes(1);
    expect(origMat.map.dispose).toHaveBeenCalledTimes(1);
  });
  it('disposeObject frees helper geometry and materials once', () => {
    const g = { dispose: vi.fn() }, m = mat();
    disposeObject(node({ geometry: g, material: m }, [node({ geometry: g, material: m })]));
    expect(g.dispose).toHaveBeenCalledTimes(1);
    expect(m.dispose).toHaveBeenCalledTimes(1);
    expect(() => disposeObject(null)).not.toThrow();
  });
});
