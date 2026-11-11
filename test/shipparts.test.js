// V1 + V3 ship parts: airfoil wings with volume, oleo gear that reaches the ground (level stance),
// engines on mounts that clear the hull, framed canopies, anchors, livery roles and the value /
// contrast rules, the clean surface. Fixtures are small hand-written ships (px; smooth where noted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { buildModel } from '../src/model3d.js';
import { expandDef } from '../src/kitparts.js';
import { wingPlan, sectionY, stations, airfoil, MIN_TC, AIRFOILS, stationAt, wingPoint } from '../src/shipwing.js';
import { liveryOf, liveryCheck, lightness, deltaE, hullYAt, SCHEMES, BACKDROP_L, VALUE_RULES, shipNeeds } from '../src/shipkit.js';
import { helpText } from '../src/docs.js';
import { hullSurface } from '../src/hull.js';
import { toInternal } from '../src/model/style.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-shipparts-'));
const engine = () => new Engine({ home: tmp() });
const texCtx = () => {
  const cache = new Map();
  const tex = (ref) => { const k = typeof ref === 'string' ? ref : JSON.stringify(ref); if (!cache.has(k)) cache.set(k, { key: k, name: k, width: 8, height: 8, data: new Uint8ClampedArray(256).fill(160) }); return cache.get(k); };
  return { tex, getModel: () => { throw new Error('no models'); } };
};
const build = (parts, extra = {}) => buildModel({ name: 't', parts, ...extra }, texCtx());
/** Every vertex of a built mesh as [x,y,z] (model px). */
const verts = (mesh) => { const out = []; for (const g of mesh.groups.values()) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]); return out; };
const POD = { type: 'hull', id: 'pod', name: 'pod', length: 200, at: [0, 50, 0], plan: [[0, 10], [0.2, 26], [0.6, 28], [0.85, 18], [1, 4]], profile: [[0, 30, 14], [0.25, 48, 0], [0.6, 52, 0], [0.9, 30, 10], [1, 20, 16]], section: 'soft_box', color: '@base' };

// ---------- wings ----------
test('airfoil: the section is never thinner than the minimum (every section, tip shape and window), and too thin is refused with the fix', () => {
  for (const section of AIRFOILS) for (const tip_shape of ['square', 'rounded', 'raked']) {
    const P = wingPlan({ span: 100, root: 60, tip: 20, section, tip_shape });
    for (const st of stations(P)) {
      let t = 0;
      for (let i = 0; i <= 40; i++) { const [u, l] = sectionY(P, i / 40, st.tc); t = Math.max(t, u - l); }
      assert.ok(t >= MIN_TC * 0.999, `${section}/${tip_shape}: thickness ${t} of the chord at x ${st.x}`);
    }
  }
  assert.throws(() => wingPlan({ thickness: 0.03 }), /under 0\.04.*Use 0\.08-0\.14/);
  assert.throws(() => wingPlan({ tip_thickness: 0.02 }), /tip_thickness/);
  assert.throws(() => wingPlan({ chord: 40 }), /knot list/);
  // defaults: 11 % at the root, a real volume in the mesh (front view: the root is a slab, not a line)
  const m = airfoil({ span: 100, root: 60, tip: 24 }, texCtx());
  const root = verts(m).filter((v) => Math.abs(v[0]) < 1e-6);
  const thick = Math.max(...root.map((v) => v[1])) - Math.min(...root.map((v) => v[1]));
  assert.ok(Math.abs(thick - 0.11 * 60) < 0.2, `root thickness ${thick} = 11 % of 60`);
});

test('ship_wing: both sides mirror exactly, dihedral lifts the tip, control surfaces are named parts with hinge pivots and a clip', () => {
  const def = { parts: [{ type: 'ship_wing', name: 'wing', at: [0, 40, 0], root_x: 20, span: 120, root: 80, tip: 30, sweep: 30, dihedral: 6, surfaces: { flap: [0.1, 0.45], aileron: [0.55, 0.88] } }] };
  const x = expandDef(def);
  const names = x.parts.map((p) => p.name).filter(Boolean);
  for (const n of ['wing.l', 'wing.r', 'wing.l.flap', 'wing.l.aileron', 'wing.r.flap', 'wing.r.aileron']) assert.ok(names.includes(n), `node ${n}`);
  for (const n of ['wing.l.flap', 'wing.r.aileron']) assert.ok(Array.isArray(x.parts.find((p) => p.name === n).pivot), `${n} hinges on a pivot`);
  assert.ok(x.clips.control_check, 'control surface clip');
  const A = x._expanded.ship.anchors;
  assert.deepEqual(A['wing_r.tip'], [-A['wing_l.tip'][0], A['wing_l.tip'][1], A['wing_l.tip'][2]], 'tips mirror about x = 0');
  assert.ok(A['wing_l.tip'][1] > A['wing_l.root'][1] + 120 * Math.sin(6 * Math.PI / 180) * 0.9, 'dihedral raises the tip');
  // the built mesh is symmetric: the right flap lands mirrored (pivot-scale), not mirrored about its hinge
  const b = build(def.parts);
  const V = verts(b.mesh), maxX = Math.max(...V.map((v) => v[0])), minX = Math.min(...V.map((v) => v[0]));
  assert.ok(Math.abs(maxX + minX) < 0.05, `symmetric span ${minX}..${maxX}`);
  assert.throws(() => expandDef({ parts: [{ type: 'ship_wing', surfaces: { flap: [0.2, 0.5], aileron: [0.4, 0.9] } }] }), /overlap/);
});

test('ship_fin and tip shapes: a vertical fin, a winglet with its anchor, rounded and raked tips reach past the span', () => {
  const x = expandDef({ parts: [{ type: 'ship_fin', id: 'fin', at: [0, 60, -50] }, { type: 'ship_wing', id: 'w', span: 80, root: 50, tip_shape: 'winglet', at: [0, 30, 0] }] });
  const A = x._expanded.ship.anchors;
  assert.ok(A['fin.tip'][1] - A['fin.root'][1] > 35, 'the fin stands up (dihedral 90)');
  assert.ok(Math.abs(A['fin.tip'][0]) < 1e-6);
  assert.ok(A['w_l.winglet_tip'][1] > A['w_l.tip'][1] + 10, 'the winglet turns up at the tip');
  for (const tip_shape of ['rounded', 'raked']) {
    const V = verts(build([{ type: 'ship_wing', side: 'left', span: 80, root: 50, tip: 24, tip_shape, sweep: 20 }]).mesh);
    assert.ok(Math.max(...V.map((v) => v[0])) > 81, `${tip_shape} tip extends past the span`);
  }
});

// ---------- gear ----------
test('gear_set: every foot reaches the ground and the ship stands level (tricycle, quad, tail; wheel, twin_wheel, pad, skid)', () => {
  for (const [layout, foot] of [['tricycle', 'wheel'], ['quad', 'pad'], ['tail', 'twin_wheel'], ['tricycle', 'skid']]) {
    const parts = [POD, { type: 'gear_set', name: 'gear', hull: 'pod', layout, foot }];
    const b = build(parts), V = verts(b.mesh);
    const minY = Math.min(...V.map((v) => v[1]));
    assert.ok(Math.abs(minY) < 1e-6, `${layout}/${foot}: lowest point ${minY} on the ground`);
    const x = expandDef({ parts });
    const rep = x._expanded.ship.reports[0];
    assert.ok(rep.points.length === (layout === 'quad' ? 4 : 3));
    for (const q of rep.points) {
      assert.equal(q[1], 0);
      // a foot touches the ground at every contact point (a vertex at y 0 within a foot's reach)
      assert.ok(V.some((v) => Math.abs(v[1]) < 1e-4 && Math.hypot(v[0] - q[0], v[2] - q[2]) < 25), `${layout}/${foot}: foot at ${q}`);
    }
    for (let i = 1; i <= rep.points.length; i++) assert.equal(x._expanded.ship.anchors[`gear_${i}.contact`][1], 0, 'contact anchors on the ground');
  }
  const e = engine();
  const r = e.run('model_create', { name: 's', unwrap: false, parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod' }] });
  assert.match(r.ship.stance_gear, /^3 legs \(tricycle\): every foot at y 0 px \(level\); wheelbase [\d.]+ px, track [\d.]+ px; struts [\d.]+ px-[\d.]+ px long, [\d.]+ px thick; centre of mass z -?[\d.]+ px, [\d.]+ px ahead of the main legs, [\d.]+ px inside the stance$/);
});

test('ship_gear: sized from the ship (struts about 2.4 % of its length, heavier for heavy ships), named for a retract clip; legs off the hull are refused with the fix', () => {
  const x = expandDef({ parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod', mass: 'heavy' }, { type: 'gear_set', id: 'g2', hull: 'pod', mass: 'light', ground: -40 }] });
  const legs = x.parts.filter((p) => p.type === 'cylinder' && p.name && /^gear_\d$/.test(p.name));
  assert.equal(legs.length, 3);
  for (const l of legs.slice(1)) assert.ok(Math.abs(l.r * 2 - 200 * 0.024 * 1.35) < 0.01, `main strut ${l.r * 2} px across on a 200 px heavy ship`);
  for (const n of ['gear_1.piston', 'gear_1.foot', 'gear_1.door_l']) assert.ok(x.parts.some((p) => p.name === n), n);
  for (const c of ['gear_retract', 'gear_deploy']) assert.ok(x.clips[c], c);
  assert.ok(x._expanded.ship.anchors['g2_1.contact'][1] === -40, 'ground option');
  assert.throws(() => expandDef({ parts: [POD, { type: 'gear_set', hull: 'pod', legs: [[0, 80], [90, -40], [-90, -40]] }] }), /not under the hull.*\[x, y, z\]/);
  assert.throws(() => expandDef({ parts: [POD, { type: 'gear_set', hull: 'pod', legs: [[0, 80], [10, -40]] }] }), /3 or more legs/);
  // one leg by itself: the strut reaches the ground from where the part lands
  const one = build([{ type: 'ship_gear', at: [30, 44, 0], foot: 'pad' }]);
  assert.ok(Math.abs(Math.min(...verts(one.mesh).map((v) => v[1]))) < 1e-6, 'a single leg reaches y 0');
});

// ---------- engines ----------
test('ship_engine: the nacelle clears the hull beyond its mount (pylon, podded, blended, below), anchors at mount and nozzle', () => {
  for (const mount of ['pylon', 'podded', 'blended']) for (const below of [false, true]) {
    const at = below ? { anchor: 'pod.bottom' } : { anchor: 'pod.top' };
    const x = expandDef({ parts: [POD, { type: 'ship_engine', id: 'e', at, mount, below, r: 12, len: 50 }] });
    const A = x._expanded.ship.anchors, m = A['e.mount'], c = A['e.center'];
    const nac = x.parts.find((p) => p.type === 'hull' && p !== x.parts[0] && Math.abs(p.length - 50) < 1e-6);
    const bottom = below ? nac.at[1] + 12 : nac.at[1] - 12; // the nacelle's side facing the hull
    if (below) assert.ok(bottom <= m[1] + 1e-6, `${mount} below: nacelle top ${bottom} under the mount ${m[1]}`);
    else assert.ok(bottom >= m[1] - 1e-6, `${mount}: nacelle bottom ${bottom} above the mount ${m[1]}`);
    assert.ok(Math.abs(c[1] - nac.at[1]) < 1e-6);
    const hullTop = 52 + 50, hullBottom = 50;
    if (!below) assert.ok(bottom >= hullTop - 1e-6, `${mount}: the nacelle sits on, not in, the hull (bottom ${bottom}, hull top ${hullTop})`);
    else assert.ok(bottom <= hullBottom + 1e-6);
    assert.ok(A['e.nozzle'][2] < A['e.intake'][2], 'nozzle aft, intake forward');
  }
  for (const [o, re] of [[{ nacelle: 'oval' }, /nacelle must be/], [{ mount: 'glued' }, /mount must be/], [{ nozzle: 'x' }, /nozzle must be/]]) assert.throws(() => expandDef({ parts: [{ type: 'ship_engine', ...o }] }), re);
  const x = expandDef({ parts: [{ type: 'ship_engine', name: 'eng', nozzle: 'petals' }] });
  assert.ok(x.clips.eng_vector && x.sockets.eng_plume, 'vectoring clip + plume socket');
});

// ---------- canopy ----------
test('ship_canopy: frame bars scale with the canopy (and frame overrides), glass is transparent, tub + seat + lit console inside, hinge clip', () => {
  const bars = (o) => expandDef({ parts: [{ type: 'ship_canopy', ...o }] }).parts.filter((p) => p.type === 'tube');
  // bars grow with the canopy but stay slim (at most 1.4 px = 4.4 cm): a 3 m canopy gets a frame, not a grille
  const a = bars({ len: 40, w: 20, h: 12 }), b = bars({ len: 80, w: 40, h: 24 }), c = bars({ len: 96, w: 48, h: 32 });
  assert.equal(a.length, 3, 'default: the windscreen bow and two sill rails, no ribs');
  assert.ok(a.length === b.length && b[0].r > a[0].r, `bars grow with the canopy (${a[0].r} -> ${b[0].r})`);
  assert.ok(Math.abs(a[0].r - (0.035 * 12 + 0.008 * 40)) < 1e-9);
  assert.ok(c[0].r <= 1.4 && c[0].r / 32 / 3 < 0.016, `a 3 m canopy: bar radius ${c[0].r} px`);
  assert.equal(bars({ frame: 3 })[0].r, 3);
  const x = expandDef({ parts: [{ type: 'ship_canopy', name: 'canopy', bars: 2 }] });
  const glass = x.parts.find((p) => p.name === 'canopy');
  assert.ok(glass.glass && glass.glass.opacity < 0.5 && glass.double_sided, 'see-through shell');
  assert.ok(x.parts.some((p) => p.material?.preset === 'emissive_panel'), 'lit console');
  assert.ok(x.clips.canopy_open && x.sockets.canopy_seat);
  assert.equal(bars({ bars: 2 }).length, 5, 'two ribs + the windscreen bow + two sill rails');
  const A = x._expanded.ship.anchors;
  assert.ok(A['canopy.top'][1] > A['canopy.eye'][1] && A['canopy.eye'][1] > A['canopy.seat'][1]);
});

// ---------- anchors ----------
test('anchors: reported in the reply (names) and info (positions, metres in smooth), usable with at:{anchor, offset}, mirror:"x" swaps sides', () => {
  const parts = [POD, { type: 'ship_wing', name: 'wing', at: [0, 50, 0], root_x: 26, span: 100, root: 70, tip: 28 },
    { type: 'ship_engine', name: 'engine', at: { anchor: 'wing_l.top', offset: [0, 0, -10] }, mirror: 'x', r: 10, len: 44 },
    { type: 'box', id: 'cap', w: 4, h: 4, d: 4, at: { anchor: 'wing_l.tip' }, color: '@accent' }];
  const x = expandDef({ parts });
  const A = x._expanded.ship.anchors;
  const cap = x.parts.find((p) => p.id === 'cap');
  assert.deepEqual(cap.at, A['wing_l.tip'], 'a plain part lands on the anchor');
  assert.equal(cap.color, SCHEMES.ivory.accent, 'roles resolve on any part');
  assert.deepEqual(A['engine_r.mount'], [-A['engine.mount'][0], A['engine.mount'][1], A['engine.mount'][2]], 'mirror:"x" puts the copy engine_r on wing_r');
  assert.ok(Math.abs(A['engine.mount'][2] - (A['wing_l.top'][2] - 10)) < 1e-6, 'offset applied');
  assert.throws(() => expandDef({ parts: [POD, { type: 'box', at: { anchor: 'pod.tipp' } }] }), /pod has nose, tail, top/);
  assert.throws(() => expandDef({ parts: [{ type: 'box', at: { anchor: 'wing_l.tip' } }, { type: 'ship_wing', name: 'wing' }] }), /list the part it refers to first/);
  // replies: names in create, positions in info; smooth = metres
  const e = engine();
  const r = e.run('model_create', { name: 'px', unwrap: false, parts });
  assert.equal(r.ship.anchors.wing_l, 'root root_le root_te tip tip_le tip_te top mid hp_1');
  assert.match(r.ship.anchor_use, /at:\{anchor:/);
  const i = e.run('model_info', { name: 'px' });
  assert.deepEqual(i.ship.anchors['wing_l.tip'], A['wing_l.tip']);
  const M = (v) => v / 32;
  const sp = [{ ...POD, length: M(200), at: [0, M(50), 0], plan: POD.plan.map(([t, w]) => [t, M(w)]), profile: POD.profile.map(([t, a, b]) => [t, M(a), M(b)]) }, { type: 'ship_wing', name: 'wing', at: { anchor: 'pod.bottom', offset: [0, 0, 0] }, root_x: M(26), span: M(100), root: M(70), tip: M(28) }];
  e.run('model_create', { name: 'sm', style: 'smooth', class: 'vehicle_small', unwrap: false, parts: sp });
  const si = e.run('model_info', { name: 'sm' });
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(si.ship.anchors['wing_l.tip'][k] - M(A['wing_l.tip'][k])) < 0.011, `smooth anchor in metres (${si.ship.anchors['wing_l.tip']})`);
});

// ---------- livery and the value rules ----------
test('livery: every named scheme passes the value rules on the mid-grey backdrop; roles and regions resolve', () => {
  for (const [n, roles] of Object.entries(SCHEMES)) assert.deepEqual(liveryCheck(roles).map((w) => w.text), [], `scheme ${n}`);
  const L = liveryOf({ scheme: 'sand', accent: '#ff0000', bands: [0.5], spine: 'secondary' });
  assert.equal(L.roles.accent, '#ff0000');
  assert.equal(L.roles.base, SCHEMES.sand.base);
  assert.throws(() => liveryOf({ scheme: 'pink' }), /unknown: ivory\|sand/);
  assert.throws(() => liveryOf({ base: 'white' }), /#rrggbb/);
  assert.throws(() => liveryOf({ nose: 'gold' }), /must be a role/);
  // regions: nose band, a band and a spine stripe on the longest base hull
  const x = expandDef({ livery: { scheme: 'sand', bands: [0.5], spine: 'secondary' }, parts: [POD] });
  const plates = x.parts[0].plates;
  assert.equal(plates.length, 3);
  assert.deepEqual(plates.map((p) => p.texture), [SCHEMES.sand.accent, SCHEMES.sand.accent, SCHEMES.sand.secondary]);
  assert.equal(x.parts[0].color, SCHEMES.sand.base);
  assert.equal(expandDef({ livery: { nose: false }, parts: [POD] }).parts[0].plates, undefined, 'nose:false = no band');
});

test('value rules: a warning fires with the rule and the fix, and the fix clears it (base, secondary, accent, marking, emissive)', () => {
  const cases = [{ base: '#808080' }, { base: '#7a7a7a', secondary: '#7c7c7c' }, { secondary: '#d0ccc0' }, { accent: '#d8d4c8' }, { marking: '#c8c4b8' }, { emissive: '#305060' }];
  for (const c of cases) {
    const roles = { ...SCHEMES.ivory, ...c };
    let w = liveryCheck(roles);
    assert.ok(w.length >= 1, `fires for ${JSON.stringify(c)}`);
    for (let round = 0; round < 3 && w.length; round++) { Object.assign(roles, ...w.map((x) => x.fix)); w = liveryCheck(roles); }
    assert.deepEqual(w.map((x) => x.text), [], `the fixes clear ${JSON.stringify(c)}`);
  }
  // the warning text states the rule and the fix
  const w = liveryCheck({ ...SCHEMES.ivory, base: '#808080' })[0];
  assert.match(w.text, /^livery base #808080 \(L\* 54\): only 4 from the mid-grey backdrop \(L\* 50\); .* at least 25 L\* .* Fix: livery:\{base:"#[0-9a-f]{6}"\} \(L\* \d+\) \(a deliberate dark or low-contrast scheme: livery:\{contrast:"accept"\}\)$/);
  assert.deepEqual(liveryCheck({ ...SCHEMES.ivory, base: '#808080' }, { accept: true }), [], 'contrast:"accept" keeps a deliberate scheme quiet');
  assert.ok(Math.abs(lightness(w.fix.base) - BACKDROP_L) >= VALUE_RULES.base_from_backdrop);
  // and through the tool: the create reply carries it in warnings, the fix applied by update clears it
  const e = engine();
  const r = e.run('model_create', { name: 'v', unwrap: false, livery: { base: '#808080' }, parts: [POD] });
  const msg = r.warnings.find((t) => t.startsWith('livery base'));
  assert.ok(msg, JSON.stringify(r.warnings));
  const fix = JSON.parse(msg.match(/Fix: livery:(\{.*?\})/)[1].replace(/(\w+):/, '"$1":'));
  const u = e.run('model_update', { name: 'v', livery: { base: '#808080', ...fix } });
  assert.ok(!(u.warnings || []).some((t) => t.startsWith('livery')), JSON.stringify(u.warnings));
});

// ---------- clean surface ----------
test('clean surface: smooth vehicles and surface:"clean" turn kit panels into livery colours; pixel models and surface:"kit" keep the kit', () => {
  const old = [{ type: 'engine', r: 10, len: 40 }, { type: 'landing_gear', h: 24, at: [40, 30, 0] }];
  const kitMats = (def) => { const t = new Set(); for (const p of expandDef(def).parts) for (const k of ['texture', 'color']) if (typeof p[k] === 'string') t.add(p[k]); return [...t]; };
  assert.ok(kitMats({ parts: old }).some((t) => t.startsWith('kit_')), 'pixel: kit textures as before');
  assert.ok(!kitMats({ surface: 'clean', parts: old }).some((t) => t.startsWith('kit_')), 'surface clean: no kit panels');
  assert.ok(kitMats({ surface: 'clean', parts: old }).includes(SCHEMES.ivory.secondary));
  const sm = { style: 'smooth', class: 'vehicle_small', parts: [{ type: 'engine', r: 0.3, len: 1.2 }] };
  assert.ok(!kitMats(sm).some((t) => t.startsWith('kit_')), 'smooth vehicle: clean by default');
  assert.ok(kitMats({ ...sm, surface: 'kit' }).some((t) => t.startsWith('kit_')), 'surface:"kit" keeps the panels');
  assert.ok(!expandDef({ surface: 'clean', parts: [{ type: 'engine' }] }).parts.some((p) => p.type === 'hull' && p.panel_lines), 'no grooves on clean kit hulls');
  // definitions that use none of it are untouched
  const plain = { parts: [{ type: 'box', w: 8, h: 8, d: 8 }] };
  assert.equal(shipNeeds(plain), false);
  assert.equal(expandDef(plain), plain);
  assert.equal(expandDef({ parts: old })._expanded.ship, undefined);
});

test('help: ship-parts section documents the parts, anchors, livery roles, schemes and the value rule; its example builds clean', () => {
  const t = helpText({ topic: '3d', section: 'ship-parts' });
  for (const s of ['ship_wing', 'ship_fin', 'gear_set', 'ship_gear', 'ship_engine', 'ship_canopy', 'at:{anchor', 'livery', 'surface:"clean"', 'L* 50', '25', 'metres', 'atlas:false', 'contrast:"accept"', ...Object.keys(SCHEMES)]) assert.ok(t.includes(s), `help mentions ${s}`);
  assert.ok(!t.includes('never half sunk'), 'no claim the code does not keep');
  // the example is a whole ship (the hull fully defined), and it builds with no warnings
  const ex = t.match(/Example \(px\): (livery:"arctic", parts:\[.*\])\.\s*$/m)[1];
  const def = Function(`return {${ex}}`)();
  assert.ok(def.parts[0].plan && def.parts[0].profile && def.parts[0].length, 'the example hull has its length, plan and profile');
  const r = engine().run('model_create', { name: 'help', unwrap: false, ...def });
  assert.deepEqual((r.warnings || []).filter((w) => !/power of two/.test(w)), [], JSON.stringify(r.warnings));
});

// ---------- review fixes (one test per item) ----------
const groupVerts = (mesh, pred) => { const out = []; for (const [k, g] of mesh.groups) if (pred(k)) for (let i = 0; i < g.pos.length; i += 3) out.push([g.pos[i], g.pos[i + 1], g.pos[i + 2]]); return out; };
/** Nearest triangle hit by a ray: its group key (or null). */
function rayHit(mesh, o, d) {
  let best = Infinity, key = null;
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const [k, g] of mesh.groups) for (let i = 0; i < g.idx.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => { const q = g.idx[i + j] * 3; return [g.pos[q], g.pos[q + 1], g.pos[q + 2]]; });
    const e1 = sub3(b, a), e2 = sub3(c, a), p = cr(d, e2), det = dt(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub3(o, a), u = dt(s, p) / det; if (u < 0 || u > 1) continue;
    const q = cr(s, e1), v = dt(d, q) / det; if (v < 0 || u + v > 1) continue;
    const t = dt(e2, q) / det;
    if (t > 1e-6 && t < best) { best = t; key = k; }
  }
  return key;
}

test('review 1: every nozzle sits on the nacelle axis touching its aft end, and the glow is what you see from behind (named, unnamed, mirrored)', () => {
  const S = SCHEMES.ivory;
  for (const nozzle of ['round', 'petals', 'rect']) for (const named of [false, true]) {
    const r = 12, len = 50, nz = len * 0.2;
    const p = { type: 'ship_engine', ...(named ? { name: 'eng' } : { id: 'eng' }), at: [30, 40, 0], mount: 'none', intake: 'none', detail: false, mirror: 'x', r, len, nozzle };
    const def = { livery: 'ivory', parts: [p] };
    const x = expandDef(def), A = x._expanded.ship.anchors, b = build(def.parts, { livery: 'ivory' });
    for (const sd of ['', '_r']) { // the part at +x keeps its name, its mirrored copy is eng_r
      const c = A[`eng${sd}.center`], zB = c[2] - len / 2, side = (v) => Math.sign(v[0]) === Math.sign(c[0]);
      const V = groupVerts(b.mesh, (k) => k.startsWith(S.trim)).filter(side);
      const cx = V.reduce((s, v) => s + v[0], 0) / V.length, cy = (Math.min(...V.map((v) => v[1])) + Math.max(...V.map((v) => v[1]))) / 2;
      const tag = `${nozzle}${named ? ' named' : ''}${sd}`;
      assert.ok(Math.abs(cx - c[0]) < 0.05 * r && Math.abs(cy - c[1]) < 0.05 * r, `${tag}: nozzle centre ${cx},${cy} on the axis ${c[0]},${c[1]}`);
      const zs = V.map((v) => v[2]);
      assert.ok(Math.abs(Math.max(...zs) - zB) < 1e-3, `${tag}: nozzle front ${Math.max(...zs)} touches the nacelle end ${zB}`);
      assert.ok(Math.abs(Math.min(...zs) - (zB - nz)) < 0.1 * nz, `${tag}: nozzle length`);
      assert.ok(Math.min(...b.mesh.groups.values().flatMap((g) => g.pos.filter((_, i) => i % 3 === 1))) >= c[1] - r * 1.6, `${tag}: nothing drops below the nacelle`);
      // from behind (on the axis and 0.4 r off it) the first thing a ray meets is the glow
      for (const [dx, dy] of [[0, 0], [0.4 * r, 0], [0, -0.4 * r]]) {
        const k = rayHit(b.mesh, [c[0] + dx, c[1] + dy, zB - 200], [0, 0, 1]);
        assert.ok(k && k.startsWith(S.emissive), `${tag}: from behind at ${dx},${dy} the ray hits ${k}, not the glow`);
      }
    }
  }
});

test('review 2: a canopy on a sloping nose sits on the hull (no gap under the sill), slim frame, a gap is a warning', () => {
  const parts = [POD, { type: 'ship_canopy', name: 'canopy', at: { anchor: 'pod.top_front' }, len: 70, w: 34, h: 20 }];
  const x = expandDef({ parts });
  const g = x.parts.find((p) => p.name === 'canopy');
  let worst = -Infinity;
  const GS = hullSurface(g);
  for (const [t, , bot] of g.profile) {
    const z = g.at[2] + (t - 0.5) * g.length, w = GS.extentAt(t).w * 0.95;
    for (const xx of [-w, 0, w]) { const hy = hullYAt(POD, xx, z, 1); if (hy !== null) worst = Math.max(worst, g.at[1] + bot - hy); }
  }
  assert.ok(worst <= 0.01, `glass lower edge up to ${worst} px above the hull`);
  // the sill rails follow the hull too
  for (const tb of x.parts.filter((p) => p.type === 'tube' && p.path.length === 11)) for (const q of tb.path) { const hy = hullYAt(POD, q[0], q[2], 1); if (hy !== null) assert.ok(q[1] - hy < 1.5, `rail point ${q} floats ${q[1] - hy} px over the hull`); }
  const r = engine().run('model_create', { name: 'c', unwrap: false, livery: 'ivory', parts });
  assert.ok(!(r.warnings || []).some((w) => w.startsWith('canopy')), JSON.stringify(r.warnings));
  // off the hull: a warning with the gap (unit named) and the fix
  const off = engine().run('model_create', { name: 'c2', unwrap: false, livery: 'ivory', parts: [POD, { type: 'ship_canopy', id: 'cp', at: [0, 140, 0] }] });
  assert.ok((off.warnings || []).some((w) => /^canopy cp: .* leaves a gap of up to [\d.]+ px under the sill: .*anchor/.test(w)), JSON.stringify(off.warnings));
});

test('review 3: mirror:"x" with anchors: a centre-line hull anchor gives two sides, a right-side anchor keeps _l on +x, older assemblies mirror without ship features', () => {
  const m1 = expandDef({ parts: [POD, { type: 'ship_engine', id: 'side', at: { anchor: 'pod.left' }, rotate: [0, 0, -90], mirror: 'x', r: 8, len: 30 }] }), A1 = m1._expanded.ship.anchors;
  assert.ok(A1['side.mount'][0] > 0 && Math.abs(A1['side.mount'][0] + A1['side_r.mount'][0]) < 1e-6, `two sides: ${A1['side.mount']} / ${A1['side_r.mount']}`);
  const m2 = expandDef({ parts: [{ type: 'ship_wing', name: 'wing', span: 100 }, { type: 'ship_engine', id: 'pod', at: { anchor: 'wing_r.top' }, mirror: 'x' }] }), A2 = m2._expanded.ship.anchors;
  assert.ok(A2['pod_l.mount'][0] > 0 && A2['pod.mount'][0] < 0, 'the copy is named by the side it lands on: _l on +x (the part keeps its name)');
  assert.match(m2._expanded.notes.join(' '), /mirror x builds a second ship_engine "pod_l"/);
  assert.match(expandDef({ parts: [{ type: 'ship_engine', name: 'mid', at: [0, 20, 0], mirror: 'x' }] })._expanded.notes.join(' '), /mirror x has no copy/);
  const hulls = (def) => expandDef(def).parts.filter((p) => p.type === 'hull' || p.type === 'cylinder').length;
  assert.equal(hulls({ parts: [{ type: 'engine', at: [20, 0, 0], mirror: 'x' }] }), hulls({ livery: 'ivory', parts: [{ type: 'engine', at: [20, 0, 0], mirror: 'x' }] }));
  const V = verts(build([{ type: 'engine', at: [20, 0, 0], mirror: 'x' }]).mesh), xs = V.map((v) => v[0]);
  assert.ok(Math.min(...xs) < -10 && Math.abs(Math.min(...xs) + Math.max(...xs)) < 1e-6, 'an older assembly mirrors (kitparts) with no ship feature');
});

test('review 4: the stance uses the built centre of mass, reports the margin to the main legs and warns when the ship would tip', () => {
  const e = engine();
  const r = e.run('model_create', { name: 'tail', unwrap: false, parts: [
    { type: 'hull', id: 'pod', length: 200, width: 50, height: 40, at: [0, 50, 0], section: 'soft_box', color: '@base' },
    { type: 'ship_engine', id: 'eng', at: [40, 80, -150], mount: 'none', r: 34, len: 160, mirror: 'x' },
    { type: 'box', w: 40, h: 20, d: 120, at: [0, 70, -130], color: '@secondary' },
    { type: 'gear_set', name: 'gear', hull: 'pod' }] });
  assert.match(r.ship.stance_gear, /centre of mass z -[\d.]+ px, [\d.]+ px BEHIND the main legs, [\d.]+ px OUTSIDE the stance/);
  assert.ok(r.warnings.some((w) => /would tip onto its tail\. Fix: move the main legs aft/.test(w)), JSON.stringify(r.warnings));
  // cg given: reported as given
  const g = e.run('model_create', { name: 'given', unwrap: false, parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod', cg: 0 }] });
  assert.match(g.ship.stance_gear, /centre of mass \(given\) z 0 px/);
});

test('review 5: smooth messages give every number in metres with the unit, and a short leg says raise the mount', () => {
  const e = engine();
  assert.throws(() => e.run('model_create', { name: 'u', style: 'smooth', class: 'vehicle_small', unwrap: false, parts: [{ type: 'ship_gear', at: [0, 0.3, 0], foot: 'wheel', r: 0.1 }] }), /a 0\.3 m leg is too short for a wheel foot \(it needs more than [\d.]+ m\): raise the mount/);
  assert.throws(() => e.run('model_create', { name: 'u2', style: 'smooth', class: 'vehicle_small', unwrap: false, parts: [{ type: 'hull', id: 'pod', length: 10, at: [0, 1.5, 0] }, { type: 'gear_set', hull: 'pod', legs: [[0, 3], [3, -2], [-3, -2]] }] }), /legs\[1\] at x 3 m, z -2 m is not under the hull/);
  assert.throws(() => e.run('model_create', { name: 'u3', style: 'smooth', class: 'vehicle_small', unwrap: false, parts: [{ type: 'hull', id: 'pod', length: 10, at: [0, 0.05, 0] }, { type: 'gear_set', hull: 'pod' }] }), /the mount \(y [\d.]+ m\) is only [\d.]+ m above the ground; a leg needs [\d.]+ m: raise the hull/);
});

test('review 6: control surfaces turn about their own hinge line (swept, with dihedral), mirrored on the right', () => {
  const sweep = 40, dihedral = 8;
  const x = expandDef({ parts: [{ type: 'ship_wing', name: 'wing', span: 120, root: 80, tip: 30, sweep, dihedral, surfaces: { flap: [0.1, 0.45] } }] });
  const keys = x.clips.control_check.keys[1].parts;
  const P = wingPlan({ span: 120, root: 80, tip: 30, sweep, dihedral });
  const h0 = wingPoint(P, stationAt(P, 0.1), 0.74, 0), h1 = wingPoint(P, stationAt(P, 0.45), 0.74, 0);
  const d = [h1[0] - h0[0], h1[1] - h0[1], h1[2] - h0[2]], L = Math.hypot(...d), ax = d.map((v) => v / L);
  const rot = ([rx, ry, rz]) => { const [a, b, c] = [rx, ry, rz].map((v) => (v * Math.PI) / 180); const X = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]], Y = [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]], Z = [[Math.cos(c), -Math.sin(c), 0], [Math.sin(c), Math.cos(c), 0], [0, 0, 1]]; const mm = (M, N) => M.map((r) => [0, 1, 2].map((j) => r[0] * N[0][j] + r[1] * N[1][j] + r[2] * N[2][j])); return mm(Z, mm(Y, X)); };
  for (const [nm, a] of [['wing.l.flap', ax], ['wing.r.flap', [-ax[0], ax[1], ax[2]]]]) {
    const R = rot(keys[nm].rot), v = R.map((r) => r[0] * a[0] + r[1] * a[1] + r[2] * a[2]);
    assert.ok(Math.hypot(v[0] - a[0], v[1] - a[1], v[2] - a[2]) < 1e-3, `${nm}: the hinge axis stays put under the turn (${v} vs ${a})`);
    assert.ok(Math.acos(Math.max(-1, Math.min(1, (R[0][0] + R[1][1] + R[2][2] - 1) / 2))) > (20 * Math.PI) / 180, `${nm} turns`);
  }
});

test('review 7: gear bays follow the hull underside, never wider than the hull, and the retracted leg rises into the hull', () => {
  const x = expandDef({ parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod' }] });
  const legs = x.parts.filter((p) => p.type === 'cylinder' && /^gear_\d$/.test(p.name ?? ''));
  const bays = x.parts.filter((p) => p.type === 'hull' && p.patch);
  assert.equal(bays.length, 3, 'one hull-patch bay per leg');
  for (const b of bays) assert.ok(b.patch.u[0] > 0.25 && b.patch.u[1] < 0.75 && b.inset < 0, 'on the lower half of the hull, raised off it');
  // the up pose lifts the folded leg by at least what hangs below its axis (foot + strut radius)
  const up = x.clips.gear_retract.keys.at(-1).parts;
  for (const l of legs) assert.ok(up[l.name].at[1] > l.r * 2, `${l.name} rises ${up[l.name].at[1]} px when folded`);
});

test('review 8: an explicit texture beats the clean surface everywhere; an invalid surface is an error listing the values', () => {
  const tank = [{ type: 'box', w: 3, h: 1, d: 5, texture: 'kit_armor' }, { type: 'turret', at: [0, 1, 0], texture: 'kit_hull_dark' }];
  const used = (def) => new Set(expandDef(def).parts.flatMap((p) => [p.texture, p.color].filter((v) => typeof v === 'string')));
  const sm = used({ style: 'smooth', class: 'vehicle_small', parts: tank });
  assert.ok(sm.has('kit_armor') && sm.has('kit_hull_dark'), 'given textures stay (top level and inside an assembly)');
  assert.throws(() => expandDef({ style: 'smooth', class: 'vehicle_small', surface: 'shiny', parts: tank }), /surface must be "clean" or "kit".*got "shiny"/);
});

test('review 9: thin cambered wings are closed and outward everywhere (no flipped triangles)', () => {
  const ctx = texCtx();
  for (const sweep of [-40, 0, 60]) for (const tip_shape of ['square', 'rounded', 'raked']) {
    const m = airfoil({ span: 100, root: 60, tip: 18, sweep, thickness: 0.04, tip_thickness: 0.04, section: 'cambered', tip_shape }, ctx);
    const dir = new Map(); let vol = 0;
    const key = (g, q) => [0, 1, 2].map((j) => Math.round(g.pos[q * 3 + j] * 1e4)).join(',');
    for (const g of m.groups.values()) for (let i = 0; i < g.idx.length; i += 3) {
      const id = [g.idx[i], g.idx[i + 1], g.idx[i + 2]], P3 = id.map((q) => [g.pos[q * 3], g.pos[q * 3 + 1], g.pos[q * 3 + 2]]);
      vol += (P3[0][0] * (P3[1][1] * P3[2][2] - P3[1][2] * P3[2][1]) - P3[0][1] * (P3[1][0] * P3[2][2] - P3[1][2] * P3[2][0]) + P3[0][2] * (P3[1][0] * P3[2][1] - P3[1][1] * P3[2][0])) / 6;
      const K = id.map((q) => key(g, q));
      for (let e = 0; e < 3; e++) { const d = `${K[e]}>${K[(e + 1) % 3]}`; dir.set(d, (dir.get(d) || 0) + 1); }
    }
    let bad = 0;
    for (const [d, c] of dir) { const [a, b] = d.split('>'); if ((dir.get(`${b}>${a}`) || 0) !== c) bad++; }
    assert.equal(bad, 0, `sweep ${sweep} ${tip_shape}: ${bad} unmatched edges`);
    assert.ok(vol > 0, `sweep ${sweep} ${tip_shape}: volume ${vol} (outward)`);
  }
});

test('review 10: geometry below the ground with the gear down is a warning; the nacelle clears a curved hull end', () => {
  const r = engine().run('model_create', { name: 'g', unwrap: false, parts: [POD, { type: 'gear_set', name: 'gear', hull: 'pod' }, { type: 'box', w: 10, h: 10, d: 10, at: [0, -8, 60] }] });
  assert.ok(r.warnings.some((w) => /geometry reaches [\d.]+ px below the ground/.test(w)), JSON.stringify(r.warnings));
  for (const mount of ['podded', 'blended']) {
    const x = expandDef({ parts: [POD, { type: 'ship_engine', id: 'e', at: { anchor: 'pod.top_rear' }, mount, r: 12, len: 90 }] });
    const c = x._expanded.ship.anchors['e.center'];
    for (const z of [-45, -20, 0, 20, 45]) { const hy = hullYAt(POD, 0, c[2] + z, 1); if (hy !== null) assert.ok(c[1] - 12 >= hy - 1e-6, `${mount}: nacelle bottom ${c[1] - 12} under the hull top ${hy} at z ${c[2] + z}`); }
  }
});

test('review 11 + 12: roles resolve inside lists, an unknown role lists the valid ones; the accent fix contrasts with the base; contrast:"accept"', () => {
  const x = expandDef({ livery: 'sand', parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '@base', insets: [{ face: 'front', rect: [1, 1, 4, 4], depth: 1, texture: '@trim' }] }] });
  assert.equal(x.parts[0].insets[0].texture, SCHEMES.sand.trim);
  assert.throws(() => expandDef({ livery: 'sand', parts: [{ type: 'box', color: '@hull' }] }), /unknown livery role "@hull": use @base\|@secondary\|@accent/);
  for (const [base, accent] of [['#e36c5d', '#f96d49'], ['#df8d3f', '#d0ab64'], ['#3f8f88', '#2f6f6a']]) {
    const w = liveryCheck({ ...SCHEMES.ivory, base, accent }).find((q) => q.fix.accent);
    assert.ok(w && deltaE(w.fix.accent, base) >= VALUE_RULES.accent_delta_e, `accent fix ${w?.fix.accent} on base ${base}`);
  }
  const e = engine();
  const q = e.run('model_create', { name: 'stealth', unwrap: false, livery: { base: '#4a4f55', secondary: '#3a3e44', contrast: 'accept' }, parts: [POD] });
  assert.ok(!(q.warnings || []).some((w) => w.startsWith('livery')), JSON.stringify(q.warnings));
  assert.throws(() => expandDef({ livery: { contrast: 'maybe' }, parts: [POD] }), /contrast/);
});

test('review 14: livery and clean-surface models export one palette texture (opaque + glass); atlas:false and plain pixel models keep their materials', () => {
  const e = engine();
  const parts = [POD, { type: 'ship_canopy', at: { anchor: 'pod.top_front' } }, { type: 'ship_engine', at: { anchor: 'pod.top_rear' } }, { type: 'gear_set', hull: 'pod' }];
  const r = e.run('model_create', { name: 'pal', unwrap: false, livery: 'ivory', parts });
  assert.ok(!(r.warnings || []).some((w) => /materials/.test(w)), JSON.stringify(r.warnings));
  const mats = (name, extra = {}) => { const out = e.run('model_export', { name, path: path.join(tmp(), `${name}.glb`), ...extra }); const g = fs.readFileSync(out.file); const n = g.readUInt32LE(12); return JSON.parse(g.subarray(20, 20 + n).toString('utf8')).materials.length; };
  assert.ok(mats('pal') <= 2, 'palette atlas + glass');
  assert.ok(mats('pal', { atlas: false }) > 4, 'atlas:false keeps one material per colour');
  e.run('model_create', { name: 'px', unwrap: false, parts: [{ type: 'box', w: 8, h: 8, d: 8, color: '#ff0000' }, { type: 'box', w: 8, h: 8, d: 8, at: [10, 0, 0], color: '#00ff00' }] });
  assert.equal(mats('px'), 2, 'no livery: no atlas by default');
  // a scene that places the ship (twice, instanced) exports the palette too
  e.run('model_create', { name: 'pal_s', style: 'smooth', livery: 'ivory', unwrap: false, parts: [{ type: 'hull', id: 'pod', length: 6, at: [0, 1.6, 0], color: '@base' }, { type: 'ship_canopy', at: { anchor: 'pod.top_front' } }, { type: 'ship_engine', at: { anchor: 'pod.top_rear' } }] });
  e.run('model_create', { name: 'yard', style: 'smooth', unwrap: false, parts: [{ type: 'model', model: 'pal_s', name: 'a', at: [-5, 0, 0] }, { type: 'model', model: 'pal_s', name: 'b', at: [5, 0, 0], yaw: 180 }], scene: {} });
  assert.ok(mats('yard') <= 2, 'scene of livery ships: palette atlas + glass');
});

test('normal pass (smooth): the airfoil nose shades smooth, the trailing edge and the hinge steps stay crisp; round gear parts bevel and stay round', () => {
  const def = toInternal({ name: 's', style: 'smooth', class: 'vehicle_small', livery: 'ivory', parts: [
    { type: 'hull', id: 'pod', length: 8, width: 1.8, height: 1.4, at: [0, 2, 0], section: 'soft_box', color: '@base' },
    { type: 'ship_wing', name: 'wing', at: [0, 2.2, -0.5], root_x: 0.8, span: 3.5, root: 2.4, tip: 1, surfaces: { flap: [0.1, 0.45], aileron: [0.55, 0.9] } },
    { type: 'gear_set', name: 'gear', hull: 'pod' }] });
  const b = buildModel(def, texCtx()), A = expandDef(def)._expanded.ship.anchors;
  assert.ok(b.normals && b.normals.mode === 'smooth', 'the normal pass ran');
  const P = new Map();
  for (const [k, g] of b.mesh.groups) if (k.startsWith(SCHEMES.ivory.base)) for (let i = 0; i < g.pos.length; i += 3) {
    const key = [0, 1, 2].map((j) => Math.round(g.pos[i + j] * 200)).join(','), n = [g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]];
    if (!P.has(key)) P.set(key, { p: [g.pos[i], g.pos[i + 1], g.pos[i + 2]], ns: [] });
    P.get(key).ns.push(n);
  }
  const spread = (e) => { let m = 0; for (const a of e.ns) for (const c of e.ns) m = Math.max(m, (Math.acos(Math.min(1, a[0] * c[0] + a[1] * c[1] + a[2] * c[2])) * 180) / Math.PI); return m; };
  const onLine = (a, z, p) => { const d = z.map((v, i) => v - a[i]), L2 = d.reduce((s, v) => s + v * v, 0), t = d.reduce((s, v, i) => s + v * (p[i] - a[i]), 0) / L2; return t > 0.05 && t < 0.95 && Math.hypot(...p.map((v, i) => v - (a[i] + t * d[i]))) < 0.2; };
  const le = [...P.values()].filter((e) => onLine(A['wing_l.root_le'], A['wing_l.tip_le'], e.p)), te = [...P.values()].filter((e) => onLine(A['wing_l.root_te'], A['wing_l.tip_te'], e.p));
  assert.ok(le.length >= 2 && le.every((e) => spread(e) < 3), `nose: ${le.map(spread)}`);
  assert.ok(te.length >= 1 && te.every((e) => spread(e) > 20), `trailing edge stays crisp: ${te.map(spread)}`);
  // gear: round parts have 12+ sides (under the 35 degree crease) and a rim bevel sized from the part
  const legs = (d) => expandDef(d).parts.filter((p) => p.type === 'cylinder' && /^gear_\d$/.test(p.name ?? ''));
  for (const l of legs(def)) assert.ok(l.segments >= 12 && l.bevel?.width > 0, `${l.name}: ${l.segments} sides, bevel ${JSON.stringify(l.bevel)}`);
  assert.ok(b.bevels && b.bevels.triangles_added > 0);
});

test('hull v2: canopy, engine and gear sit on cambered, spine and branched hulls (checked against the built hull mesh)', () => {
  const tris = (mesh) => { const T = []; for (const g of mesh.groups.values()) for (let i = 0; i < g.idx.length; i += 3) T.push([0, 1, 2].map((j) => { const q = g.idx[i + j] * 3; return [g.pos[q], g.pos[q + 1], g.pos[q + 2]]; })); return T; };
  const rayY = (T, x, z, side) => { let best = null; for (const [a, b, c] of T) { const d = (b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2]); if (Math.abs(d) < 1e-12) continue; const u = ((x - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (z - a[2])) / d, v = ((b[0] - a[0]) * (z - a[2]) - (x - a[0]) * (b[2] - a[2])) / d; if (u < 0 || v < 0 || u + v > 1) continue; const y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]); if (best === null || (side > 0 ? y > best : y < best)) best = y; } return best; };
  const base = { type: 'hull', id: 'pod', at: [0, 60, 0], width: 60, height: 44, section: 'soft_box', color: '@base' };
  const HULLS = { cambered: { ...base, length: 240, camber: 24 }, spine: { ...base, spine: [[0, 0, -120], [0, -10, -40], [0, 18, 40], [0, 34, 120]] }, branch: { ...base, length: 220, branches: [{ length: 200, width: 22, height: 22, at: [44, -6, -30], mirror: 'x' }] } };
  for (const [name, H] of Object.entries(HULLS)) {
    const T = tris(build([H]).mesh);
    const x = expandDef({ parts: [H, { type: 'ship_canopy', name: 'canopy', at: { anchor: 'pod.top_front' }, len: 60, w: 28, h: 18 }, { type: 'ship_engine', id: 'e', at: { anchor: 'pod.top_rear' }, mount: 'podded', r: 10, len: 70 }, { type: 'gear_set', name: 'gear', hull: 'pod' }] });
    const g = x.parts.find((p) => p.name === 'canopy'), GS = hullSurface(g), A = x._expanded.ship.anchors;
    for (const [t, , bot] of g.profile) { const z = g.at[2] + (t - 0.5) * g.length, w = GS.extentAt(t).w * 0.95; for (const xx of [-w, 0, w]) { const hy = rayY(T, g.at[0] + xx, z, 1); if (hy !== null) assert.ok(g.at[1] + bot - hy < 0.1, `${name}: canopy edge ${g.at[1] + bot - hy} px over the hull at t ${t}`); } }
    const c = A['e.center'];
    for (const dz of [-35, 0, 35]) for (const dx of [-10, 0, 10]) { const hy = rayY(T, c[0] + dx, c[2] + dz, 1); if (hy !== null) assert.ok(c[1] - 10 >= hy - 0.05, `${name}: nacelle bottom under the hull top at dz ${dz}`); }
    for (const k of Object.keys(A).filter((q) => /^gear_\d+\.top$/.test(q))) { const m = A[k], hy = rayY(T, m[0], m[2], -1); assert.ok(hy !== null && Math.abs(m[1] - hy) < 0.5, `${name}: ${k} ${m[1]} vs the hull underside ${hy}`); }
  }
});

test('review 15: control surfaces cost under twice the plain wing', () => {
  const tris = (p) => { let t = 0; for (const g of build([p]).mesh.groups.values()) t += g.idx.length / 3; return t; };
  const plain = tris({ type: 'ship_wing', name: 'w' }), surf = tris({ type: 'ship_wing', name: 'w', surfaces: { flap: [0.1, 0.45], aileron: [0.55, 0.9] } });
  assert.ok(surf < 2 * plain, `${plain} -> ${surf} triangles`);
});
