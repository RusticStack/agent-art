// Z2 (C7): the first-person tool renders 3D arms. art_fp arms3d takes a built figure (art_model figure) and a weapon
// model (a drawing-built blueprint weapon in metres, or a pixel-style kit gun in centimetres), makes the first-person
// arms model from the figure's own rig (figure {fp}) with both hands closed on the weapon's sockets, and renders the
// frame from the eye: the same frame the sprite composite draws, but from the 3D arms and the 3D weapon. An existing
// arms model (arms:"<name>_fp") is rendered as it is (a pose or a clip frame).
const FP_KEYS = ['weapon', 'station', 'at', 'rot', 'forward', 'hands', 'grips', 'eye', 'pieces', 'kind', 'elbows', 'weapon_part'];

export const FP3D_OPS = {
  /**
   * arms3d {figure:"<built figure>", weapon?:"<model>", out?:"<figure>_fp", station?|at?+rot?, forward?, hands?, grips?,
   * eye?, elbows?, pose?:"hold", size?:[960,540], fov?:60, lighting?, renderer?} | {arms:"<fp arms model>", pose?, clip?, t?}
   */
  async fp_arms3d(a) {
    if (!a.figure && !a.arms) throw new Error('arms3d needs figure:"<built figure model>" (art_model blueprint + figure first) and weapon:"<model>", or arms:"<existing fp arms model>"');
    const size = a.size === undefined ? [960, 540] : Array.isArray(a.size) ? a.size : [Number(a.size), Math.round((Number(a.size) * 9) / 16)];
    if (!(size.length === 2 && size.every((v) => Number.isFinite(Number(v)) && v >= 64 && v <= 4096))) throw new Error('arms3d size must be [width, height] px (64..4096 each) or one number (the width, 16:9)');
    let rep = null, name = a.arms;
    if (a.figure) {
      const fp = { out: a.out ?? `${a.figure}_fp`, overwrite: a.overwrite === true ? true : undefined, ...(a.pose !== undefined ? { pose: a.pose } : {}) };
      for (const k of FP_KEYS) if (a[k] !== undefined) fp[k] = a[k];
      rep = this.run('model_figure', { name: a.figure, fp });
      name = rep.model;
    }
    const pose = a.clip !== undefined ? undefined : a.pose ?? (rep ? rep.pose : 'hold');
    const t0 = Date.now();
    const pv = await this.run('model_preview', {
      name, view: 'fp', size: size.map(Number), ...(pose !== undefined ? { pose } : {}), ...(a.clip !== undefined ? { clip: a.clip, ...(a.t !== undefined ? { t: a.t } : {}), ...(a.frames !== undefined ? { frames: a.frames } : {}) } : {}),
      ...(a.fov !== undefined ? { fov: a.fov } : {}), ...(a.lighting !== undefined ? { lighting: a.lighting } : {}), ...(a.renderer !== undefined ? { renderer: a.renderer } : {}), ...(a.background !== undefined ? { background: a.background } : {}),
    });
    const drawn = pv.views?.[0]?.pixels;
    const out = {
      model: name, image: pv.image, size_px: size.map(Number), renderer: pv.renderer, ms: Date.now() - t0,
      ...(drawn !== undefined ? { covered: +(drawn / (size[0] * size[1])).toFixed(3) } : {}),
      ...(rep ? { from: rep.from, pieces: rep.pieces.length, ...(rep.weapon ? { weapon: rep.weapon } : {}), ...(rep.weapon_units ? { weapon_units: rep.weapon_units } : {}), ...(rep.grips ? { grips: rep.grips } : {}), ...(rep.reach_note ? { reach_note: rep.reach_note } : {}), ...(rep.support_note ? { support_note: rep.support_note } : {}) } : {}),
    };
    out.next = out.reach_note ? 'move the weapon (station / at / rot) until both hands reach, then render again' : `the frame is transparent outside the arms and weapon (lay it over a screenshot: art_hud guide {layer}); art_model animate {name:"${name}", clip, keys, lock} then arms3d {arms:"${name}", clip, t} for motion; art_model export {name:"${name}"} for the game`;
    return out;
  },
};
