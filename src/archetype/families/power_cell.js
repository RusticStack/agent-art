// Reference archetype 3 (A1): a power cell, the sub-assembly the handheld plugs into its cell slot
// (and usable alone). Frame: metres, y up, the cell's long side along z, the plug face (where it mates
// with its host) at the top, y = h; the bottom at y = 0.
//
// It shows the sub-assembly contract: a typed plug {at, look, up, type:"cell"} that a host socket of the
// same type accepts; a host drives its size (length, width, height) and may constrain against its boxes
// ("body", "contacts") across the boundary (the handheld keeps the fingers clear of the real cell body).
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const box = (min, max) => ({ min, max });

function layout(P, ch) {
  const L = P.length, W = P.width * L, H = P.height * L;
  const capT = ch.cap === 'none' ? 0 : clamp(0.12 * L, 0.004, 0.012);
  // the whole cell as built: the cap, and the bands and label plates standing proud of the flanks (e)
  const e = 0.003;
  const body = box([-W / 2 - e, -e, -L / 2], [W / 2 + e, H, L / 2]);
  const contacts = box([-0.3 * W, H, -0.2 * L], [0.3 * W, H + 0.002, 0.2 * L]);
  return {
    L, W, H, capT, anchors: { 'plug.centre': [0, H, 0], 'cap.centre': [0, H / 2, -L / 2] }, boxes: { body, contacts },
    normals: {}, com: [0, H / 2, 0], support: { min: [-W / 2, -L / 2], max: [W / 2, L / 2] },
  };
}

function build(F, P, ch, X) {
  const { L, W, H, capT } = X;
  // the casing: a short lofted shell along z (the language's section and end corners)
  // (plugged into a host in a styled project the end cap is drawn into the casing: one part, a groove where
  // the cap ends: on a host the cap is a small detail the style counts; alone it stays its own accent part)
  const oneCap = !!F.style?.styled && !!X.plugged && capT > 0, zc = oneCap ? -L / 2 : -L / 2 + capT;
  const poly = [[zc, 0], [L / 2, 0], [L / 2, H], [zc, H]].map(([z, y]) => ({ p: [z, y], k: 'lang', size: 0.5 }));
  // the contacts stand on a flat deck free of panel breaks (the crown and the bands stay off it)
  const dz = Math.max(0.22 * L, 0.15 * L + 0.006), deck = [-dz, dz];
  // (the label band too: panel breaks stay out of it, so it stays centred)
  const keep = [...(X.plugged ? [] : [deck]), ...(ch.label === 'stripe' ? [[-0.15 * L - 0.006, 0.15 * L + 0.006]] : [])]; // the band's slice edge stays clear of the label and its bevel
  F.housing('body', { poly, w: W, kind: 'detail', nose: 0, plan: 1, flush: X.plugged ? ['top'] : [], keep, grooves: oneCap ? [-L / 2 + Math.max(capT, 0.12 * L, 0.014)] : [], ...(X.plugged ? {} : { flat: [deck], hold: [deck] }) }); // (the cap groove clear of the end's own round)
  if (capT > 0 && !oneCap) {
    const cw = 0.86 * W, chh = 0.86 * H;
    if (ch.cap === 'tab') F.block('cap', { w: cw, h: chh, d: capT, at: [0, (H - chh) / 2, -L / 2 + capT / 2], kind: 'control', tier: 'medium' });
    else F.oval('cap', { at: [0, (H - chh) / 2, -L / 2 + capT / 2], w: cw, d: capT, h: chh, scale: [1, 1], r: 0.3, kind: 'trim', tier: 'medium' });
  }
  // the label band round the middle (a stripe on both flanks, claimed)
  if (ch.label === 'stripe') for (const s of [-1, 1]) F.plate(`label_${s < 0 ? 'l' : 'r'}`, { face: s < 0 ? 'left' : 'right', c: [s * W / 2, H / 2, 0], size: [0.3 * L, 0.36 * H], t: 0.0012, kind: 'hazard', tier: 'small', range: [-L / 2 + capT + 0.003, L / 2 - 0.003] }); // never moved off the casing
  // contacts on the plug face (hidden in the host when plugged in: left out there); pins on the centre
  // line, where the deck's top is exactly H in every language's section
  if (X.plugged) { /* mated */ } else if (ch.contacts === 'pins') for (const s of [-1, 1]) F.round(`pin_${s < 0 ? 'a' : 'b'}`, { from: [0, H, s * 0.12 * L], axis: 'y', r: clamp(0.08 * W, 0.0015, 0.004), len: 0.002, kind: 'metal', tier: 'small', sides: 12 });
  else F.plate('contact', { face: 'top', c: [0, H, 0], size: [0.5 * W, 0.3 * L], t: 0.0012, kind: 'metal', tier: 'small', range: [-W / 2 + 0.003, W / 2 - 0.003] });
  F.socket('plug', [0, H, 0], [0, 1, 0], undefined, { up: [0, 0, 1], type: 'cell' });
}

export default {
  id: 'power_cell',
  version: 1,
  about: 'power cell / battery pack: a casing with a cap, a label band and contacts on its plug face (also a handheld sub-assembly)',
  class: 'hero_prop',
  classes: ['hero_prop', 'fp_weapon'],
  drive: 'length',
  slots: {
    cap: { decide: 'free', about: 'the pull end', options: { round: 'rounded end cap', tab: 'flat pull tab', none: 'plain end' } },
    contacts: { decide: 'free', about: 'the contacts on the plug face', options: { pins: 'two pins', plate: 'one contact plate' } },
    label: { decide: 'free', optional: true, about: 'label band', options: { stripe: 'hazard band on both flanks' } },
  },
  params: {
    length: { min: 0.03, max: 0.16, unit: 'm', about: 'cell length' },
    width: { min: 0.3, max: 0.8, unit: 'x length', about: 'cell width' },
    height: { min: 0.2, max: 0.6, unit: 'x length', about: 'cell height' },
  },
  constraints: [
    { id: 'grip_size', kind: 'value', about: 'the cap is big enough to pull (cell height)', when: (ch) => ch.cap !== 'none', slots: ['cap'], free: ['height', 'length'], min: 0.01, unit: 'm', value: (X) => X.H },
  ],
  // the plug: where a host socket of type "cell" takes it (a layout anchor; look = out of the cell into the host)
  plug: { type: 'cell', anchor: 'plug.centre', look: [0, 1, 0], up: [0, 0, 1] },
  example: { language: 'industrial', cap: 'tab', contacts: 'pins', label: 'stripe' },
  layout,
  build,
};
