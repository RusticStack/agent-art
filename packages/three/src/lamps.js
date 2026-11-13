// @ts-check
// Lamps for Agent Art places (package E5): a place's lamps light its paving and the faces of the people on it at
// night. Every `light` part of a model exports an empty node light_<n> with extras.light {type, color, intensity,
// range (m), dir?, angle?} (three's GLTFLoader keeps it in object.userData.light); placed and instanced models carry
// theirs in world space. createLamps reads them and adds, cheapest first:
//   - a warm pool on the floor under every lamp: one instanced, additive disc with a soft radial falloff (generated
//     here, no texture file), on the first upward surface below the lamp (paving, a deck, the floor under a canopy);
//     a light that points up (an uplight at a tree) gets a small, bright pool at its foot instead;
//   - a few real three.js point lights, moved to the lamps nearest the camera on update(camera), so faces, benches
//     and tree trunks near the viewer are lit too. Their number is fixed per tier (no shader recompiles when they move).
// Cost per tier (forward renderer): low 2 point lights, medium 6, high 12; no shadows; pools: 1 draw call, 2 triangles
// per lamp. The level (0..1) scales everything: 1 at night, about 0.4 at dusk, 0 at noon (lampLevel(env.params)).
//
// Optional and separate: import it from '@rusticstack/agent-art-three/lamps' (not in the package index).
//   const lamps = createLamps(scene, { tier: 'medium', level: lampLevel(env.params) });
//   each frame (or when the camera moves): lamps.update(camera);
//   lamps.dispose();   // removes what it added
import {
  AdditiveBlending, Color, DataTexture, Group, InstancedMesh, LinearFilter, Matrix4, MeshBasicMaterial, PlaneGeometry,
  PointLight, Quaternion, Raycaster, RGBAFormat, Vector3, Box3,
} from 'three';

/** @typedef {'low' | 'medium' | 'high'} LampTier */
/** Real point lights per tier (the rest of the lamps are lit by their pools only). */
export const LAMP_TIERS = { low: 2, medium: 6, high: 12 };
/** A lamp without a colour: about 3000 K. */
export const WARM = '#ffb870';

/**
 * @typedef {object} Lamp
 * @property {Vector3} pos World position of the light.
 * @property {Color} color
 * @property {number} intensity extras.light intensity (1 = a street lamp head).
 * @property {number} range Reach in metres.
 * @property {boolean} up The light points up (an uplight): a small pool at its foot.
 * @property {number | null} floor Height of the surface under it (null: nothing under it, no pool).
 */
/**
 * @typedef {object} LampControl
 * @property {Group} group What createLamps added (under root).
 * @property {Lamp[]} lamps Every lamp found.
 * @property {number} lights Real point lights (fixed per tier).
 * @property {number} pools Lamps with a floor pool.
 * @property {(camera?: import('three').Camera) => void} update Move the real lights to the lamps nearest the camera.
 * @property {(level: number) => void} setLevel 0 = off (noon), 1 = night.
 * @property {() => { lamps: number, lights: number, pools: number, draw_calls: number, level: number }} info
 * @property {() => void} dispose Remove and free everything createLamps made.
 */

/**
 * How much the lamps show under an environment (E6 params): 1 at night, a share at dusk and golden hour by the sun's
 * height, 0 in daylight.
 * @param {{ name?: string, stars?: number, sun?: { elevation?: number } } | null | undefined} params
 */
export function lampLevel(params) {
  if (!params) return 0;
  if (params.name === 'night' || (params.stars ?? 0) >= 0.5) return 1;
  const el = params.sun?.elevation ?? 90;
  return Math.max(0, Math.min(1, (14 - el) / 14)) * 0.55;
}

/** A soft round falloff (white, alpha), 64 x 64, made in code. */
function falloff() {
  const N = 64, data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5) / N * 2 - 1, y = (j + 0.5) / N * 2 - 1, r = Math.min(1, Math.hypot(x, y));
    const a = Math.pow(1 - r * r, 2.2) * (0.75 + 0.25 * (1 - r)); // a bright centre, a long soft edge
    const k = (j * N + i) * 4;
    data[k] = data[k + 1] = data[k + 2] = 255; data[k + 3] = Math.round(255 * a);
  }
  const t = new DataTexture(data, N, N, RGBAFormat);
  t.magFilter = LinearFilter; t.minFilter = LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}

/**
 * Light the place's lamps. Reads every object with userData.light under root.
 * @param {import('three').Object3D} root
 * @param {{ tier?: LampTier, maxLights?: number, intensity?: number, level?: number, camera?: import('three').Camera }} [opts]
 * @returns {LampControl}
 */
export function createLamps(root, opts = {}) {
  const tier = opts.tier ?? 'medium';
  const gain = Math.max(0, Number.isFinite(opts.intensity) ? /** @type {number} */ (opts.intensity) : 1);
  root.updateMatrixWorld(true);
  /** @type {Lamp[]} */
  const lamps = [];
  /** @type {import('three').Mesh[]} */
  const meshes = [];
  root.traverse((o) => {
    const anyO = /** @type {any} */ (o);
    if (anyO.isMesh && anyO.visible !== false && !anyO.userData?.aaLeaves) meshes.push(anyO);
    const L = o.userData?.light;
    if (!L || anyO.isLight) return;
    const I = Number(L.intensity ?? 1);
    if (!(I > 0)) return;
    const pos = o.getWorldPosition(new Vector3());
    if (![pos.x, pos.y, pos.z].every(Number.isFinite)) return;
    let up = false;
    if (Array.isArray(L.dir)) {
      const d = new Vector3(...L.dir.map(Number)).transformDirection(o.matrixWorld);
      up = d.y > 0.3;
    }
    lamps.push({ pos, color: new Color(typeof L.color === 'string' ? L.color : WARM), intensity: I, range: Math.max(1, Number(L.range) || 8), up, floor: null });
  });
  // the floor under each lamp: the first upward surface more than 0.3 m below it (its own head and post are skipped;
  // an uplight takes the surface right under it)
  const boxes = meshes.map((m) => new Box3().setFromObject(m));
  const ray = new Raycaster(), down = new Vector3(0, -1, 0), nrm = new Vector3();
  for (const L of lamps) {
    const cand = meshes.filter((_, i) => { const b = boxes[i]; return L.pos.x >= b.min.x - 1e-3 && L.pos.x <= b.max.x + 1e-3 && L.pos.z >= b.min.z - 1e-3 && L.pos.z <= b.max.z + 1e-3 && b.min.y < L.pos.y; });
    ray.set(L.pos, down); ray.far = Math.max(12, L.range * 1.5);
    for (const h of ray.intersectObjects(cand, false)) {
      if (h.distance < (L.up ? 0 : 0.3) || !h.face) continue; // (an uplight sits at its foot)
      nrm.copy(h.face.normal).transformDirection(h.object.matrixWorld);
      if (nrm.y > 0.6) { L.floor = h.point.y; break; }
    }
  }
  const group = new Group();
  group.name = 'aa_lamps';
  group.userData.helper = true;
  // pools: one instanced disc per lamp with a floor
  const lit = lamps.filter((L) => L.floor !== null);
  const tex = falloff();
  const geo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const mat = new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: AdditiveBlending, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  mat.name = 'aa_lamp_pool';
  /** @type {InstancedMesh | null} */
  let pools = null;
  const col = new Color();
  /** @type {number[]} */
  const poolK = [];
  if (lit.length) {
    pools = new InstancedMesh(geo, mat, lit.length);
    pools.name = 'aa_lamp_pools';
    pools.castShadow = false; pools.receiveShadow = false;
    const M = new Matrix4(), q = new Quaternion(), s = new Vector3(), p = new Vector3();
    lit.forEach((L, i) => {
      const h = Math.max(0.2, L.pos.y - /** @type {number} */ (L.floor));
      // a lamp lights a disc about its height across (a street lamp 5 m up: about 3.5 m round), an uplight a small one
      const r = L.up ? Math.min(1.4, 0.6 + 0.2 * L.range) : Math.min(L.range * 0.7, 9, Math.max(0.9, 0.6 * h + 0.6));
      poolK[i] = (L.up ? 0.8 : 0.5) * Math.min(2, Math.max(0.35, L.intensity));
      p.set(L.pos.x, /** @type {number} */ (L.floor) + 0.02, L.pos.z); s.set(2 * r, 1, 2 * r);
      pools?.setMatrixAt(i, M.compose(p, q, s));
      pools?.setColorAt(i, col.copy(L.color).multiplyScalar(poolK[i]));
    });
    pools.instanceMatrix.needsUpdate = true;
    if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
    pools.computeBoundingSphere();
    group.add(pools);
  }
  // real lights: a fixed number, moved to the nearest lamps
  const n = Math.min(lamps.length, Math.max(0, Math.round(opts.maxLights ?? LAMP_TIERS[tier] ?? LAMP_TIERS.medium)));
  /** @type {PointLight[]} */
  const lights = [];
  for (let i = 0; i < n; i++) {
    const pl = new PointLight(0xffffff, 0, 10, 2);
    pl.name = `aa_lamp_light_${i}`; pl.castShadow = false;
    lights.push(pl); group.add(pl);
  }
  const dropOpt = Number.isFinite(/** @type {any} */ (opts).drop) ? Math.max(0, /** @type {any} */ (opts).drop) : null;
  let level = Math.max(0, Math.min(1, opts.level ?? 1));
  /** @type {number[]} */
  let picked = [];
  const cam = new Vector3();
  const place = () => {
    lights.forEach((pl, i) => {
      const L = lamps[picked[i]];
      if (!L) { pl.intensity = 0; return; }
      // below the head, so the floor and the faces under it are lit (candela; decay 2). Z3 (limit P4): a quarter of the
      // way down, not 0.15 m under the head: at 0.15 m the lamp's own head and arm took some 1000 x the light of the
      // floor and bloomed into a flare when the camera stood near (opts.drop:0.15 = the old place).
      const h0 = Math.max(0.5, L.pos.y - (L.floor ?? L.pos.y - 3));
      const drop = L.up ? 0 : dropOpt ?? Math.max(0.15, Math.min(1.5, 0.25 * h0));
      pl.position.set(L.pos.x, L.pos.y - (L.up ? -0.3 : drop), L.pos.z);
      pl.color.copy(L.color);
      pl.distance = L.range * 1.6;
      // about 0.5 (three's irradiance units) on the floor under a lamp of any height: the height squared
      const h = Math.max(0.5, h0 - (drop > 0.15 ? drop : 0));
      pl.intensity = level * gain * (L.up ? 1.5 : 0.45) * Math.min(2, L.intensity) * Math.min(64, h * h);
    });
    // a lamp with a real light keeps a fainter pool (the light lights the floor itself; no double glow)
    if (pools) {
      const real = new Set(picked);
      lit.forEach((L, i) => pools?.setColorAt(i, col.copy(L.color).multiplyScalar(poolK[i] * (real.has(lamps.indexOf(L)) && level > 0 ? 0.45 : 1))));
      if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
    }
  };
  const ctl = {
    group, lamps, lights: n, pools: lit.length,
    /** @param {import('three').Camera} [camera] */
    update(camera) {
      if (camera) camera.getWorldPosition(cam); else cam.set(0, 0, 0);
      if (![cam.x, cam.y, cam.z].every(Number.isFinite)) return;
      picked = lamps.map((L, i) => [L.pos.distanceToSquared(cam), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, n).map((x) => x[1]);
      place();
    },
    /** @param {number} l */
    setLevel(l) {
      level = Math.max(0, Math.min(1, Number.isFinite(l) ? l : 0));
      mat.color.setScalar(level * gain);
      group.visible = level > 0;
      place();
    },
    info: () => ({ lamps: lamps.length, lights: n, pools: lit.length, draw_calls: pools ? 1 : 0, level }),
    dispose() {
      group.removeFromParent();
      for (const pl of lights) pl.dispose();
      pools?.dispose(); geo.dispose(); mat.dispose(); tex.dispose();
      lights.length = 0;
    },
  };
  root.add(group);
  ctl.setLevel(level);
  ctl.update(opts.camera);
  return ctl;
}
