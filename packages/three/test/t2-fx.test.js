// @ts-nocheck
// T2 runtime effects: an fx marker bound to a socket plays on that socket (F2), soft smoke has a faded core and a
// larger shell (F3), the grade puts its passes back on the PostFX's new composer after a context restore (F4).
import { describe, expect, it } from 'vitest';
import { Group, Object3D, PerspectiveCamera } from 'three';
import { createFX, createFXFromModel } from '../src/fx.js';
import { attachGrade } from '../src/grade.js';
import { attachRenderer, detachRenderer } from '../src/registry.js';
import { onContextRestored } from '../src/state.js';

describe('T2 runtime effects', () => {
  it('F2: a marker with fx.socket mounts on the socket node, not on the marker', () => {
    const root = new Group(), sock = new Object3D(), marker = new Object3D();
    sock.name = 'muzzle'; sock.userData.socket = 'muzzle'; sock.position.set(0, 0, 2);
    marker.userData = { marker: 'fx', fx: { kind: 'flash', socket: 'muzzle' }, dir: [0, 1, 0] };
    root.add(sock, marker);
    const set = createFXFromModel(root);
    expect(set.effects.length).toBe(1);
    expect(sock.children.length).toBe(1);
    expect(marker.children.length).toBe(0);
    set.dispose();
    expect(sock.children.length).toBe(0);
  });

  it('F3: soft solid pieces get a transparent core and a shell; additive ignores it', () => {
    const p = new Group(), hard = createFX(p, { kind: 'smoke', t: 1, seed: 2 }), soft = createFX(new Group(), { kind: 'smoke', t: 1, seed: 2, soft: 0.8 });
    expect(soft.group.children.length).toBe(hard.group.children.length + 1);
    const core = soft.mesh, shell = soft.group.children.find((c) => c.name.endsWith('_soft'));
    expect(core.material.transparent && core.material.opacity < 1).toBe(true);
    expect(shell.material.opacity).toBeCloseTo(0.24, 5);
    expect(shell.count).toBe(core.count);
    expect(createFX(new Group(), { kind: 'exhaust', soft: 1 }).group.children.some((c) => c.name.endsWith('_soft'))).toBe(false);
    soft.dispose(); hard.dispose();
  });

  it('F4: after a context restore the grade passes are on the new composer (before its output pass)', async () => {
    const renderer = { domElement: new EventTarget(), setClearColor() {}, getClearColor() {}, getClearAlpha: () => 1 };
    attachRenderer(renderer);
    const mk = () => { const out = { name: 'out' }, passes = [{ name: 'render' }, out]; return { renderer, passes, out, insertPass(q, i) { passes.splice(i, 0, q); }, removePass(q) { const i = passes.indexOf(q); if (i >= 0) passes.splice(i, 1); } }; };
    let composer = mk();
    const fx = { get composer() { return composer; } };
    // the PostFX subscribes first (at creation) and makes a new composer on a restore
    onContextRestored(renderer, () => { composer = mk(); });
    const g = await attachGrade(fx, { grade: 'dusk', vignette: 0.5 }, { camera: new PerspectiveCamera() });
    expect(composer.passes.length).toBe(3);
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(composer.passes.length).toBe(3);
    expect(composer.passes[2]).toBe(composer.out);
    expect(composer.passes[1].uniforms.uVignette.value).toBe(0.5);
    g.detach();
    expect(composer.passes.length).toBe(2);
    // detached: a later restore adds nothing
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'));
    expect(composer.passes.length).toBe(2);
    detachRenderer(renderer);
  });
});
