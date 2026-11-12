// Presentation stages (RL1): createSet (hangar_floor, studio, pad, void), createLightRig, the floor's specular patch and
// dispose. Real three objects, no GPU (the preview's browser tests draw them).
import { describe, expect, it } from 'vitest';
import { Box3, Group, Mesh, MeshStandardMaterial, BoxGeometry, ShaderLib, Vector3 } from 'three';
import { createSet, createLightRig, resolveSet, resolveLights, SET_KINDS, LOOK_STAGES } from '../src/stage.js';

const bounds = new Box3(new Vector3(-1, 0.2, -2), new Vector3(1, 1.2, 2));
const names = (/** @type {Group} */ g) => g.children.map((c) => c.name);

describe('createSet', () => {
  it('builds each kind around the bounds: floor at the lowest point, helpers only, not the model', () => {
    expect(SET_KINDS).toEqual(['hangar_floor', 'studio', 'pad', 'void']);
    const h = createSet('hangar_floor', { bounds });
    expect(names(h.group)).toEqual(['set_floor', 'set_markings', 'set_contact']);
    const info = h.info();
    expect(info.kind).toBe('hangar_floor');
    expect(info.markings).toBe(3);
    expect(info.floor_y).toBeLessThan(0.2);
    expect(info.radius).toBeGreaterThanOrEqual(12);
    let helpers = true; h.group.traverse((o) => { if (!o.userData.helper) helpers = false; });
    expect(helpers).toBe(true);
    expect(names(createSet('studio', { bounds }).group)).toEqual(['set_backdrop', 'set_contact']);
    expect(names(createSet('pad', { bounds }).group)).toEqual(['set_floor', 'set_markings', 'set_contact']);
    expect(names(createSet('void', { bounds }).group)).toEqual([]);
    expect(names(createSet({ kind: 'studio', contact: 0 }, { bounds }).group)).toEqual(['set_backdrop']);
  });
  it('the floor keeps 8 % of direct specular (no glare from a low rim light); shadow off is honoured; dispose detaches', () => {
    const h = createSet({ kind: 'hangar_floor', shadow: false }, { bounds });
    const floor = /** @type {Mesh} */ (h.group.children[0]);
    expect(floor.receiveShadow).toBe(false);
    const sh = { fragmentShader: ShaderLib.physical.fragmentShader, vertexShader: '', uniforms: {} };
    /** @type {any} */ (floor.material).onBeforeCompile(sh, null);
    expect(sh.fragmentShader).toContain('reflectedLight.directSpecular *= 0.08;');
    const parent = new Group(); parent.add(h.group);
    h.dispose();
    expect(parent.children.length).toBe(0);
  });
  it('markings come from the description; errors name the field', () => {
    const p = createSet({ kind: 'pad', markings: [{ kind: 'box', at: [0, 0], size: [3, 2], w: 0.1 }] }, { bounds });
    expect(p.info().markings).toBe(1);
    expect(() => createSet({ kind: 'pad', markings: [{ kind: 'arrow' }] })).toThrow(/kind must be one of line, box, ring, stripe/);
  });
});

describe('createLightRig', () => {
  it('directional lights aim at the box centre, point / spot lights sit at their position; two shadows at most', () => {
    const rig = createLightRig([
      { name: 'kicker', azimuth: 90, elevation: 0, intensity: 1, shadow: true },
      { name: 'warm', at: [0, 1, 0], color: '#ff9a40', intensity: 30, range: 2, shadow: true },
      { name: 'spot', kind: 'spot', at: [0, 3, 0], cone: 30, shadow: true },
    ], { bounds });
    expect(rig.lights.map((l) => l.name)).toEqual(['light_kicker', 'light_warm', 'light_spot']);
    expect(rig.lights.map((l) => l.castShadow)).toEqual([true, true, false]);
    const k = /** @type {any} */ (rig.lights[0]);
    expect(k.position.x).toBeGreaterThan(1);
    expect(k.target.position.toArray()).toEqual([0, 0.7, 0]);
    expect(/** @type {any} */ (rig.lights[1]).distance).toBe(2);
    const model = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    rig.castFrom([model]);
    expect(model.castShadow).toBe(true);
    rig.dispose();
  });
  it('the looks bring their stage; resolve functions are re-exported', () => {
    expect(Object.keys(LOOK_STAGES)).toEqual(['showroom', 'bay']);
    expect(resolveSet(LOOK_STAGES.bay.set)?.kind).toBe('hangar_floor');
    expect(resolveLights(LOOK_STAGES.showroom.light)[0].name).toBe('kicker');
  });
});
