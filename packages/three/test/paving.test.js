// applyPaving (E3): which materials get the polygon offset, idempotence, and dispose giving the old values back.
import { describe, expect, it } from 'vitest';
import { Group, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { applyPaving } from '../src/paving.js';

const strip = (level = 2) => Object.assign(new MeshStandardMaterial({ color: 0x8b949b }), { userData: { pave: level } });

describe('applyPaving', () => {
  it('touches only materials marked pave: a polygon offset toward the camera, nothing else', () => {
    const mark = strip(), slab = new MeshStandardMaterial({ color: 0xe6e3dc }), root = new Group();
    const a = new Mesh(new PlaneGeometry(1, 1), mark), b = new Mesh(new PlaneGeometry(1, 1), mark), c = new Mesh(new PlaneGeometry(1, 1), slab);
    root.add(a, b, c);
    const p = applyPaving(root);
    expect(p.materials).toBe(1);
    expect(p.meshes).toBe(2);
    expect([mark.polygonOffset, mark.polygonOffsetFactor, mark.polygonOffsetUnits]).toEqual([true, -2, -4]);
    expect(slab.polygonOffset).toBe(false);
    expect(a.material).toBe(mark);
    const plate = strip(1), q = applyPaving(new Mesh(new PlaneGeometry(1, 1), plate));   // level 1 (the slab): one step, a strip (level 2) two
    expect([plate.polygonOffsetFactor, plate.polygonOffsetUnits]).toEqual([-1, -2]);
    expect(applyPaving(new Mesh(new PlaneGeometry(1, 1), Object.assign(new MeshStandardMaterial(), { userData: { pave: true } }))).materials).toBe(1);   // true = level 2
    expect(applyPaving(new Mesh(new PlaneGeometry(1, 1), strip(7))).materials).toBe(0);   // not a level
    q.dispose();   // the same material object: only its offset fields change
    p.dispose();
    expect([mark.polygonOffset, mark.polygonOffsetFactor, mark.polygonOffsetUnits]).toEqual([false, 0, 0]);
  });

  it('options set the offset; a material array is read per entry; nothing marked = nothing to do', () => {
    const m1 = strip(), m2 = new MeshStandardMaterial();
    const root = new Mesh(new PlaneGeometry(1, 1), [m1, m2]);
    const p = applyPaving(root, { factor: -2, units: -8 });
    expect([m1.polygonOffsetFactor, m1.polygonOffsetUnits, m2.polygonOffset]).toEqual([-4, -16, false]);
    p.dispose();
    const none = applyPaving(new Mesh(new PlaneGeometry(1, 1), new MeshStandardMaterial()));
    expect([none.materials, none.meshes]).toEqual([0, 0]);
    const nan = applyPaving(new Mesh(new PlaneGeometry(1, 1), strip()), { factor: Number.NaN, units: Infinity });
    expect(nan.materials).toBe(1);
  });

  it('is idempotent: two calls on one root change nothing more, and the offsets come back with the last dispose', () => {
    const mark = strip(), root = new Mesh(new PlaneGeometry(1, 1), mark);
    const one = applyPaving(root), two = applyPaving(root);
    expect(two.materials).toBe(1);
    expect(mark.polygonOffset).toBe(true);
    one.dispose();
    expect(mark.polygonOffset).toBe(true);   // the second control still holds it
    two.dispose();
    expect(mark.polygonOffset).toBe(false);
    one.dispose(); two.dispose();   // a repeated dispose is harmless
    expect(mark.polygonOffset).toBe(false);
  });
});
