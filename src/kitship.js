// More kit assemblies (see kitparts.js for the expansion rules): ship details (gun pod with a
// rotary barrel cluster, wing-root fairing, exposed hinge knuckles), walkable circulation (stairs
// within the player metrics), clutter (crate, barrel, stool, terminal) and the 1.8 m scale figure.
import { registerAssembly } from './assemblies.js';
import { wingPlan, stationAt, wingPoint } from './shipwing.js';

const n = (v, d) => { const x = Number(v ?? d); if (!Number.isFinite(x)) throw new Error(`expected a number, got ${JSON.stringify(v)}`); return x; };
const tx = (p, k, d) => (p.textures && p.textures[k] !== undefined ? p.textures[k] : p[k] !== undefined ? p[k] : d);
const r3 = (v) => Math.round(v * 1000) / 1000;
const tint = (name, c) => (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? `kit_${name}_${c.slice(1).toLowerCase()}` : c ?? `kit_${name}`);

// ---------- ship details ----------
registerAssembly('gun_pod', (p, k) => {
  const L = n(p.len, 64), r = n(p.r, 7), nb = Math.max(3, Math.round(n(p.barrels, 6))), bl = n(p.barrel_len, L * 0.45);
  const T = tx(p, 'texture', 'kit_hull_dark'), dark = tx(p, 'dark', 'kit_metal_dark'), metal = tx(p, 'barrel', 'kit_metal');
  const B = k.node('barrels');
  const parts = [
    // pylon to the mount (+y), then the pod body along z, muzzle toward +z
    { type: 'box', w: r * 0.6, h: r * 0.9, d: L * 0.5, at: [0, -r * 0.9, -L * 0.05], bevel: 0.6, texture: dark },
    { type: 'hull', length: L, width: r * 2, height: r * 2, at: [0, -r * 0.9 - r, -L * 0.1], plan: [[0, r * 0.55], [0.2, r], [0.75, r], [1, r * 0.7]], profile: [[0, r * 0.55, -r * 0.55], [0.2, r, -r], [0.75, r, -r], [1, r * 0.7, -r * 0.7]], section: 2.2, rings: 6, segments: 10, panel_lines: { rings: [0.4, 0.62], seams: [0.25], width: 0.8, depth: 0.5 }, texture: T, groove: dark },
  ];
  const yc = -r * 0.9 - r, z0 = -L * 0.1 + L / 2;
  // ammo feed chute + vent slots
  parts.push({ type: 'tube', path: [[r * 0.8, yc + r * 0.3, z0 - L * 0.7], [r * 1.25, yc, z0 - L * 0.45], [r * 0.85, yc - r * 0.2, z0 - L * 0.2]], r: Math.max(0.6, r * 0.18), sides: 4, texture: dark });
  // rotary barrel cluster: hub, barrels round the axis, muzzle clamp ring
  parts.push({ type: 'cylinder', name: B ?? undefined, r: r * 0.55, h: bl * 0.18, segments: 10, rotate: [90, 0, 0], at: [0, yc, z0], texture: dark });
  const br = Math.max(0.5, r * 0.13);
  parts.push({ type: 'cylinder', ...(B ? { parent: B } : {}), r: br, h: bl, segments: 6, rotate: [90, 0, 0], at: [r3(r * 0.36), yc, z0], texture: metal, material: 'bare_metal', array: { count: nb, rotate: [0, 0, 360 / nb], about: [0, yc, 0] } });
  for (const f of [0.55, 0.92]) parts.push({ type: 'cylinder', ...(B ? { parent: B } : {}), r: r * 0.5, h: Math.max(0.8, bl * 0.05), segments: 10, rotate: [90, 0, 0], at: [0, yc, r3(z0 + bl * f)], texture: dark });
  const sockets = {}, clips = {};
  if (k.rig) {
    sockets[`${k.id}_muzzle`] = { at: [0, yc, z0 + bl], look: [0, 0, 1] };
    clips[`${k.id}_spin`] = { loop: true, duration: 0.24, keys: [{ t: 0, parts: {} }, { t: 0.08, parts: { [B]: { rot: [0, 120, 0] } } }, { t: 0.16, parts: { [B]: { rot: [0, 240, 0] } } }] };
  } else parts.push({ type: 'marker', kind: 'muzzle', at: [0, yc, r3(z0 + bl)], dir: [0, 0, 1], data: { socket: `${k.id}_muzzle` } });
  return { parts, sockets, clips };
}, 'len?:64,r?:7,barrels?:6,barrel_len? (gun pod under its mount (-y): pylon, lofted pod, ammo chute, rotary barrel cluster with clamp rings, muzzle toward +z; named: clip <name>_spin, socket <name>_muzzle)');

registerAssembly('fairing', (p) => {
  // a blended pod that hides a joint (wing root, pylon): flat bottom on the mount plane, rounded top
  const L = n(p.len, 96), w = n(p.w, 24), h = n(p.h, 10);
  return { parts: [{ type: 'hull', length: L, width: w, height: h, plan: [[0, w * 0.15], [0.3, w / 2], [0.75, w / 2], [1, w * 0.1]], profile: [[0, h * 0.3, 0], [0.35, h, 0], [0.8, h * 0.8, 0], [1, h * 0.15, 0]], section: { n: 2.4, n_bottom: 12 }, rings: n(p.rings, 8), segments: n(p.segments, 10), panel_lines: { rings: [0.5], width: 0.8, depth: 0.5 }, texture: tx(p, 'texture', 'kit_hull'), groove: tx(p, 'groove', 'kit_metal_dark'), material: 'painted_metal' }] };
}, 'len?:96,w?:24,h?:10 (wing-root / pylon fairing along z on the mount plane y = 0)');

registerAssembly('hinge', (p) => {
  // exposed knuckle joint along x: alternating knuckles, a through pin, end caps
  const L = n(p.len, 32), r = n(p.r, 3), c = Math.max(2, Math.round(n(p.count, 4))), T = tx(p, 'texture', 'kit_metal'), dark = tx(p, 'dark', 'kit_metal_dark');
  const parts = [{ type: 'cylinder', r: r * 0.45, h: L + r, segments: 8, rotate: [0, 0, 90], at: [r3((L + r) / 2), 0, 0], texture: dark, material: 'bare_metal' }];
  const kl = L / c;
  for (let i = 0; i < c; i++) parts.push({ type: 'cylinder', r: i % 2 ? r * 0.9 : r, h: kl * 0.9, segments: 8, rotate: [0, 0, 90], at: [r3(-L / 2 + kl * i + kl * 0.95), 0, 0], texture: i % 2 ? dark : T });
  return { parts };
}, 'len?:32,r?:3,count?:4 (exposed hinge knuckles along x with a through pin: wing folds, ramp / door hinges)');

// ---------- circulation ----------
registerAssembly('stair_run', (p) => {
  // straight run up along +z from y = 0 to y = h; risers <= 0.2 m, <= 38 deg (player metrics)
  const H = n(p.h, 100), w = n(p.w, 48), maxRise = n(p.max_rise, 6.4), going = n(p.going, 9.6);
  const steps = Math.max(1, Math.ceil(H / maxRise)), rise = H / steps, run = steps * going;
  const T = tx(p, 'texture', 'kit_deck'), rail = tx(p, 'rail', 'kit_hazard'), side = tx(p, 'side', 'kit_metal_dark');
  const parts = [];
  for (let i = 0; i < steps; i++) parts.push({ type: 'box', w, h: rise, d: going + 0.5, at: [0, r3(i * rise), r3(i * going + going / 2)], texture: T, faces: { front: 'kit_hazard' } });
  for (const s of [1, -1]) {
    parts.push({ type: 'beam', from: [s * (w / 2 + 1), 0, 0], to: [s * (w / 2 + 1), H, run], s: 2, texture: side });
    parts.push({ type: 'beam', from: [s * (w / 2 + 1), 32, 0], to: [s * (w / 2 + 1), H + 32, run], s: 1.4, texture: rail });
    for (const f of [0, 0.5, 1]) parts.push({ type: 'beam', from: [s * (w / 2 + 1), H * f, run * f], to: [s * (w / 2 + 1), H * f + 32, run * f], s: 1.2, texture: rail });
  }
  const ang = Math.atan2(H, run);
  parts.push({ type: 'marker', kind: 'walk', at: [0, r3(H / 2), r3(run / 2)], dir: [0, r3(Math.sin(ang)), r3(Math.cos(ang))], data: { w: w - 4, d: r3(Math.hypot(H, run)), kind: 'stairs', rise: r3(rise), room: p.room ?? 'stairs' } });
  return { parts };
}, 'h?:100 (rise),w?:48,max_rise?:6.4 (0.2 m),going?:9.6 (0.3 m tread) (straight stair run up along +z with stringers and handrails; walk marker kind stairs)');

// ---------- clutter ----------
registerAssembly('crate', (p) => {
  const s = n(p.size, 24), h = n(p.h, s * 0.8);
  return { parts: [{ type: 'box', w: s, h, d: s * 0.8, bevel: Math.min(1, s * 0.04), texture: tint('crate', p.color), material: 'painted_metal', rotate: [0, n(p.yaw, (Number(p.seed ?? 1) * 37) % 20 - 10), 0] }] };
}, 'size?:24,h?,color?,yaw? (supply crate, kit_crate texture tinted)');
registerAssembly('barrel', (p) => {
  const s = n(p.size, 18);
  return { parts: [{ type: 'cylinder', r: s / 2, h: s * 1.4, segments: 10, texture: tint('barrel', p.color), top: 'kit_metal_dark', bottom: 'kit_metal_dark', material: 'painted_metal' }] };
}, 'size?:18 (diameter; 1.4x tall),color? (drum with hoops and a hazard label)');
registerAssembly('stool', (p) => ({ parts: [
  { type: 'cylinder', r: 1.2, h: 20, segments: 6, texture: 'kit_metal' },
  { type: 'cylinder', r: 7, h: 2.5, segments: 10, at: [0, 20, 0], texture: tx(p, 'pad', '#4a3a30') },
  { type: 'cylinder', r: 6, h: 1, segments: 8, texture: 'kit_metal_dark' },
] }), 'bar stool (0.7 m)');
registerAssembly('chair', (p) => ({ parts: [
  { type: 'box', w: 16, h: 2, d: 16, at: [0, 14, 0], texture: tx(p, 'pad', '#3a4a5a') },
  { type: 'box', w: 16, h: 18, d: 2, at: [0, 16, -7], texture: tx(p, 'pad', '#3a4a5a') },
  ...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, z]) => ({ type: 'beam', from: [x * 7, 0, z * 7], to: [x * 7, 14, z * 7], s: 1.2, texture: 'kit_metal' })),
] }), 'chair facing +z');
registerAssembly('terminal', (p, k) => {
  const small = !!p.small, w = small ? 14 : 24, h = small ? 10 : 44;
  const parts = small ? [] : [{ type: 'box', w: w * 0.7, h: h - 14, d: 10, texture: 'kit_metal_dark', bevel: 1 }];
  parts.push({ type: 'box', w, h: small ? 10 : 16, d: 4, at: [0, small ? 0 : h - 14, 0], rotate: [-12, 0, 0], texture: 'kit_metal_dark', faces: { front: p.screen ?? 'kit_screen' }, material: { preset: 'emissive_panel' } });
  parts.push({ type: 'light', at: [0, (small ? 6 : h - 6), 6], color: p.glow ?? '#40ffb0', intensity: 0.25, range: 40, bulb: false });
  parts.push({ type: 'marker', kind: 'screen', at: [0, small ? 5 : h - 6, 2.2], dir: [0, 0.2, 0.98], data: { screen: `${k.id}_screen`, w, h: small ? 10 : 16, ui: true } });
  return { parts };
}, 'small?:false (counter top) | floor kiosk; screen?:<UI canvas> (kit_screen); screen marker');

// ---------- scale figure ----------
registerAssembly('figure', (p) => {
  // 1.8 m human silhouette (px at 32 px / m) for scale shots; pose: stand | seated
  const H = n(p.h, 57.6), k = H / 57.6, c = tx(p, 'color', '#d0d4d8'), dark = '#3a3e45';
  const seated = p.pose === 'seated';
  const B = (w, h, d, at, col = c) => ({ type: 'box', w: r3(w * k), h: r3(h * k), d: r3(d * k), at: at.map((v) => r3(v * k)), color: col, bevel: r3(0.6 * k) });
  const parts = seated
    ? [B(10, 4, 16, [0, 14, 2], dark), B(9, 14, 4, [0, 0, 9], dark), B(12, 20, 7, [0, 17, -2]), B(7, 8, 7, [0, 37, -2]), B(3.4, 15, 3.4, [7.5, 22, 2]), B(3.4, 15, 3.4, [-7.5, 22, 2])]
    : [B(4.2, 26, 4.2, [3, 0, 0], dark), B(4.2, 26, 4.2, [-3, 0, 0], dark), B(12, 5, 6, [0, 26, 0], dark), B(13, 16, 7, [0, 31, 0]), B(3.4, 21, 3.4, [8.2, 26, 0]), B(3.4, 21, 3.4, [-8.2, 26, 0]), B(7, 9, 7.5, [0, 48.6, 0]), B(5, 2.5, 1, [0, 52, 3.8], '#7fd8ff')];
  return { parts };
}, 'h?:57.6 (1.8 m at 32 px/m),pose?:stand|seated,color? (scale figure for renders)');

// ---------- hero-ship capabilities: glazing, ring airlock, cockpit seat, screen arms, wall modules, portal arches ----------
const HULL_KEYS = ['length', 'width', 'height', 'plan', 'profile', 'sections', 'section', 'interp', 'rings', 'segments', 'crease', 'at', 'rotate'];
/** u range helper: [u0, u1] with wrap (u0 > u1 runs through the top centre) -> list of k + 1 values. */
const uSteps = (u0, u1, k) => { const span = u1 >= u0 ? u1 - u0 : u1 + 1 - u0; return [...Array(k + 1).keys()].map((i) => (u0 + (span * i) / k) % 1); };
registerAssembly('glazing', (p, k) => {
  // multi-pane glazing set into a hull opening: glass panes follow the hull surface `inset` px
  // inside the armour, heavy mullions (square tubes) on the pane grid and a thicker outer frame
  const H = k.hullOf(p.hull), S = k.surface(H), off = (H.at || [0, 0, 0]).map(Number);
  const [t0, t1] = p.t.map(Number), [u0, u1] = p.u.map(Number);
  const cols = Math.max(1, Math.round(n(p.cols, 4))), rows = Math.max(1, Math.round(n(p.rows, 2))), inset = n(p.inset, 3), mull = n(p.mullion, 5), frameW = n(p.frame, mull * 1.6);
  const glassT = tx(p, 'glass', 'kit_glass'), frameT = tx(p, 'frame', 'kit_metal_dark');
  const geo = Object.fromEntries(HULL_KEYS.filter((key) => H[key] !== undefined).map((key) => [key, H[key]]));
  const parts = [{ type: 'hull', ...geo, patch: { t: [t0, t1], u: [u0, u1] }, inset, texture: glassT, glass: { opacity: n(p.opacity, 0.24) }, double_sided: true, caps: false }];
  const at = (t, u, lift) => { const q = S.point(t, u), nn = S.normal(t, u); return [r3(q[0] + nn[0] * lift + off[0]), r3(q[1] + nn[1] * lift + off[1]), r3(q[2] + nn[2] * lift + off[2])]; };
  const lift = (1 - inset) / 2, rr = (w) => r3(Math.max(w / 2, (inset + 1) / 2));
  const us = uSteps(u0, u1, cols), N = 10;
  us.forEach((u, i) => { const edge = i === 0 || i === cols; parts.push({ type: 'tube', path: [...Array(N + 1).keys()].map((j) => at(t0 + ((t1 - t0) * j) / N, u, lift)), r: rr(edge ? frameW : mull), sides: 4, caps: true, texture: frameT }); });
  for (let r = 0; r <= rows; r++) { const t = t0 + ((t1 - t0) * r) / rows, edge = r === 0 || r === rows; parts.push({ type: 'tube', path: uSteps(u0, u1, cols * 4).map((u) => at(t, u, lift)), r: rr(edge ? frameW : mull), sides: 4, caps: true, texture: frameT }); }
  return { parts };
}, 'hull:<hull id>, t:[t0,t1], u:[u0,u1] (same as the hull opening it fills), cols?:4, rows?:2, inset?:3 px, mullion?:5 px, frame?:8 px, opacity?:0.32, textures:{glass, frame} (glass panes set into the armour + heavy mullion grid)');

registerAssembly('ring_door', (p, k) => {
  // circular airlock door in the local xz plane facing +y (local +x = up: rotate:[0,0,90] mounts it on a -x wall)
  const R = n(p.r, 38), T = tx(p, 'texture', 'kit_hull_dark'), dark = tx(p, 'dark', 'kit_metal_dark'), lit = p.glow ?? '#60c8ff';
  const ring = (rad, y, segs = 24) => [...Array(segs + 1).keys()].map((i) => { const a = (2 * Math.PI * i) / segs; return [r3(Math.cos(a) * rad), y, r3(Math.sin(a) * rad)]; });
  const N = k.node(), open = k.rig ? 0 : Math.max(0, Math.min(1, n(p.open, 0))), ang = n(p.open_angle, 105);
  const hz = -(R + 6);
  // static open: the leaf swings out about the hinge line (x axis through z = hz, y = 0)
  const leaf = (q) => (N ? { ...q, parent: N } : { ...q, ...(open ? { pivot: [-(q.at?.[0] ?? 0), -(q.at?.[1] ?? 0), hz - (q.at?.[2] ?? 0)], rotate: [-ang * open, 0, 0] } : {}) });
  const Q = R + 7;
  const parts = [];
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const arc = [...Array(7).keys()].map((i) => { const a = (Math.PI / 2) * (i / 6); return [r3(sx * Math.cos(a) * (R + 1)), r3(sz * Math.sin(a) * (R + 1))]; });
    const pts = [[sx * Q, 0], [sx * Q, sz * Q], [0, sz * Q], ...arc.slice().reverse()];
    const area = pts.reduce((s, q, i) => { const w = pts[(i + 1) % pts.length]; return s + q[0] * w[1] - w[0] * q[1]; }, 0);
    parts.push({ type: 'shape', points: area < 0 ? pts.slice().reverse() : pts, d: 2, plane: 'xz', at: [0, -1, 0], texture: dark });
  }
  parts.push({ type: 'tube', path: ring(R + 3, 1.5), r: 3, sides: 6, caps: false, texture: T });
  parts.push({ type: 'tube', path: ring(R + 0.5, 1.2), r: 0.9, sides: 4, caps: false, color: lit, material: { preset: 'emissive_panel' } });
  parts.push(N ? { type: 'cylinder', name: N, r: R - 0.5, h: 2.5, segments: 24, at: [0, -2, 0], pivot: [0, 2, hz], texture: T } : leaf({ type: 'cylinder', r: R - 0.5, h: 2.5, segments: 24, at: [0, -2, 0], texture: T }));
  for (const [f, rr2] of [[0.82, 1.4], [0.58, 1.1], [0.34, 0.9]]) parts.push(leaf({ type: 'tube', path: ring(R * f, 0.9), r: rr2, sides: 4, caps: false, texture: dark }));
  parts.push(leaf({ type: 'cylinder', r: R * 0.16, h: 2.4, segments: 12, at: [0, 0.4, 0], texture: 'kit_metal' }));
  for (let i = 0; i < 3; i++) parts.push(leaf({ type: 'box', w: R * 0.9, h: 1.2, d: 2.4, at: [0, 0.4, 0], rotate: [0, i * 60, 0], texture: 'kit_hazard' }));
  parts.push({ type: 'hinge', len: 14, r: 2.4, count: 3, at: [0, 2, hz] });
  const clips = N ? { [p.clip ?? `${k.id}_open`]: { keys: [{ t: 0, parts: {} }, { t: n(p.duration, 1.6), parts: { [N]: { rot: [-ang, 0, 0] } }, ease: 'smooth' }] } } : {};
  parts.push({ type: 'light', at: [R + 9, 3, 0], color: lit, intensity: 0.5, range: 70, bulb: 1.2 });
  parts.push({ type: 'marker', kind: 'door', at: [-R + 2, 0, 0], dir: [0, 1, 0], data: { door: k.id, style: 'ring', w: r3(R * 1.6), h: r3(R * 2 - 4) } });
  parts.push({ type: 'marker', kind: 'trigger', at: [0, 0, 0], dir: [0, 1, 0], data: { trigger: 'door', id: k.id, w: R * 2, h: R * 2, d: 64 } });
  return { parts, clips };
}, 'r?:38 (opening radius px: 2.4 m door),open?:0..1 (static),open_angle?:105,glow? (round airlock door in the local xz plane facing +y, local +x = up: square adapter plate with a round cut, collar, lit ring, leaf with concentric rings, hub + locking bars, exposed hinge; named: clip <name>_open; door marker + trigger)');

registerAssembly('screen_arm', (p, k) => {
  // articulated monitor arm from a wall / seat mount: base knuckle, two links, screen with an emissive UI face
  const reach = n(p.reach, 18), sw = n(p.w, 14), sh = n(p.h, 10), a1 = n(p.angle, 35) * (Math.PI / 180), T = tx(p, 'texture', 'kit_metal_dark');
  const j1 = [0, 0, 0], j2 = [r3(Math.sin(a1) * reach * 0.5), r3(reach * 0.25), r3(Math.cos(a1) * reach * 0.5)], j3 = [r3(j2[0] * 0.4), r3(j2[1] + reach * 0.15), r3(j2[2] + reach * 0.5)];
  const parts = [
    { type: 'cylinder', r: 1.6, h: 3, segments: 8, at: [0, -1.5, 0], texture: T },
    { type: 'beam', from: j1, to: j2, s: 1.4, texture: 'kit_metal' },
    { type: 'cylinder', r: 1.3, h: 2.4, segments: 8, at: [j2[0], j2[1] - 1.2, j2[2]], texture: T },
    { type: 'beam', from: j2, to: j3, s: 1.2, texture: 'kit_metal' },
    { type: 'box', w: sw, h: sh, d: 1.6, at: [j3[0], j3[1] - sh / 2, j3[2] + 0.8], rotate: [n(p.tilt, -10), n(p.yaw, 0), 0], texture: T, faces: { back: tx(p, 'screen', 'kit_screen') }, material: { preset: 'emissive_panel' } },
    { type: 'marker', kind: 'screen', at: [j3[0], j3[1], j3[2]], dir: [0, 0, -1], data: { screen: `${k.id}_screen`, w: sw, h: sh, ui: true } },
  ];
  return { parts };
}, 'reach?:18,w?:14,h?:10,angle?:35,tilt?:-10,yaw?,textures:{texture,screen} (articulated screen arm; the screen faces -z toward the user; screen marker)');

registerAssembly('pilot_seat', (p, k) => {
  // flight seat facing +z: pedestal, perforated leather cushions, armrest control pods with joysticks, screen arms both sides
  const L = tx(p, 'leather', 'kit_leather'), T = tx(p, 'texture', 'kit_metal_dark'), rub = 'kit_rubber';
  const parts = [
    { type: 'marker', kind: 'seat', at: [0, 0, 0], dir: [0, 0, 1], data: { seat: p.id ?? 'pilot' } },
    { type: 'box', w: 14, h: 10, d: 16, at: [0, 0, -2], texture: T, bevel: 1 },
    { type: 'box', w: 20, h: 5, d: 19, at: [0, 10, 0], texture: L, bevel: 1.5 },
    { type: 'box', w: 20, h: 30, d: 5, at: [0, 14, -10], rotate: [-12, 0, 0], texture: L, bevel: 1.5 },
    { type: 'box', w: 22, h: 30, d: 3, at: [0, 13, -13], rotate: [-12, 0, 0], texture: T, bevel: 1 },
    { type: 'box', w: 12, h: 8, d: 5, at: [0, 44, -17], rotate: [-12, 0, 0], texture: L, bevel: 1.2 },
  ];
  for (const s of [1, -1]) {
    parts.push({ type: 'box', w: 6, h: 3, d: 18, at: [s * 13, 20, 1], texture: rub, bevel: 0.8 });
    parts.push({ type: 'box', w: 7, h: 4, d: 8, at: [s * 13, 23, 6], texture: T, faces: { top: 'kit_screen' }, bevel: 0.6 });
    parts.push({ type: 'cylinder', r: 0.9, h: 6, segments: 6, at: [s * 13, 27, 7], rotate: [12, 0, 0], texture: rub });
    parts.push({ type: 'box', w: 2.6, h: 3.4, d: 2.6, at: [s * 13, 32.5, 8.2], texture: rub, bevel: 0.5 });
    parts.push({ type: 'box', w: 3, h: 12, d: 3, at: [s * 13, 8, 1], texture: T });
    parts.push({ type: 'screen_arm', at: [s * 18, 28, -4], reach: 16, w: 12, h: 9, angle: s * 30, yaw: s * -18, id: `${k.id}_arm_${s > 0 ? 'l' : 'r'}` });
  }
  return { parts };
}, 'pilot seat facing +z (player-sized): pedestal, perforated leather (kit_leather), armrest pods with joysticks and lit button tops, articulated screen arms both sides; seat marker');

const MODULE_LABEL = { weapon_rack: 'WEAPON RACK', storage: 'PERSONAL STORAGE', component: 'COMPONENT BAY' };
registerAssembly('locker_wall', (p, k) => {
  // wall module facing +z (back on z = 0): framed recess with weapon slots / locker doors / labelled covers, lit header
  const kind = p.kind ?? 'storage';
  if (!MODULE_LABEL[kind]) throw new Error('locker_wall kind must be weapon_rack|storage|component');
  const w = n(p.w, 64), h = n(p.h, 72), d = n(p.d, 10), T = tx(p, 'texture', 'kit_panel_light'), dark = tx(p, 'dark', 'kit_metal_dark'), lit = p.glow ?? '#60c8ff';
  const y0 = n(p.y, 4);
  const parts = [
    { type: 'box', w, h, d, at: [0, y0, 0], texture: T, insets: [{ face: 'front', rect: [3, 9, w - 6, h - 12], depth: d - 2, texture: dark, side: 'kit_metal' }] },
    { type: 'box', w: w - 8, h: 3, d: 0.6, at: [0, y0 + h - 7, d / 2 + 0.3], color: lit, material: { preset: 'emissive_panel' } },
    { type: 'decal', text: p.label ?? MODULE_LABEL[kind], px: 0.45, color: '#1c1e22', at: [0, y0 + h - 3.4, d / 2 + 0.25] },
  ];
  const iw = w - 6, ih = h - 12, zb = -d / 2 + 2.2;
  if (kind === 'weapon_rack') {
    const slots = Math.max(1, Math.round(n(p.slots, Math.floor(iw / 12))));
    for (let i = 0; i < slots; i++) {
      const x = -iw / 2 + (iw * (i + 0.5)) / slots;
      if (i < slots - 1) parts.push({ type: 'box', w: 1, h: ih - 4, d: d - 3, at: [r3(x + iw / slots / 2), y0 + 5, zb + (d - 3) / 2], color: '#2a2c30' });
      parts.push({ type: 'box', w: 3.4, h: 22, d: 3, at: [r3(x), y0 + 26, zb + 2], texture: 'kit_metal_dark' }, { type: 'box', w: 2.6, h: 12, d: 2.6, at: [r3(x), y0 + 14, zb + 2.2], texture: 'kit_rubber' }, { type: 'cylinder', r: 0.7, h: 14, segments: 6, at: [r3(x), y0 + 48, zb + 3], texture: 'kit_metal' });
      parts.push({ type: 'box', w: 1.6, h: 1.2, d: 0.4, at: [r3(x), y0 + ih + 2, d / 2 - 1], color: i % 3 ? '#40ff70' : '#ffb040', material: { preset: 'emissive_panel' } });
    }
  } else if (kind === 'storage') {
    const cols = Math.max(1, Math.round(n(p.cols, Math.floor(iw / 20))));
    for (let i = 0; i < cols; i++) {
      const x = -iw / 2 + (iw * (i + 0.5)) / cols, dw = iw / cols - 1.6;
      parts.push({ type: 'box', w: r3(dw), h: ih - 2, d: 1.4, at: [r3(x), y0 + 10, d / 2 - 3], texture: T, insets: [{ face: 'front', rect: [2, 4, dw - 4, ih * 0.3], depth: 0.4 }] });
      parts.push({ type: 'box', w: 1.2, h: 8, d: 1.2, at: [r3(x + dw / 2 - 3), y0 + 10 + ih * 0.45, d / 2 - 1.2], texture: 'kit_rubber' });
      parts.push({ type: 'decal', text: String(i + 1).padStart(2, '0'), px: 0.4, color: '#2a2c30', at: [r3(x), y0 + 10 + ih - 6, d / 2 - 1.5] });
    }
  } else {
    const names = p.covers ?? ['PWR', 'COOL', 'SHLD', 'QDRV', 'AUX', 'LIFE'];
    const cols = 2, rows = Math.ceil(names.length / cols);
    names.forEach((nm, i) => {
      const c = i % cols, r = Math.floor(i / cols), cw = iw / cols - 2, ch = ih / rows - 2;
      const x = -iw / 2 + (iw * (c + 0.5)) / cols, y = y0 + 9 + (ih * (rows - r - 0.5)) / rows;
      parts.push({ type: 'box', w: r3(cw), h: r3(ch), d: 1.4, at: [r3(x), r3(y - ch / 2), d / 2 - 3], texture: 'kit_metal', insets: [{ face: 'front', rect: [1.5, 1.5, cw - 3, ch - 3], depth: 0.3 }] });
      parts.push({ type: 'decal', text: nm, px: 0.45, color: '#e8e4d8', bg: '#2a2c30', at: [r3(x), r3(y + ch / 2 - 4), d / 2 - 1.45] });
      parts.push({ type: 'decal', kind: 'stripes', len: 12, px: 0.5, color: '#d0a020', at: [r3(x), r3(y - ch / 2 + 2.5), d / 2 - 1.45] });
    });
  }
  parts.push({ type: 'light', at: [0, y0 + h - 5, d / 2 + 3], color: lit, intensity: 0.35, range: 60, bulb: false });
  return { parts };
}, 'kind:weapon_rack|storage|component, w?:64, h?:72, d?:10, y?:4, label?, slots? (weapon_rack), cols? (storage), covers?:[names] (component), glow? (wall module centred on z = 0 facing +z: framed recess, gun slots with status lights / numbered locker doors / labelled covers, lit header + label decal)');

registerAssembly('portal_arch', (p) => {
  // chamfered octagonal bulkhead portal round a corridor (plane xy, centred on x, floor at y = 0)
  const wi = n(p.w, 72), hi = n(p.h, 84), ci = n(p.chamfer, 16), fw = n(p.frame, 8), d = n(p.d, 8), T = tx(p, 'texture', 'kit_panel_light'), dark = tx(p, 'dark', 'kit_metal_dark');
  // chamfered at the head only: the jambs run straight down to the floor (nothing to trip over)
  const oct = (w, h, c) => [[-w / 2, 0], [w / 2, 0], [w / 2, 0], [w / 2, h - c], [w / 2 - c, h], [-w / 2 + c, h], [-w / 2, h - c], [-w / 2, 0]];
  const I = oct(wi, hi, ci), O = oct(wi + 2 * fw, hi + fw, ci + fw * 0.6);
  O[0][1] = O[1][1] = O[2][1] = O[7][1] = 0;
  const parts = [];
  for (let e = 1; e < 8; e++) { // the floor edge (e = 0) stays open
    if (e === 7 || e === 1) continue; // no bottom chamfers
    if (false) {
      const a = I[e], b = I[(e + 1) % 8], A = O[e], B = O[(e + 1) % 8];
      const pts = [a, b, B, A].map((q) => q.map(r3));
      const area = pts.reduce((s, q, i) => { const w = pts[(i + 1) % 4]; return s + q[0] * w[1] - w[0] * q[1]; }, 0);
      parts.push({ type: 'shape', points: area < 0 ? pts.reverse() : pts, d, plane: 'xy', texture: dark });
      continue;
    }
    const a = I[e], b = I[(e + 1) % 8], A = O[e], B = O[(e + 1) % 8];
    const pts = [a, b, B, A].map((q) => q.map(r3));
    const area = pts.reduce((s, q, i) => { const w = pts[(i + 1) % 4]; return s + q[0] * w[1] - w[0] * q[1]; }, 0);
    parts.push({ type: 'shape', points: area < 0 ? pts.reverse() : pts, d, plane: 'xy', texture: T });
  }
  parts.push({ type: 'box', w: wi - 2 * ci, h: 1.4, d: d + 1, at: [0, hi - 1.4, 0], color: p.glow ?? '#60c8ff', material: { preset: 'emissive_panel' } });
  for (const s of [1, -1]) parts.push({ type: 'box', w: 1, h: Math.min(40, hi - ci), d: d + 0.6, at: [s * (wi / 2 + 0.2), 0, 0], texture: 'kit_hazard' });
  return { parts };
}, 'w?:72,h?:84 (clear opening, >= 1.4 x 2.3 m),chamfer?:16,frame?:8,d?:8 (chamfered octagonal bulkhead portal, open at the floor, light bar on the head, hazard jambs)');

// ---------- ship parts with volume (V1): airfoil wings, oleo gear + level stance, engines on mounts, framed canopies ----------
// Colours are livery roles ("@base", "@secondary", "@accent", "@marking", "@emissive", "@trim", "@glass",
// "@metal": shipkit.js resolves them from the model's livery), so a new ship part needs no colour at
// all and a whole ship changes scheme with one livery option. Every part returns named anchors.
const D2R = Math.PI / 180;
const MASS_K = { light: 0.8, medium: 1, heavy: 1.35 };
const massK = (m) => { const v = MASS_K[m ?? 'medium']; if (v === undefined) throw new Error('mass must be light|medium|heavy'); return v; };
const roleOf = (k, region, d) => { const r = k.ship?.regions?.[region]; return r === null ? null : `@${r ?? d}`; };
const WING_KEYS = ['span', 'root', 'tip', 'chord', 'le', 'sweep', 'thickness', 'tip_thickness', 'section', 'camber', 'le_radius', 'te_radius', 'twist', 'tip_shape', 'tip_size', 'segments'];
const SURF_RE = /^[a-z][a-z0-9_]{0,23}$/;

function wingParts(p, k) {
  let side = p.side ?? 'both';
  if (!['both', 'left', 'right', 'center'].includes(side)) throw new Error('side must be both|left|right|center');
  if (p._mirror) side = side === 'left' ? 'right' : side === 'right' ? 'left' : side;
  const center = side === 'center';
  const W = {};
  for (const key of WING_KEYS) if (p[key] !== undefined) W[key] = p[key];
  W.dihedral = n(p.dihedral, center ? 90 : 0);
  const winglet = W.tip_shape === 'winglet';
  if (winglet) W.tip_shape = 'square';
  const P = wingPlan(W);
  const rootX = center ? 0 : n(p.root_x, 0), body = p.color ?? p.texture ?? '@base';
  const tipC = p.tip_color ?? roleOf(k, 'tips', 'accent'), band = tipC ? Math.max(0, Math.min(0.45, n(p.tip_band, 0.1))) : 0;
  const hinge = Math.max(0.45, Math.min(0.9, n(p.hinge, 0.74))), gap = 0.012;
  const surf = Object.entries(p.surfaces ?? {}).map(([nm, r]) => {
    if (!SURF_RE.test(nm) || !Array.isArray(r) || r.length !== 2) throw new Error(`surfaces.${nm} must be [s0, s1] (span fractions), e.g. surfaces:{flap:[0.1,0.45], aileron:[0.55,0.9]}`);
    const [a, b] = r.map(Number);
    if (!(a >= 0 && b <= 1 && b - a >= 0.05)) throw new Error(`surfaces.${nm} must be [s0, s1] with 0 <= s0 < s1 <= 1 (at least 0.05 apart)`);
    return { nm, a, b };
  });
  for (let i = 0; i < surf.length; i++) for (let j = i + 1; j < surf.length; j++) if (surf[i].a < surf[j].b && surf[j].a < surf[i].b) throw new Error(`surfaces ${surf[i].nm} and ${surf[j].nm} overlap`);
  const cuts = [...new Set([0, 1, ...(band ? [1 - band] : []), ...surf.flatMap((s) => [s.a, s.b])])].sort((a, b) => a - b);
  // a center panel (fin) copied by mirror:"x" is built mirrored (s = -1, no side suffix)
  const sides = side === 'both' ? [1, -1] : side === 'left' ? [1] : side === 'right' ? [-1] : [p._mirror ? -1 : 0];
  const segs = Math.max(4, Math.round(n(p.segments, 8)));
  const base = { type: 'airfoil', ...W, segments: segs };
  const parts = [], anchors = {}, keys = {};
  const hps = (Array.isArray(p.hardpoints) ? p.hardpoints : [0.55]).map(Number).filter((s) => s > 0 && s < 1);
  for (const s of sides) {
    const sfx = sides.length > 1 ? (s > 0 ? '_l' : '_r') : '';
    const node = sides.length > 1 ? k.node(s > 0 ? 'l' : 'r') : k.node();
    const place = { at: [s * rootX, 0, 0], ...(s < 0 ? { scale: [-1, 1, 1] } : {}) };
    let named = false;
    for (let c = 0; c < cuts.length - 1; c++) {
      const a = cuts[c], b = cuts[c + 1], mid = (a + b) / 2;
      const cs = surf.find((q) => mid > q.a && mid < q.b), isTip = band && a >= 1 - band - 1e-9;
      const col = isTip ? tipC : body;
      const own = !named && node ? { name: node } : node ? { parent: node } : {};
      named = true;
      parts.push({ ...base, ...place, ...own, s: [a, b], c: [0, cs ? hinge - gap : 1], color: col });
    }
    // one panel per control surface (even where the tip band cuts the span), hinged on its own pivot
    for (const cs of surf) {
      const mid = (cs.a + cs.b) / 2, sn = node ? `${node}.${cs.nm}` : null, pv = wingPoint(P, stationAt(P, mid), hinge, 0);
      // a scale about the pivot mirrors about it: the right side's at moves by 2 pivot x so the panel lands mirrored about x = 0
      parts.push({ ...base, ...place, s: [cs.a + 0.004, cs.b - 0.004], c: [hinge + gap, 1], color: body, ...(sn ? { name: sn, parent: node, pivot: pv.map(r3), ...(s < 0 ? { at: [r3(-rootX - 2 * pv[0]), 0, 0] } : {}) } : {}) });
      if (sn) { const vert = Math.abs(Math.sin(P.dihedral * D2R)) > 0.7, sg = cs.nm.includes('aileron') ? s || 1 : 1, d = cs.nm.includes('flap') ? -25 : cs.nm.includes('aileron') ? -15 * sg : 15; keys[sn] = { rot: vert ? [0, d, 0] : [d, 0, 0] }; }
    }
    const T1 = stationAt(P, 1), T0 = stationAt(P, 0), toW = (q) => [s < 0 ? -(q[0] + rootX) : q[0] + (s ? rootX : 0), q[1], q[2]].map(r3);
    if (winglet) {
      const wl = n(p.tip_size, T1.c * 0.9), tl = wingPoint(P, T1, 0, 0), wa = n(p.tip_angle, 75);
      parts.push({ type: 'airfoil', ...(node ? { parent: node } : {}), at: [s * (tl[0] + rootX), tl[1], 0], ...(s < 0 ? { scale: [-1, 1, 1] } : {}), span: wl, root: T1.c * 0.95, tip: T1.c * 0.45, le: [[0, T1.le], [1, T1.le - wl * Math.tan(35 * D2R)]], thickness: Math.max(0.06, P.tc(1)), dihedral: P.dihedral + wa, section: P.section, segments: segs, color: tipC ?? body });
      const wd = (P.dihedral + wa) * D2R;
      anchors[`${sfx}.winglet_tip`] = toW([tl[0] + wl * Math.cos(wd), tl[1] + wl * Math.sin(wd), T1.le - wl * Math.tan(35 * D2R) - T1.c * 0.2]);
    }
    const A = { root: wingPoint(P, T0, 0.25, 0), root_le: wingPoint(P, T0, 0, 0), root_te: wingPoint(P, T0, 1, 0), tip: wingPoint(P, T1, 0.25, 0), tip_le: wingPoint(P, T1, 0, 0), tip_te: wingPoint(P, T1, 1, 0), top: wingPoint(P, stationAt(P, 0.3), 0.35, 1), mid: wingPoint(P, stationAt(P, 0.5), 0.4, -1) };
    hps.forEach((hs, i) => { A[`hp_${i + 1}`] = wingPoint(P, stationAt(P, hs), 0.4, -1); });
    for (const [nm, q] of Object.entries(A)) anchors[`${sfx}.${nm}`] = toW(q);
    if (!center && p.nav_lights !== false) parts.push({ type: 'light', at: toW(wingPoint(P, T1, 0.1, 0)), color: s > 0 ? '#ff3030' : '#30ff60', intensity: 0.5, range: 48, bulb: Math.max(0.8, T1.c * 0.04), ...(node ? { parent: node } : {}) });
  }
  const clips = k.rig && Object.keys(keys).length ? { [p.clip ?? 'control_check']: { keys: [{ t: 0, parts: {} }, { t: n(p.duration, 1), parts: keys, ease: 'smooth' }] } } : {};
  return { parts, clips, anchors };
}
registerAssembly('ship_wing', wingParts, 'span?:64,root?:48,tip? (chords px) | chord?:[[s,len],..] (s = span fraction: cranks),sweep?:25 (deg, leading edge) | le?:[[s,z],..] (leading-edge z),thickness?:0.11 (of the chord, min 0.04),tip_thickness?,section?:symmetric|cambered|flat_bottom|lens|wedge|hex,dihedral?,twist?,le_radius?,te_radius? (0..1),tip_shape?:square|rounded|raked|winglet,tip_size?,tip_angle?:75,tip_band?:0.1 (livery tips colour),surfaces?:{flap:[s0,s1],aileron:[s0,s1],..} (hinge?:0.74 of the chord; named: nodes <name>.l.<surface>, clip control_check),hardpoints?:[s..],side?:both|left|right|center,root_x?,color? -> anchors <id>_l/_r.root|tip|root_le|tip_le|tip_te|top|mid|hp_1');
registerAssembly('ship_fin', (p, k) => wingParts({ span: 40, root: 56, tip: 22, sweep: 40, thickness: 0.08, hardpoints: [], ...p, side: p.side ?? 'center', dihedral: p.dihedral ?? 90 }, k), 'ship_wing with side:"center", dihedral:90 (vertical fin; canted pair: side:"both", dihedral:65; tailplanes and canards are small ship_wings) -> anchors <id>.root|tip|..');

const footOf = (foot, r, fs) => {
  if (foot === 'wheel' || foot === 'twin_wheel') { const rw = fs ?? r * 2.6; return { th: rw, rw }; }
  if (foot === 'skid') return { th: r * 1.2, len: fs ?? r * 12 };
  if (foot === 'pad') return { th: r * 0.9, rp: fs ?? r * 3.2 };
  throw new Error('foot must be pad|wheel|twin_wheel|skid');
};
registerAssembly('ship_gear', (p, k) => {
  // one oleo leg under its mount (y = 0): outer strut, chrome piston, scissor link, drag brace, foot, bay + two doors
  const K = massK(p.mass), ground = n(p.ground, 0);
  const h = n(p.h, k.origin && k.origin[1] - ground > 0 ? k.origin[1] - ground : 24); // default: from the mount (where the part lands) down to the ground
  if (!(h > 0)) throw new Error('ship_gear h (strut length from the mount down to the ground) must be > 0; by default it is the mount height above the ground');
  const r = n(p.r, Math.max(1.2, 0.012 * n(p.ship_len, h * 7.5) * K)), foot = p.foot ?? 'wheel';
  const F = footOf(foot, r, p.foot_size === undefined ? undefined : n(p.foot_size, 0)), Ls = h - F.th;
  if (!(Ls > r * 2)) throw new Error(`ship_gear: the strut (${r3(h)} high) is too short for its foot; lower the mount or use foot:"pad"`);
  const strut = tx(p, 'strut', '@trim'), chrome = tx(p, 'piston', '#c9cdd2'), doorC = tx(p, 'door', '@base'), dark = tx(p, 'dark', '#15181c'), mark = tx(p, 'marking', '@accent');
  const bw = n(p.door_w, r * 7), bd = n(p.door_d, Math.max(Ls * 0.7, r * 8)), bay = p.bay !== false, dir = p.retract === 'forward' ? -1 : 1;
  const N = k.node(), Pn = k.node('piston'), deployed = k.rig ? true : p.deployed !== false;
  const S = N ? { parent: N } : {}, PP = Pn ? { parent: Pn } : S;
  const parts = [];
  if (bay) parts.push({ type: 'box', w: bw, h: 0.5, d: bd, at: [0, -0.2, 0], color: dark });
  if (deployed) {
    parts.push({ type: 'cylinder', name: N ?? undefined, r, h: Ls * 0.62, segments: 10, at: [0, -Ls * 0.62, 0], pivot: [0, Ls * 0.62, 0], color: strut });
    parts.push({ type: 'cylinder', ...S, r: r * 1.18, h: r * 0.5, segments: 10, at: [0, -Ls * 0.62 - r * 0.1, 0], color: strut });
    parts.push({ type: 'cylinder', name: Pn ?? undefined, ...S, r: r * 0.66, h: Ls * 0.46, segments: 10, at: [0, -Ls, 0], color: chrome, material: 'bare_metal' });
    for (const [a, b] of [[[0, -Ls * 0.56, r * 1.05], [0, -Ls * 0.77, r * 2.3]], [[0, -Ls * 0.77, r * 2.3], [0, -Ls * 0.96, r * 0.9]]]) parts.push({ type: 'beam', ...PP, from: a, to: b, s: r * 0.42, color: strut });
    parts.push({ type: 'beam', ...S, from: [0, -Ls * 0.38, -r * 0.8], to: [0, -r * 0.4, -dir * bd * 0.42], s: r * 0.55, color: strut });
    parts.push({ type: 'tube', ...S, path: [[r * 1.08, -0.5, 0], [r * 1.08, -Ls * 0.6, 0]], r: Math.max(0.2, r * 0.13), sides: 4, color: '#b03a2e' });
    const fN = k.node('foot'), fp = fN ? { name: fN, ...(Pn ? { parent: Pn } : {}) } : PP, fc = fN ? { parent: fN } : PP;
    if (foot === 'pad') {
      parts.push({ type: 'cylinder', ...fp, r: F.rp, h: F.th * 0.7, segments: 14, at: [0, -h, 0], color: strut });
      parts.push({ type: 'cylinder', ...fc, r: F.rp * 0.55, h: F.th * 0.32, segments: 12, at: [0, -h + F.th * 0.68, 0], color: chrome });
    } else if (foot === 'skid') {
      parts.push({ type: 'box', ...fp, w: r * 2.4, h: F.th, d: F.len, at: [0, -h, 0], bevel: r * 0.4, color: strut });
    } else {
      const ww = r * 1.9, xs = foot === 'twin_wheel' ? [-(r * 0.9 + ww / 2), r * 0.9 + ww / 2] : [0];
      xs.forEach((xc, i) => {
        parts.push({ type: 'cylinder', ...(i === 0 ? fp : fc), r: F.rw, h: ww, segments: 16, rotate: [0, 0, 90], at: [xc + ww / 2, -h + F.rw, 0], color: '#1e1f22', material: 'rubber' });
        parts.push({ type: 'cylinder', ...fc, r: F.rw * 0.55, h: ww * 1.06, segments: 10, rotate: [0, 0, 90], at: [xc + ww * 0.53, -h + F.rw, 0], color: chrome });
      });
      parts.push({ type: 'box', ...fc, w: r * 1.2, h: r * 1.6, d: r * 1.2, at: [0, -Ls - r * 0.3, 0], color: strut });
    }
    if (bay) for (const sd of [1, -1]) {
      const dn = k.node(sd > 0 ? 'door_l' : 'door_r'), dt = Math.max(0.5, r * 0.22);
      parts.push({ type: 'box', name: dn ?? undefined, w: dt, h: bw * 0.48, d: bd, at: [sd * (bw / 2), -bw * 0.48, 0], pivot: [0, bw * 0.48, 0], color: doorC });
      parts.push({ type: 'box', ...(dn ? { parent: dn } : {}), w: dt * 1.1, h: r * 0.55, d: bd * 0.96, at: [sd * (bw / 2), -bw * 0.48, 0], color: mark });
    }
  } else if (bay) for (const sd of [1, -1]) parts.push({ type: 'box', w: bw / 2, h: Math.max(0.5, r * 0.22), d: bd, at: [sd * bw / 4, -0.6, 0], color: doorC });
  const sockets = {}, clips = {};
  if (k.rig) {
    sockets[`${k.id}_contact`] = { part: k.node('foot'), at: [0, -h, 0], look: [0, -1, 0] };
    const doors = (closed) => (bay ? { [k.node('door_l')]: { rot: [0, 0, closed ? -90 : 0] }, [k.node('door_r')]: { rot: [0, 0, closed ? 90 : 0] } } : {});
    const up = { [N]: { rot: [dir * 90, 0, 0] }, [Pn]: { at: [0, h * 0.3, 0] } }, comp = { [Pn]: { at: [0, h * 0.3, 0] } };
    clips[p.clip ?? 'gear_retract'] = { keys: [{ t: 0, parts: {} }, { t: 0.4, parts: comp, ease: 'smooth' }, { t: 1.2, parts: { ...up }, ease: 'smooth' }, { t: 1.6, parts: { ...up, ...doors(true) }, ease: 'smooth' }] };
    clips[p.deploy_clip ?? 'gear_deploy'] = { keys: [{ t: 0, parts: { ...up, ...doors(true) } }, { t: 0.4, parts: { ...up }, ease: 'smooth' }, { t: 1.2, parts: comp, ease: 'smooth' }, { t: 1.6, parts: {}, ease: 'smooth' }] };
  }
  return { parts, sockets, clips, anchors: { '.top': [0, 0, 0], '.contact': [0, -h, 0], '.door': [bw / 2, 0, 0] } };
}, 'h? (mount to ground; default at.y - ground),ground?:0,r? (default 1.2 % of ship_len x mass),ship_len?,mass?:light|medium|heavy,foot?:wheel|twin_wheel|pad|skid,foot_size?,door_w?,door_d?,bay?:true,retract?:back|forward,deployed?:true (oleo leg: strut, chrome piston, scissor link, drag brace, foot, bay with two doors; named: nodes <name>, .piston, .foot, .door_l/r, clips gear_retract + gear_deploy, socket <name>_contact) -> anchors <id>.top|contact|door');

const hullBottom = (S, H, x, z) => {
  // lowest hull surface point above (x, z): scans the lower half of the section at that station
  const at = (Array.isArray(H.at) ? H.at : [0, 0, 0]).map(Number), t = S.tOf(z - at[2]);
  if (t < 0 || t > 1) return null;
  let best = null, prev = S.point(t, 0.25);
  const lx = x - at[0];
  for (let i = 1; i <= 64; i++) {
    const q = S.point(t, 0.25 + (0.5 * i) / 64);
    if ((prev[0] - lx) * (q[0] - lx) <= 0 && Math.abs(q[0] - prev[0]) > 1e-9) { const f = (lx - prev[0]) / (q[0] - prev[0]), y = prev[1] + (q[1] - prev[1]) * f + at[1]; if (best === null || y < best) best = y; }
    prev = q;
  }
  return best;
};
const convexHas = (pts, x, z) => {
  const P = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const q of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of P.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
  const H = [...lo.slice(0, -1), ...up.slice(0, -1)];
  if (H.length < 3) return false;
  return H.every((a, i) => cr(a, H[(i + 1) % H.length], [x, z]) >= -1e-9);
};
registerAssembly('gear_set', (p, k) => {
  // three or more legs that all reach the ground (y = ground) from the hull's underside: the ship stands level
  const ground = n(p.ground, 0), K = massK(p.mass), layout = p.legs ? 'custom' : p.layout ?? 'tricycle';
  let H = null;
  if (p.hull !== undefined || !p.legs) { try { H = k.hullOf(p.hull); } catch (e) { if (p.hull !== undefined) throw e; } }
  const S = H ? k.surface(H) : null, Hat = (H && Array.isArray(H.at) ? H.at : [0, 0, 0]).map(Number);
  const shipLen = n(p.ship_len, H ? Number(H.length ?? 320) : 288);
  let legs = p.legs ?? (H ? null : [[0, 40, 64], [40, 40, -40], [-40, 40, -40]]); // no hull: a default tripod (mount 40 px)
  if (!legs) {
    const w = (t) => S.extentAt(t).w, z = (t) => Hat[2] + S.z(t);
    const L = { tricycle: [[0, 0.82], [0.75, 0.3], [-0.75, 0.3]], quad: [[0.7, 0.78], [-0.7, 0.78], [0.75, 0.25], [-0.75, 0.25]], tail: [[0.75, 0.7], [-0.75, 0.7], [0, 0.08]] }[layout];
    if (!L) throw new Error('layout must be tricycle|quad|tail (or give legs:[[x,z],..])');
    legs = L.map(([fx, t]) => [Hat[0] + fx * w(t), z(t)]);
  }
  if (!Array.isArray(legs) || legs.length < 3) throw new Error('gear_set needs 3 or more legs: legs:[[x,z],..] (under the hull) or [[x,y,z],..] (y = mount height)');
  const foot = p.foot ?? (p.mass === 'heavy' ? 'pad' : 'wheel'), rr = n(p.r, Math.max(1.2, 0.012 * shipLen * K));
  const parts = [], pts = [], struts = [];
  legs.forEach((lg, i) => {
    if (!Array.isArray(lg) || (lg.length !== 2 && lg.length !== 3)) throw new Error(`legs[${i}] must be [x,z] or [x,y,z]`);
    const x = Number(lg[0]), z = Number(lg[lg.length - 1]);
    let y = lg.length === 3 ? Number(lg[1]) : S ? hullBottom(S, H, x, z) : null;
    if (y === null || !Number.isFinite(y)) throw new Error(`legs[${i}] [${r3(x)}, ${r3(z)}] is not under the hull (outside its width or length there): move it in, or give [x, y, z] with the mount height (a boom, a wing)`);
    if (lg.length === 2) y += 0.3; // a little into the skin
    const h = y - ground;
    if (!(h > rr * 3)) throw new Error(`legs[${i}]: mount y ${r3(y)} is only ${r3(h)} above the ground; raise the hull (at y) or lower ground`);
    const nose = layout === 'tricycle' && i === 0;
    parts.push({ type: 'ship_gear', ...(k.node() ? { name: `${k.node()}_${i + 1}` } : { id: `${k.id}_${i + 1}` }), at: [r3(x), r3(y), r3(z)], h: r3(h), r: r3(nose ? rr * 0.85 : rr), foot: nose ? p.nose_foot ?? foot : foot, mass: p.mass, ...(p.retract ? { retract: p.retract } : {}), ...(p.deployed === false ? { deployed: false } : {}), ...(p.textures ? { textures: p.textures } : {}) });
    pts.push([x, ground, z]); struts.push(h);
  });
  const cg = H ? n(p.cg, Hat[2]) : p.cg === undefined ? undefined : n(p.cg, 0);
  const report = { kind: 'gear', layout, ground, points: pts, struts, r: rr, ...(cg === undefined ? {} : { cg, cg_inside: convexHas(pts.map((q) => [q[0], q[2]]), Hat[0], cg) }) };
  return { parts, report };
}, 'hull?:<hull id> (default the first hull),layout?:tricycle|quad|tail | legs?:[[x,z],..]|[[x,y,z],..],ground?:0,ship_len? (default the hull length),mass?:light|medium|heavy,foot?:wheel|pad|twin_wheel|skid,nose_foot?,r?,cg? (z of the centre of mass; default the hull centre),retract?,deployed? (every leg reaches y = ground from the hull underside, so the ship stands level; the reply reports the stance; named: legs <name>_1..n; keep the part at the origin)');

registerAssembly('ship_engine', (p, k) => {
  // nacelle on a mount: the mount point is the part origin, the nacelle sits above it (below:true = under it)
  const r = n(p.r, 12), L = n(p.len, r * 4.4), nac = p.nacelle ?? 'round', intake = p.intake ?? 'front', noz = p.nozzle ?? 'round', mount = p.mount ?? 'pylon';
  if (!['round', 'square', 'flat'].includes(nac)) throw new Error('nacelle must be round|square|flat');
  if (!['front', 'side', 'chin', 'none'].includes(intake)) throw new Error('intake must be front|side|chin|none');
  if (!['round', 'rect', 'petals'].includes(noz)) throw new Error('nozzle must be round|rect|petals');
  if (!['pylon', 'blended', 'podded', 'none'].includes(mount)) throw new Error('mount must be pylon|blended|podded|none');
  const dy = p.below ? -1 : 1, wR = nac === 'flat' ? r * 1.35 : r, hR = nac === 'flat' ? r * 0.62 : r;
  const stand = mount === 'pylon' ? n(p.standoff, r * 0.7) : mount === 'podded' ? n(p.standoff, r * 0.2) : mount === 'blended' ? n(p.standoff, r * 0.15) : 0;
  const cy = mount === 'none' ? 0 : dy * (stand + hR), nz = n(p.nozzle_len, L * 0.2);
  const housing = tx(p, 'housing', p.color ?? '@secondary'), cowl = tx(p, 'cowl', roleOf(k, 'cowls', 'accent') ?? housing), trim = tx(p, 'trim', '@trim'), glowC = p.glow ?? '@emissive', dark = tx(p, 'dark', '#121417');
  const N = k.node(), Nz = k.node('nozzle'), own = N ? { parent: N } : {};
  const sec = nac === 'round' ? 2 : nac === 'square' ? 4.5 : 3, nose = intake === 'none' ? 0.5 : 0.92;
  const parts = [{ type: 'hull', name: N ?? undefined, length: L, width: wR * 2, height: hR * 2, at: [0, cy, 0], pivot: [0, -cy, 0], plan: [[0, wR * 0.86], [0.18, wR], [0.8, wR], [1, wR * nose]], profile: [[0, hR * 0.86, -hR * 0.86], [0.18, hR, -hR], [0.8, hR, -hR], [1, hR * nose, -hR * nose]], section: sec, rings: 6, segments: n(p.segments, 14), color: housing, ...(cowl !== housing ? { plates: [{ t: [0.78, 0.9], u: [0, 1], lift: Math.max(0.3, r * 0.04), texture: cowl }] } : {}) }];
  const zF = L / 2, zB = -L / 2, ring = (rx, ry, z, segs = 16) => [...Array(segs + 1).keys()].map((i) => { const a = (2 * Math.PI * i) / segs; return [r3(Math.sin(a) * rx), r3(cy + Math.cos(a) * ry), r3(z)]; });
  if (intake === 'front') {
    parts.push({ type: 'tube', ...own, path: ring(wR * 0.86, hR * 0.86, zF), r: Math.max(0.5, r * 0.1), sides: 6, caps: false, color: cowl });
    parts.push({ type: 'cylinder', ...own, r: Math.min(wR, hR) * 0.8, h: 0.6, segments: 14, rotate: [90, 0, 0], at: [0, cy, zF - r * 0.35], color: dark });
    parts.push({ type: 'cone', ...own, r: Math.min(wR, hR) * 0.26, h: r * 0.4, segments: 10, rotate: [90, 0, 0], at: [0, cy, zF - r * 0.35], color: trim });
  } else if (intake === 'side' || intake === 'chin') {
    const scoops = intake === 'side' ? [[wR + r * 0.12, cy - hR * 0.45], [-(wR + r * 0.12), cy - hR * 0.45]] : [[0, cy - dy * (hR + r * 0.15) - r * 0.21]];
    for (const [x, y] of scoops) parts.push({ type: 'box', ...own, w: intake === 'side' ? r * 0.42 : wR * 1.1, h: intake === 'side' ? hR * 0.9 : r * 0.42, d: L * 0.45, at: [x, y, L * 0.08], bevel: r * 0.06, color: housing, faces: { front: dark } });
  }
  // nozzle: round (flared shroud, emissive disc + ring) | rect | petals (vectoring)
  const NP = Nz ? { name: Nz, ...(N ? { parent: N } : {}), pivot: [0, 0, nz] } : own;
  if (noz === 'rect') {
    parts.push({ type: 'box', ...NP, w: wR * 1.8, h: hR * 1.5, d: nz, at: [0, cy - hR * 0.75, zB - nz], bevel: r * 0.05, color: trim, faces: { back: dark }, ...(Nz ? { pivot: [0, hR * 0.75, nz] } : {}) });
    parts.push({ type: 'box', ...own, w: wR * 1.5, h: 0.4, d: hR * 1.1, at: [0, cy - hR * 0.55, zB - nz * 0.4], rotate: [90, 0, 0], color: glowC, material: { preset: 'emissive_panel' } });
  } else {
    parts.push({ type: 'cylinder', ...NP, r_top: r * 0.9, r_bottom: r * (noz === 'petals' ? 0.84 : 0.96), h: nz, segments: 16, rotate: [-90, 0, 0], at: [0, cy, zB], color: trim, material: 'bare_metal' });
    parts.push({ type: 'cylinder', ...own, r: r * 0.74, h: 0.5, segments: 16, rotate: [-90, 0, 0], at: [0, cy, zB - nz * 0.55], color: glowC, material: { preset: 'emissive_panel' } });
    parts.push({ type: 'tube', ...own, path: ring(r * 0.8, r * 0.8, zB - nz * 0.35), r: Math.max(0.3, r * 0.06), sides: 4, caps: false, color: glowC, material: { preset: 'emissive_panel' } });
    if (noz === 'petals') for (let i = 0; i < 10; i++) {
      const a = 36 * i, ar = a * D2R, rr = r * 0.9;
      parts.push({ type: 'box', ...(Nz ? { parent: Nz } : own), w: r3((2 * Math.PI * rr * 1.08) / 10), h: Math.max(0.4, r * 0.06), d: r3(nz * 0.7), at: [r3(Math.sin(ar) * rr), r3(cy + Math.cos(ar) * rr), r3(zB - nz * 1.15)], rotate: [n(p.petal_flare, 12), 0, r3(-a)], color: tx(p, 'petals', '@metal'), material: 'bare_metal' });
    }
  }
  // mount: pylon (blade), blended (fairing over the joint), podded (short stub)
  if (mount === 'pylon' || mount === 'podded') {
    const ph = stand + hR * 0.5, pw = r * (mount === 'pylon' ? 0.32 : 0.6);
    parts.push({ type: 'box', ...own, w: pw, h: ph, d: L * (mount === 'pylon' ? 0.55 : 0.4), at: [0, dy > 0 ? 0 : -ph, -L * 0.05], bevel: pw * 0.3, color: housing });
    parts.push({ type: 'box', ...own, w: pw * 2.2, h: r * 0.12, d: L * 0.62, at: [0, dy > 0 ? 0 : -r * 0.12, -L * 0.05], bevel: r * 0.04, color: housing });
    if (mount === 'pylon') parts.push({ type: 'decal', ...own, text: 'NO STEP', font: '3x5', px: r3(Math.max(0.15, r * 0.022)), color: '@marking', at: [r3(pw / 2 + 0.15), r3(dy * ph * 0.5), 0], rotate: [0, 90, 0] });
  } else if (mount === 'blended') {
    const fh = Math.abs(cy), fw = wR * 1.15;
    const prof = [[0, fh * 0.6, 0], [0.3, fh, 0], [0.85, fh * 0.9, 0], [1, fh * 0.3, 0]].map((q) => (dy < 0 ? [q[0], 0, -q[1]] : q));
    parts.push({ type: 'hull', ...own, length: L * 0.86, width: fw * 2, height: fh, at: [0, 0, -L * 0.04], plan: [[0, fw * 0.5], [0.25, fw], [0.8, fw * 0.95], [1, fw * 0.35]], profile: prof, section: { n: 2.4, n_bottom: 12 }, rings: 6, segments: 12, color: housing });
  }
  // detail zone: a heat vent with slats on the outer face of the nacelle
  if (p.detail !== false) {
    const vy = cy + dy * hR * 0.97;
    parts.push({ type: 'box', ...own, w: wR * 0.7, h: 0.3, d: L * 0.22, at: [0, vy - 0.15, -L * 0.18], color: dark });
    for (let i = 0; i < 4; i++) parts.push({ type: 'box', ...own, w: wR * 0.62, h: 0.35, d: L * 0.03, at: [0, vy - 0.05, r3(-L * 0.27 + i * L * 0.055)], color: trim });
  }
  const exit = [0, cy, zB - nz];
  parts.push({ type: 'light', ...own, at: [0, cy, zB - nz - r], color: typeof glowC === 'string' && glowC.startsWith('#') ? glowC : '#7fd8ff', intensity: 1.2, range: r * 10, bulb: false });
  const sockets = {}, clips = {};
  if (k.rig) {
    sockets[`${k.id}_plume`] = { at: exit, look: [0, 0, -1] };
    if (Nz) clips[`${k.id}_vector`] = { keys: [{ t: 0, parts: {} }, { t: 0.6, parts: { [Nz]: { rot: [14, 0, 0] } }, ease: 'smooth' }, { t: 1.2, parts: {}, ease: 'smooth' }] };
  } else parts.push({ type: 'marker', kind: 'plume', at: exit, dir: [0, 0, -1], data: { socket: `${k.id}_plume`, r: r * 0.9 } });
  return { parts, sockets, clips, anchors: { '.mount': [0, 0, 0], '.center': [0, cy, 0], '.nozzle': exit, '.intake': [0, cy, zF], '.top': [0, cy + dy * hR, 0], '.side_l': [wR, cy, 0], '.side_r': [-wR, cy, 0] } };
}, 'r?:12,len?,nacelle?:round|square|flat,intake?:front|side|chin|none,nozzle?:round|rect|petals,nozzle_len?,mount?:pylon|blended|podded|none,standoff? (gap from the mount to the nacelle),below?:false (hang under the mount),color?,glow?,detail?:true (axis z, nozzle toward -z; at = the mount point on a hull or wing and the nacelle clears it; named: node <name>, <name>.nozzle + clip <name>_vector, socket <name>_plume) -> anchors <id>.mount|center|nozzle|intake|top|side_l|side_r');

registerAssembly('ship_canopy', (p, k) => {
  // glazing shell on a sill (y = 0), frame bars sized from the canopy, cockpit tub with seat and console below
  const L = n(p.len, 56), W = n(p.w, 30), H = n(p.h, 18), style = p.style ?? 'bubble';
  if (!['bubble', 'faired', 'stepped'].includes(style)) throw new Error('style must be bubble|faired|stepped');
  const fr = n(p.frame, Math.max(0.5, 0.06 * H + 0.012 * L)), bars = Math.max(0, Math.round(n(p.bars, 1))), sill = n(p.sill, Math.max(0.8, fr * 1.2));
  const frameC = tx(p, 'frame_color', '@secondary'), glassC = tx(p, 'glass_color', '@glass'), tubC = tx(p, 'tub', '@trim');
  const prof = style === 'faired' ? [[0, H * 0.7, 0], [0.45, H, 0], [0.85, H * 0.5, 0], [1, H * 0.06, 0]] : style === 'stepped' ? [[0, H * 0.55, 0], [0.35, H, 0], [0.7, H * 0.96, 0], [1, H * 0.2, 0]] : [[0, H * 0.5, 0], [0.4, H, 0], [0.78, H * 0.8, 0], [1, H * 0.14, 0]];
  const plan = [[0, W * 0.38], [0.3, W / 2], [0.72, W * 0.46], [1, W * (style === 'faired' ? 0.06 : 0.12)]];
  const glass = { type: 'hull', length: L, width: W, height: H, plan, profile: prof, section: style === 'stepped' ? { n: 3.5, n_bottom: 12 } : { n: 2.4, n_bottom: 12 }, rings: 9, segments: 16, color: glassC, glass: { opacity: n(p.opacity, 0.3) }, double_sided: true };
  const S = k.surface(glass);
  const hinge = p.hinge ?? 'rear';
  if (!['rear', 'front', 'side'].includes(hinge)) throw new Error('hinge must be rear|front|side');
  const hp = hinge === 'front' ? [0, sill, L / 2] : hinge === 'side' ? [W / 2, sill, 0] : [0, sill, -L / 2];
  const ang = n(p.open_angle, 60), open = k.rig ? 0 : Math.max(0, Math.min(1, n(p.open, 0)));
  const rot = open ? (hinge === 'side' ? [0, 0, -ang * open] : [hinge === 'front' ? ang * open : -ang * open, 0, 0]) : undefined;
  const N = k.node(), att = (q) => (N ? { ...q, parent: N } : { ...q, pivot: hp, ...(rot ? { rotate: rot } : {}) });
  const parts = [{ ...glass, name: N ?? undefined, at: [0, sill, 0], pivot: [hp[0], hp[1] - sill, hp[2]], ...(rot ? { rotate: rot } : {}) }];
  const lift = fr * 0.55, on = (t, u) => { const q = S.point(t, u), nn = S.normal(t, u); return [r3(q[0] + nn[0] * lift), r3(q[1] + nn[1] * lift + sill), r3(q[2] + nn[2] * lift)]; };
  const arch = (t) => [...Array(13).keys()].map((j) => on(t, 0.75 + (0.5 * j) / 12));
  const ts = [0.74, ...[...Array(bars).keys()].map((i) => 0.6 - (0.42 * i) / Math.max(1, bars))].slice(0, bars + 1);
  for (const t of ts) parts.push(att({ type: 'tube', path: arch(t), r: fr, sides: 6, caps: true, color: frameC }));
  for (const sd of [1, -1]) parts.push(att({ type: 'tube', path: [...Array(11).keys()].map((j) => { const t = 0.02 + (0.96 * j) / 10; return [r3(sd * S.extentAt(t).w), r3(sill + fr * 0.4), r3(S.z(t))]; }), r: fr, sides: 6, caps: true, color: frameC }));
  // sill fasteners: the cockpit detail zone
  const nb = Math.max(3, Math.round(L / (fr * 8)));
  for (const sd of [1, -1]) parts.push({ type: 'box', w: fr * 0.7, h: fr * 0.4, d: fr * 0.7, at: [r3(sd * (W / 2 + fr * 0.9)), sill, r3(-L / 2 + L / (2 * nb))], color: '#9aa0a8', array: { count: nb, step: [0, 0, r3(L / nb)] } });
  // cockpit tub, seat and console (seen through the glass)
  const dep = n(p.tub_depth, H * 0.8);
  if (p.cockpit !== false) {
    const tw = W * 0.8, td = L * 0.6, y0 = sill - dep, wt = Math.max(0.5, W * 0.03);
    parts.push({ type: 'box', w: tw, h: wt, d: td, at: [0, y0, 0], color: tubC });
    for (const sd of [1, -1]) parts.push({ type: 'box', w: wt, h: dep, d: td, at: [r3(sd * (tw / 2 - wt / 2)), y0, 0], color: tubC });
    for (const sd of [1, -1]) parts.push({ type: 'box', w: tw, h: dep, d: wt, at: [0, y0, r3(sd * (td / 2 - wt / 2))], color: tubC });
    const sk = Math.max(0.25, H / 28), sz = -L * 0.12;
    parts.push({ type: 'box', w: 14 * sk, h: 3 * sk, d: 14 * sk, at: [0, y0 + dep * 0.35, sz], color: '#3a4048', bevel: sk * 0.6 });
    parts.push({ type: 'box', w: 14 * sk, h: 22 * sk, d: 3 * sk, at: [0, y0 + dep * 0.35, sz - 7 * sk], rotate: [-14, 0, 0], color: '#3a4048', bevel: sk * 0.6 });
    parts.push({ type: 'box', w: 9 * sk, h: 6 * sk, d: 3 * sk, at: [0, y0 + dep * 0.35 + 22 * sk, sz - 12 * sk], rotate: [-14, 0, 0], color: tx(p, 'seat', '@accent'), bevel: sk * 0.5 });
    parts.push({ type: 'box', w: tw * 0.86, h: dep * 0.42, d: L * 0.12, at: [0, sill - dep * 0.45, L * 0.2], color: tubC, bevel: sk * 0.4 });
    parts.push({ type: 'box', w: tw * 0.6, h: Math.max(0.4, sk * 0.6), d: L * 0.08, at: [0, sill - dep * 0.03, L * 0.19], rotate: [-18, 0, 0], color: '@emissive', material: { preset: 'emissive_panel' } });
    parts.push({ type: 'cylinder', r: Math.max(0.3, sk * 0.6), h: dep * 0.3, segments: 6, at: [0, y0 + dep * 0.35, sz + 9 * sk], color: '#202328' });
  }
  const clips = N ? { [p.clip ?? 'canopy_open']: { keys: [{ t: 0, parts: {} }, { t: n(p.duration, 1.4), parts: { [N]: { rot: hinge === 'side' ? [0, 0, -ang] : [hinge === 'front' ? ang : -ang, 0, 0] } }, ease: 'smooth' }] } } : {};
  const top = S.point(0.42, 0);
  return { parts, clips, sockets: k.rig ? { [`${k.id}_seat`]: { at: [0, sill, -L * 0.12], look: [0, 0, 1] } } : {}, anchors: { '.sill_front': [0, sill, L / 2], '.sill_rear': [0, sill, -L / 2], '.top': [0, r3(top[1] + sill), r3(top[2])], '.hinge': hp, '.seat': [0, r3(sill - dep * 0.6), r3(-L * 0.12)], '.eye': [0, r3(sill + H * 0.45), 0] } };
}, 'len?:56,w?:30,h?:18 (glass above the sill),style?:bubble|faired|stepped,frame? (bar radius; default 6 % of h + 1.2 % of len),bars?:1,sill?,opacity?:0.3,hinge?:rear|front|side,open_angle?:60,open?:0..1 (static),cockpit?:true (tub, seat, lit console),tub_depth? (glazing shell, frame bars, sill fasteners; named: clip canopy_open, socket <name>_seat) -> anchors <id>.sill_front|sill_rear|top|hinge|seat|eye');
