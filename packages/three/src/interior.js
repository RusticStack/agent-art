// @ts-check
// Interiors for Agent Art rooms and buildings (package T3): what the exporter writes for rooms, made live.
//   - area lights: every light_<n> node whose extras.light.type is "area" (panels, strip lights with as:"area", the
//     room bounce fill) becomes a three.js RectAreaLight of the exported size, facing its dir, in its colour; the
//     RectAreaLight uniforms are set up once (RectAreaLightUniformsLib) and only MeshStandard / Physical materials
//     receive them, like any RectAreaLight;
//   - per-room fog: every interior_<n> node (extras.marker "interior", data {box, haze?, bounce?, lights}) is a room box;
//     update(camera) sets scene.fog to that room's haze (FogExp2, colour and density from the marker) while the camera
//     is inside it, and puts the scene's own fog back outside every room. volumes:true also adds a faint haze box per room
//     (back faces, additive, no depth write) so the air reads from outside too;
//   - moving parts: door leaves and facade groups (named nodes whose origin is their pivot: room door<k>_<j> leaves,
//     drawn groups such as shutters) open and close by their pivots: open(match, amount 0..1) sets a target, update()
//     eases toward it; a door turns about its node's y, other groups follow their rule (axis + angle, or slide).
//
// Optional and separate: import it from '@rusticstack/agent-art-three/interior' (not in the package index, nothing of it
// is in the viewers).
//   const inside = createInterior(scene, { root: place.scene, tier: 'medium' });
//   each frame: inside.update(camera, dt);       // fog by room, doors easing
//   inside.open(/door/, 1);                       // open every door leaf; inside.open('cabin_door0_0', 0) shuts one
//   inside.dispose();                             // removes the lights and volumes, puts the fog back
import { RectAreaLight, Color, FogExp2, Box3, Vector3, Mesh, BoxGeometry, MeshBasicMaterial, AdditiveBlending, BackSide, Group } from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { createGlowLights } from './glow.js';

/** @typedef {'low' | 'medium' | 'high'} InteriorTier */
/** Area lights kept per tier (the brightest first); the rest stay as emissive panels in the glb. */
export const INTERIOR_TIERS = { low: 4, medium: 12, high: 32 };
/** Door leaves by default: room door leaves (door<k>_<j>) and any node named like a door. */
export const DOOR_RE = /(^|_)door\d+_\d+$/;

/**
 * @typedef {object} GroupRule
 * @property {RegExp | string} match Node name (exact) or pattern.
 * @property {'x' | 'y' | 'z'} [axis] Turn axis in the node's own frame. Default 'y'.
 * @property {number} [angle] Degrees at open = 1. Default 90 (doors), -80 for other turning groups.
 * @property {[number, number, number]} [slide] Slide by this offset (metres, node's parent frame) instead of turning.
 */
/**
 * @typedef {object} InteriorOptions
 * @property {any} [root] Where to look for the exported nodes. Default the scene.
 * @property {InteriorTier} [tier] How many area lights become RectAreaLights. Default medium.
 * @property {number} [intensity] Scales every area light (extras.light.intensity x this x 4). Default 1.
 * @property {boolean} [fog] Per-room fog in update(camera). Default true.
 * @property {number} [fogScale] Scales the marker's haze density. Default 1.
 * @property {boolean} [volumes] A faint haze box per room with haze. Default false.
 * @property {GroupRule[]} [groups] Moving groups besides the door leaves (shutters, hatches ...).
 * @property {number} [speed] Opening speed, share of the travel per second. Default 1.5.
 * @property {boolean | import('./glow.js').GlowOptions} [glow] X13: small emissive lamps and screens light what is near them (createGlowLights
 *   on root: one bounded point light per emissive group, brightest first). Default false.
 */
/**
 * @typedef {object} InteriorRoom
 * @property {string} name Marker node name.
 * @property {any} box World box (Box3).
 * @property {{ color: string, density: number } | null} haze
 * @property {number} lights Lights the room declared.
 */
/**
 * @typedef {object} InteriorMover
 * @property {any} node The moving node.
 * @property {'turn' | 'slide'} mode
 * @property {number} amount Current opening 0..1.
 * @property {number} target Where it is going.
 */
/**
 * @typedef {object} InteriorControl
 * @property {any} group What createInterior added (lights, volumes).
 * @property {any[]} lights The RectAreaLights.
 * @property {number} areaFound Area light nodes found (lights.length may be fewer: tier).
 * @property {InteriorRoom[]} rooms
 * @property {InteriorMover[]} movers Door leaves and moving groups.
 * @property {(camera?: any, dt?: number) => (InteriorRoom | null)} update Fog of the room the camera is in; eases movers. -> that room
 * @property {(match?: RegExp | string, amount?: number) => number} open Set the target opening of matching movers (default all doors, 1). -> how many
 * @property {() => void} dispose Remove what it added, put the fog and the movers back.
 */

const toRad = Math.PI / 180;
/** Every node under root with its world matrix current. @param {any} root @returns {any[]} */
function nodes(root) {
  /** @type {any[]} */
  const out = [];
  root.updateMatrixWorld?.(true);
  root.traverse((/** @type {any} */ o) => { out.push(o); });
  return out;
}
/** @param {RegExp | string} m @param {string} name */
const named = (m, name) => (typeof m === 'string' ? name === m : m.test(name));

/**
 * Turn exported area lights, interior markers and moving groups under root into live three.js objects.
 * @param {any} scene The scene (fog is set on it; lights go under a group added to it).
 * @param {InteriorOptions} [o]
 * @returns {InteriorControl}
 */
export function createInterior(scene, o = {}) {
  const root = o.root ?? scene, all = nodes(root), group = new Group();
  const glow = o.glow ? createGlowLights(root, o.glow === true ? {} : o.glow) : null;
  group.name = 'aa_interior';
  scene.add(group);
  // area lights: brightest first, up to the tier's count
  const tier = INTERIOR_TIERS[o.tier ?? 'medium'] ?? INTERIOR_TIERS.medium, k = (o.intensity ?? 1) * 4;
  const found = all.filter((n) => n.userData?.light?.type === 'area');
  /** @type {any[]} */
  const lights = [];
  if (found.length) RectAreaLightUniformsLib.init();
  for (const n of found.slice().sort((a, b) => (b.userData.light.intensity ?? 1) - (a.userData.light.intensity ?? 1)).slice(0, tier)) {
    const L = n.userData.light, size = Array.isArray(L.size) ? L.size : [1, 1], s = new Vector3(), q = n.getWorldScale?.(s) ?? s.set(1, 1, 1);
    const light = new RectAreaLight(new Color(L.color ?? '#ffffff'), (L.intensity ?? 1) * k, size[0] * (q.x || 1), size[1] * (q.z || q.y || 1));
    const p = n.getWorldPosition(new Vector3()), d = new Vector3(...(Array.isArray(L.dir) ? L.dir : [0, -1, 0])).normalize();
    light.position.copy(p);
    if (Math.abs(d.y) > 0.99) light.up.set(0, 0, 1);
    light.lookAt(p.clone().add(d));
    light.name = `${n.name}_area`;
    light.userData.source = n.name;
    group.add(light); lights.push(light);
  }
  // rooms from the interior markers (box in the model's frame: through the marker's parent)
  /** @type {InteriorRoom[]} */
  const rooms = [];
  for (const n of all) {
    const m = n.userData;
    if (!m || m.marker !== 'interior' || !Array.isArray(m.box) || m.box.length !== 6) continue;
    const P = n.parent ?? root, a = P.localToWorld(new Vector3(m.box[0], m.box[1], m.box[2])), b = P.localToWorld(new Vector3(m.box[3], m.box[4], m.box[5]));
    const box = new Box3().setFromPoints([a, b]);
    const haze = m.haze && typeof m.haze === 'object' ? { color: String(m.haze.color ?? '#9aa4b0'), density: Number(m.haze.density ?? 0.06) } : null;
    rooms.push({ name: n.name, box, haze, lights: Number(m.lights ?? 0) });
    if (o.volumes && haze) {
      const sz = box.getSize(new Vector3()), c = box.getCenter(new Vector3());
      const vol = new Mesh(new BoxGeometry(sz.x, sz.y, sz.z), new MeshBasicMaterial({ color: new Color(haze.color), transparent: true, opacity: Math.min(0.35, haze.density * 2), blending: AdditiveBlending, depthWrite: false, side: BackSide }));
      vol.position.copy(c); vol.name = `${n.name}_haze`; vol.renderOrder = 2;
      group.add(vol);
    }
  }
  // movers: door leaves and drawn groups, by their pivots (the node origin)
  /** @type {(GroupRule & {door?: boolean})[]} */
  const rules = [{ match: DOOR_RE, axis: 'y', angle: 90, door: true }, ...(o.groups ?? [])];
  /** @type {(InteriorMover & {rule: any, base: any})[]} */
  const movers = [];
  for (const n of all) {
    if (!n.name || n === root) continue;
    const rule = rules.find((r) => named(r.match, n.name));
    if (!rule) continue;
    movers.push({ node: n, mode: rule.slide ? 'slide' : 'turn', amount: 0, target: 0, rule, base: { rot: n.rotation.clone(), pos: n.position.clone() } });
  }
  const fog0 = scene.fog ?? null, fogs = new Map();
  const speed = o.speed ?? 1.5;
  /** @param {any} M @param {number} t */
  const pose = (M, t) => {
    M.amount = t;
    if (M.mode === 'slide') { const s = M.rule.slide; M.node.position.set(M.base.pos.x + s[0] * t, M.base.pos.y + s[1] * t, M.base.pos.z + s[2] * t); return; }
    const ax = M.rule.axis ?? 'y', ang = (M.rule.angle ?? (M.rule.door ? 90 : -80)) * toRad * t;
    M.node.rotation.copy(M.base.rot);
    M.node.rotation[ax] = M.base.rot[ax] + ang;
  };
  return {
    group, lights, areaFound: found.length, rooms, movers,
    update(camera, dt = 1 / 60) {
      for (const M of movers) if (M.amount !== M.target) { const step = speed * dt, d = M.target - M.amount; pose(M, Math.abs(d) <= step ? M.target : M.amount + Math.sign(d) * step); }
      if (o.fog === false || !camera) return null;
      const at = camera.getWorldPosition ? camera.getWorldPosition(new Vector3()) : camera.position;
      const room = rooms.find((r) => r.haze && r.box.containsPoint(at)) ?? null;
      if (room && room.haze) {
        if (!fogs.has(room.name)) fogs.set(room.name, new FogExp2(new Color(room.haze.color).getHex(), room.haze.density * (o.fogScale ?? 1)));
        scene.fog = fogs.get(room.name);
      } else scene.fog = fog0;
      return room;
    },
    open(match = DOOR_RE, amount = 1) {
      let n = 0;
      for (const M of movers) if (named(match, M.node.name)) { M.target = Math.max(0, Math.min(1, amount)); n++; }
      return n;
    },
    dispose() {
      glow?.dispose();
      for (const M of movers) pose(M, 0);
      scene.fog = fog0;
      group.traverse((c) => { if (/** @type {any} */ (c).geometry) { /** @type {any} */ (c).geometry.dispose(); /** @type {any} */ (c).material.dispose(); } });
      for (const L of lights) L.dispose?.();
      group.removeFromParent();
    },
  };
}
