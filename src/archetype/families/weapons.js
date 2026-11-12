// Weapon families (A2): pistol, smg, rifle (carbine to battle rifle by its numbers), shotgun, sniper, lmg
// and energy, each a definition over the shared anatomy in weapon_core.js, with attachments
// (weapon_attachments.js) as sub-assemblies in their sockets. Ergonomics are solver constraints: the grip
// fits a hand, the trigger is in reach of the web of the hand, the length of pull fits a shoulder, the
// sight line sits above the bore, the magazine clears the grip hand, the support hand has room, the
// balance point sits between the hands, the overall length fits the class.
import { weaponLayout, weaponBuild, weaponFinish, OPT } from './weapon_core.js';

const pick = (table, keys) => Object.fromEntries(keys.map((k) => [k, table[k]]));
const sightOpts = (kinds) => Object.fromEntries(kinds.map((k) => [k, { about: { iron: 'iron sights (rear notch, front post)', reflex: 'reflex sight', holo: 'holographic sight', scope: 'magnified scope' }[k], sub: { archetype: 'weapon_sight', socket: 'optic_rail', choices: { kind: k }, drive: (P, X) => ({ base_w: X.railW }) } }]));
const muzzleOpts = (kinds) => Object.fromEntries(kinds.map((k) => [k, { about: { brake: 'muzzle brake', flash: 'flash hider', can: 'suppressor', comp: 'compensator', cage: 'energy cage', emitter: 'energy emitter bell' }[k], ...(k === 'cage' || k === 'emitter' ? { needs: { feed: ['energy'] } } : {}), sub: { archetype: 'weapon_muzzle', socket: 'muzzle_mount', choices: { kind: k }, drive: (P, X) => ({ bore_r: Math.min(0.016, Math.max(0.005, X.pistol ? X.br : X.br * (X.fam_heavy ? 1.12 : 1))) }) } }]));
const underOpts = (kinds) => Object.fromEntries(kinds.map((k) => [k, { about: { grip: 'vertical foregrip', angled: 'angled foregrip', light: 'weapon light', bipod: 'folded bipod' }[k], sub: { archetype: 'weapon_underbarrel', socket: 'underbarrel', choices: { kind: k }, drive: (P, X) => ({ base_w: X.railW }) } }]));
const magOpts = (kinds) => Object.fromEntries(kinds.map((k) => [k, k === 'tube'
  ? { about: 'tube magazine under the barrel, pump forend', excludes: { layout: ['bullpup'], underbarrel: ['grip', 'angled', 'light', 'bipod'], handguard: ['railed', 'slim'] } }
  : { about: { box: 'straight box magazine', curved: 'curved box magazine', drum: 'drum magazine', cell: 'energy cell', pistol: 'pistol magazine in the grip' }[k], ...(k === 'cell' ? { needs: { feed: ['energy'] } } : { needs: { feed: ['ballistic'] } }), ...(k === 'drum' ? { excludes: { layout: ['grip_feed', 'bullpup'] } } : k === 'curved' ? { excludes: { layout: ['grip_feed'] } } : {}), sub: { archetype: 'weapon_magazine', socket: 'magazine', choices: { kind: k }, drive: (P, X) => ({ length: X.mvis + X.ins, width: X.mw, depth: X.md, insert: X.ins }) } }]));

/** Constraints every long gun has (ranges from the family). */
function longConstraints(f) {
  return [
    { id: 'guard_room', kind: 'value', about: 'the trigger guard fits between the grip and the trigger (spare m)', slots: ['grip'], free: ['trigger_gap'], min: 0, unit: 'm', value: (D) => D.guardRoom },
    { id: 'guard_front', kind: 'value', about: 'the trigger guard lands on the flat underside ahead of the trigger, behind the magazine well (spare m)', when: (ch) => ch.layout !== 'bullpup' && ch.layout !== 'grip_feed' && ch.magazine !== 'tube' && ch.magazine !== 'none', slots: ['magazine', 'layout'], free: ['mag_gap', 'trigger_gap', 'well_drop'], min: 0, unit: 'm', value: (D) => D.guardFrontRoom ?? 0 },
    { id: 'grip_hand', kind: 'value', about: 'the grip fits a hand (length)', slots: ['grip'], free: ['grip_len'], min: 0.085, max: 0.125, unit: 'm', value: (D) => D.gl },
    { id: 'trigger_reach', kind: 'reach', about: 'the trigger is within a finger of the web of the hand', slots: ['grip'], a: 'grip.web', b: 'trigger.face', min: 0.05, max: 0.08, free: ['trigger_gap', 'grip_angle'] },
    { id: 'length_of_pull', kind: 'value', about: 'trigger to butt fits a shoulder (length of pull)', when: (ch) => ch.stock !== 'none' || ch.layout === 'bullpup', slots: ['stock', 'layout'], free: ['stock_len', 'grip_at', 'receiver_len'], min: f.lop?.[0] ?? 0.3, max: f.lop?.[1] ?? 0.38, unit: 'm', value: (D) => D.lop },
    { id: 'sight_line', kind: 'value', about: 'the sight line sits above the bore (height)', when: (ch) => ch.sight && ch.sight !== 'none', slots: ['sight', 'receiver'], free: ['receiver_h'], min: 0.03, max: 0.135, unit: 'm', value: (D) => D.anchors['sight.eye']?.[1] ?? D.deckY + 0.02 },
    { id: 'mag_clear', kind: 'clearance', about: 'the magazine clears the fingers of the grip hand', when: (ch) => ch.layout !== 'bullpup' && ch.layout !== 'grip_feed' && ch.magazine !== 'tube' && ch.magazine !== 'none', slots: ['magazine', 'layout'], a: 'magazine.body', b: 'grip.fingers', min: 0.008, free: ['mag_gap', 'trigger_gap', 'mag_angle'] },
    { id: 'palm_clear', kind: 'clearance', about: 'a bullpup magazine clears the heel of the grip hand', when: (ch) => ch.layout === 'bullpup' && ch.magazine !== 'tube' && ch.magazine !== 'none', slots: ['magazine', 'layout'], a: 'magazine.body', b: 'grip.palm', min: 0.0045, free: ['mag_gap', 'grip_angle'] },
    { id: 'mag_fit', kind: 'fit', about: 'the magazine top sits inside its well', when: (ch) => ch.layout !== 'grip_feed' && ch.magazine !== 'tube' && ch.magazine !== 'none', slots: ['magazine'], a: 'magazine.top', b: 'well.pocket', min: -0.0005, axes: [0, 1], free: ['mag_angle'] },
    { id: 'handguard_room', kind: 'value', about: 'the handguard is long enough to hold (length)', slots: ['barrel', 'handguard'], free: ['receiver_len', 'barrel_out', 'stock_len', 'length'], min: f.minHand ?? 0.07, unit: 'm', value: (D) => D.Lh },
    { id: 'support_reach', kind: 'value', about: 'the support hand sits ahead of the trigger hand (distance)', slots: ['handguard', 'underbarrel'], free: ['receiver_len', 'grip_at', 'barrel_out'], min: f.support?.[0] ?? 0.14, max: f.support?.[1] ?? 0.5, unit: 'm', value: (D) => D.support - D.zt },
    { id: 'balance', kind: 'value', about: 'the balance point sits between the hands (centre of mass ahead of the grip, x length)', slots: ['stock', 'barrel'], free: ['grip_at', 'receiver_len', 'stock_len'], min: -0.1, max: 0.4, unit: 'x length', value: (D) => (D.com[2] - D.zg) / D.L },
    { id: 'overall_length', kind: 'value', about: `overall length fits the class (${f.len[0]}-${f.len[1] + 0.15} m with a muzzle device)`, slots: ['muzzle'], free: ['length'], min: f.len[0], max: f.len[1] + 0.15, unit: 'm', value: (D) => (D.subs?.muzzle?.box ? D.subs.muzzle.box.max[2] : D.tip) - D.butt },
  ];
}

function longParams(f) {
  return {
    length: { min: f.len[0], max: f.len[1], unit: 'm', about: 'butt to barrel tip' },
    receiver_len: { min: f.recv[0], max: f.recv[1], unit: 'x length', about: 'receiver length (a bullpup adds its stock)' },
    receiver_h: { min: f.rh?.[0] ?? 0.062, max: f.rh?.[1] ?? 0.086, unit: 'm', about: 'upper receiver height' },
    lower_h: { min: 0.03, max: 0.046, unit: 'm', about: 'lower receiver height' },
    width: { min: f.w?.[0] ?? 0.042, max: f.w?.[1] ?? 0.056, unit: 'm', about: 'receiver width' },
    stock_len: { min: f.stock?.[0] ?? 0.17, max: f.stock?.[1] ?? 0.3, unit: 'm', about: 'stock length behind the receiver' },
    butt_h: { min: 0.12, max: 0.17, unit: 'm', about: 'butt height' },
    barrel_out: { min: 0, max: 1, unit: 'ratio', about: 'exposed barrel within its length class' },
    barrel_r: { min: f.br[0], max: f.br[1], unit: 'm', about: 'barrel radius' },
    hand_h: { min: 0.95, max: 1.2, unit: 'ratio', about: 'handguard height / receiver height' },
    hand_w: { min: 0.92, max: 1.12, unit: 'ratio', about: 'handguard width / receiver width' },
    grip_len: { min: 0.088, max: 0.122, unit: 'm', about: 'pistol grip length' },
    grip_angle: { min: 12, max: 24, unit: 'deg', about: 'grip rake' },
    grip_at: { min: 0, max: 1, unit: 'ratio', about: 'grip position within its layout range' },
    trigger_gap: { min: 0.008, max: 0.03, unit: 'm', about: 'grip front to trigger' },
    well_drop: { min: 0.004, max: 0.028, unit: 'm', about: 'how far the magazine well hangs below the lower' },
    mag_gap: { min: 0, max: 0.03, unit: 'm', about: 'extra room between the hand and the magazine' },
    mag_len: { min: f.mag[0], max: f.mag[1], unit: 'm', about: 'magazine length below its well' },
    mag_angle: { min: 0, max: 10, unit: 'deg', about: 'magazine rake (bottom forward)' },
  };
}

/** A long-gun family from a short description. */
function longFamily(f) {
  // (feed first: the seed picks it before the magazine and the muzzle, whose options depend on it)
  const slots = {
    feed: { decide: 'free', about: 'ammunition', options: pick(OPT.feed, f.feeds ?? ['ballistic', 'energy']) },
    receiver: { decide: 'required', about: 'receiver silhouette', options: pick(OPT.receiver, f.receivers ?? ['slab', 'stepped', 'sloped', 'split']) },
    stock: { decide: 'required', about: 'stock', options: pick(OPT.stock, f.stocks) },
    handguard: { decide: 'free', about: 'handguard', options: pick(OPT.handguard, f.handguards ?? ['shroud', 'railed', 'slim']) },
    layout: { decide: 'free', about: 'where the magazine sits', options: Object.fromEntries((f.layouts ?? ['conventional', 'bullpup']).map((k) => [k, k === 'bullpup' ? { about: OPT.layout[k], excludes: { stock: f.stocks.filter((s) => s !== 'none' && s !== f.stocks[0]) } } : k === 'grip_feed' ? { about: OPT.layout[k], needs: { feed: ['ballistic'] } } : OPT.layout[k]])) },
    magazine: { decide: 'free', about: 'magazine', ...(f.magOptional ? { optional: true } : {}), options: magOpts(f.mags) },
    sight: { decide: 'required', about: 'sight', optional: f.sightOptional !== false, options: sightOpts(f.sights) },
    muzzle: { decide: 'free', about: 'muzzle device', optional: true, options: muzzleOpts(f.muzzles) },
    barrel: { decide: 'free', about: 'barrel length class', options: pick(OPT.barrel, f.barrels ?? ['short', 'standard', 'long']) },
    grip: { decide: 'free', about: 'pistol grip', options: pick(OPT.grip, ['raked', 'upright', 'ergo']) },
    underbarrel: { decide: 'free', about: 'underbarrel attachment', optional: true, options: underOpts(f.unders) },
    ...(f.handle ? { handle: { decide: 'free', about: 'carry handle on the handguard', optional: true, options: { carry: 'carry handle' } } } : {}),
  };
  // a slot with one option is no decision: dropped (its value is the family's fixed default), and option
  // relations naming a dropped slot go too
  for (const [k, S] of Object.entries(slots)) if (!S.optional && Object.keys(S.options).length < 2) delete slots[k];
  for (const S of Object.values(slots)) for (const o of Object.values(S.options)) for (const rel of ['needs', 'excludes']) if (o && typeof o === 'object' && o[rel]) { for (const t of Object.keys(o[rel])) { const keep = slots[t] ? o[rel][t].filter((x) => slots[t].options[x] || (x === 'none' && slots[t].optional)) : []; if (keep.length) o[rel][t] = keep; else delete o[rel][t]; } if (!Object.keys(o[rel]).length) delete o[rel]; }
  const fam = { id: f.id, magDepth: f.magDepth, heavy: !!f.heavy, cheek: !!f.cheek, boltAction: !!f.boltAction, bullpupAdd: f.bullpupAdd, minHand: f.minHand };
  return {
    id: f.id, version: 1, signature: true,
    about: f.about, class: 'fp_weapon', drive: 'length',
    // a styled project's detail limit: calmer SEED picks (never your own): one shroud for a railed handguard,
    // a solid stock, no underbarrel light or grip, a flash hider for a ported brake
    calm: { handguard: { railed: 'shroud' }, stock: { skeletal: 'solid', folding: 'solid' }, underbarrel: { light: 'none', grip: 'none', angled: 'none' }, muzzle: { brake: 'flash', comp: 'flash' } },
    slots, params: longParams(f), constraints: longConstraints(f).map((c) => ({ ...c, slots: (c.slots || []).filter((x) => slots[x]) })),
    example: f.example,
    layout: (P, ch) => { const X = weaponLayout(P, { feed: f.feed, ...ch }, fam); X.fam_heavy = fam.heavy; return X; },
    build: (F, P, ch, X) => weaponBuild(F, P, { feed: f.feed, ...ch }, X, fam),
    finish: (F, P, ch, X) => weaponFinish(F, P, ch, X),
  };
}

export const pistol = {
  id: 'pistol', version: 1, signature: true,
  about: 'sidearm: slide over a frame, magazine in the grip (about 0.17-0.24 m)', class: 'fp_weapon', drive: 'length',
  slots: {
    receiver: { decide: 'required', about: 'slide silhouette', options: pick(OPT.receiver, ['slab', 'stepped', 'sloped']) },
    grip: { decide: 'free', about: 'grip', options: pick(OPT.grip, ['raked', 'upright', 'ergo']) },
    feed: { decide: 'free', about: 'ammunition', options: pick(OPT.feed, ['ballistic', 'energy']) },
    magazine: { decide: 'free', about: 'magazine', options: magOpts(['pistol', 'cell']) },
    sight: { decide: 'required', about: 'sight', optional: true, options: sightOpts(['iron', 'reflex']) },
    muzzle: { decide: 'free', about: 'muzzle device', optional: true, options: muzzleOpts(['comp', 'emitter']) },
    underbarrel: { decide: 'free', about: 'under the dust cover', optional: true, options: underOpts(['light']) },
  },
  params: {
    length: { min: 0.17, max: 0.24, unit: 'm', about: 'slide rear to barrel crown' },
    receiver_h: { min: 0.03, max: 0.04, unit: 'm', about: 'slide height' },
    lower_h: { min: 0.018, max: 0.026, unit: 'm', about: 'frame height under the slide' },
    width: { min: 0.026, max: 0.034, unit: 'm', about: 'slide width' },
    grip_len: { min: 0.082, max: 0.11, unit: 'm', about: 'grip length' },
    grip_angle: { min: 12, max: 22, unit: 'deg', about: 'grip rake' },
    grip_at: { min: 0, max: 1, unit: 'ratio', about: 'grip position along the frame' },
    trigger_gap: { min: 0.006, max: 0.022, unit: 'm', about: 'grip front to trigger' },
    mag_len: { min: 0.008, max: 0.018, unit: 'm', about: 'magazine base below the grip' },
  },
  constraints: [
    { id: 'guard_room', kind: 'value', about: 'the trigger guard fits between the grip and the trigger (spare m)', slots: ['grip'], free: ['trigger_gap'], min: 0, unit: 'm', value: (D) => D.guardRoom },
    { id: 'grip_hand', kind: 'value', about: 'the grip fits a hand (length)', slots: ['grip'], free: ['grip_len'], min: 0.078, max: 0.115, unit: 'm', value: (D) => D.gl },
    { id: 'trigger_reach', kind: 'reach', about: 'the trigger is within a finger of the web of the hand', slots: ['grip'], a: 'grip.web', b: 'trigger.face', min: 0.045, max: 0.075, free: ['trigger_gap', 'grip_angle'] },
    { id: 'sight_line', kind: 'value', about: 'the sight line sits above the bore (height)', when: (ch) => ch.sight !== 'none', slots: ['sight'], free: ['receiver_h'], min: 0.012, max: 0.07, unit: 'm', value: (D) => D.anchors['sight.eye']?.[1] ?? D.yU1 },
    { id: 'balance', kind: 'value', about: 'the balance point sits over the hand (x length)', slots: ['grip'], free: ['grip_at'], min: -0.1, max: 0.55, unit: 'x length', value: (D) => (D.com[2] - D.zg) / D.L },
    { id: 'frame_room', kind: 'value', about: 'the dust cover reaches past the trigger guard (length)', slots: ['grip'], free: ['grip_at', 'trigger_gap', 'length'], min: 0.03, unit: 'm', value: (D) => D.zf1 - D.zt - 0.02 },
  ],
  example: { language: 'angular', receiver: 'slab', sight: 'iron', feed: 'ballistic', magazine: 'pistol' },
  layout: (P, ch) => weaponLayout(P, ch, { id: 'pistol', pistol: true, magDepth: 0.032 }),
  build: (F, P, ch, X) => weaponBuild(F, P, ch, X, { id: 'pistol', pistol: true }),
  finish: (F, P, ch, X) => weaponFinish(F, P, ch, X),
};

export const smg = longFamily({
  id: 'smg', about: 'submachine gun / PDW: compact, short barrel, folding or no stock (about 0.42-0.65 m)',
  len: [0.42, 0.65], recv: [0.38, 0.5], rh: [0.058, 0.078], br: [0.0075, 0.0105], stock: [0.15, 0.24], magDepth: 0.036, mag: [0.07, 0.16], minHand: 0.06, lop: [0.26, 0.38], support: [0.08, 0.34], bullpupAdd: 0.16,
  stocks: ['folding', 'skeletal', 'none'], layouts: ['conventional', 'grip_feed'], barrels: ['short', 'standard'],
  mags: ['box', 'curved', 'cell'], sights: ['iron', 'reflex', 'holo'], muzzles: ['flash', 'can', 'comp', 'emitter'], unders: ['grip', 'angled', 'light'],
  example: { language: 'industrial', receiver: 'slab', stock: 'folding', sight: 'reflex', layout: 'conventional', magazine: 'box', feed: 'ballistic' },
});
export const rifle = longFamily({
  id: 'rifle', about: 'rifle: carbine to battle rifle by its numbers (about 0.72-1.05 m)',
  len: [0.72, 0.98], recv: [0.32, 0.42], br: [0.0085, 0.0125], magDepth: 0.06, mag: [0.1, 0.19],
  stocks: ['solid', 'skeletal', 'folding'], mags: ['box', 'curved', 'drum', 'cell'], sights: ['iron', 'reflex', 'holo', 'scope'],
  muzzles: ['brake', 'flash', 'can', 'cage', 'emitter'], unders: ['grip', 'angled', 'light', 'bipod'],
  example: { language: 'angular', receiver: 'stepped', stock: 'solid', sight: 'reflex', layout: 'conventional', magazine: 'box', feed: 'ballistic', handguard: 'railed' },
});
export const shotgun = longFamily({
  id: 'shotgun', about: 'shotgun: pump with a tube magazine, or a box-fed combat shotgun (about 0.8-1.05 m)',
  len: [0.8, 1.02], recv: [0.3, 0.38], rh: [0.068, 0.09], w: [0.046, 0.06], br: [0.012, 0.016], magDepth: 0.07, mag: [0.09, 0.15], minHand: 0.05,
  stocks: ['solid', 'skeletal', 'folding', 'none'], mags: ['tube', 'box', 'drum'], sights: ['iron', 'reflex', 'holo'], muzzles: ['brake', 'flash'], unders: ['light', 'grip'],
  feeds: ['ballistic'], feed: 'ballistic', barrels: ['short', 'standard'],
  example: { language: 'rounded', receiver: 'slab', stock: 'solid', sight: 'iron', layout: 'conventional', magazine: 'tube', underbarrel: 'none', handguard: 'shroud' },
});
export const sniper = longFamily({
  id: 'sniper', about: 'sniper / marksman rifle: long barrel, scope, cheek riser, bolt or semi (about 1.05-1.32 m)',
  len: [1.05, 1.32], recv: [0.26, 0.34], br: [0.011, 0.015], magDepth: 0.05, mag: [0.06, 0.11], cheek: true, boltAction: true, lop: [0.32, 0.4], support: [0.18, 0.6],
  stocks: ['solid', 'skeletal'], mags: ['box', 'cell'], sights: ['scope', 'holo', 'iron'], sightOptional: false, muzzles: ['brake', 'can', 'flash', 'emitter'], unders: ['bipod', 'grip'], barrels: ['standard', 'long'],
  example: { language: 'angular', receiver: 'slab', stock: 'skeletal', sight: 'scope', layout: 'conventional', magazine: 'box', feed: 'ballistic', underbarrel: 'bipod' },
});
export const lmg = longFamily({
  id: 'lmg', about: 'light machine gun: heavy barrel, drum or box, top cover, bipod (about 0.95-1.18 m)',
  len: [0.95, 1.15], recv: [0.34, 0.42], rh: [0.076, 0.098], w: [0.052, 0.066], br: [0.011, 0.015], magDepth: 0.075, mag: [0.09, 0.16], heavy: true, handle: true, support: [0.16, 0.6],
  receivers: ['split', 'slab', 'stepped'], stocks: ['solid', 'skeletal'], layouts: ['conventional'], handguards: ['shroud', 'railed'], barrels: ['standard', 'long'],
  mags: ['drum', 'box', 'cell'], sights: ['iron', 'reflex', 'holo'], muzzles: ['flash', 'brake', 'emitter'], unders: ['bipod', 'grip'],
  example: { language: 'industrial', receiver: 'split', stock: 'solid', sight: 'iron', magazine: 'drum', feed: 'ballistic', underbarrel: 'bipod' },
});
export const energy = longFamily({
  id: 'energy_rifle', about: 'energy weapon: cell-fed, coils, glowing strips, emitter muzzle (about 0.58-0.95 m)',
  len: [0.58, 0.95], recv: [0.34, 0.46], br: [0.01, 0.014], magDepth: 0.05, mag: [0.06, 0.12], feeds: ['energy'], feed: 'energy', support: [0.12, 0.5],
  stocks: ['skeletal', 'solid', 'folding', 'none'], mags: ['cell'], magOptional: true, sights: ['reflex', 'holo', 'scope', 'iron'], muzzles: ['emitter', 'cage'], unders: ['grip', 'angled', 'light'],
  example: { language: 'sleek', receiver: 'sloped', stock: 'skeletal', sight: 'holo', layout: 'conventional', handguard: 'slim' },
});

export const WEAPONS = [pistol, smg, rifle, shotgun, sniper, lmg, energy];
