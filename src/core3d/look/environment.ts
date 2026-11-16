// A stated surround for reflections: soft boxes (direction, size, strength, colour) over a floor,
// a sky and a horizon band, generated at render time from the statement (no picture file). The
// studio page turns it into a prefiltered environment, so a polished face reflects the boxes
// sharply and a satin one blurred, and the diffuse light it gives carries the room's colour.
// Directions are in the environment's space: "camera" (default; x right, y up, z toward the
// camera, as the default key light is stated) or "model" (the model's own axes, so the room stays
// with the model as in a photo). Every preset is only a default; any number can be changed.

type V3 = [number, number, number];

/** One soft box: a lit rectangle seen from the model. */
export type SoftBox = {
  /** A name for the reply (default "box N"). */
  name?: string;
  /** Toward the box from the model, in the environment's space. */
  dir: V3;
  /** Angular size in degrees: one number (square) or [across, along]. Across runs along x (or along the camera's right for an overhead box), along runs up (or toward the camera for an overhead box). */
  size: number | [number, number];
  /** Brightness, linear (1 is a white surface lit as the studio's key lights a face toward it). */
  strength: number;
  /** "#rrggbb" or "#rgb" (default white). */
  colour?: string;
  /** Share of the half size that fades at the box's border, 0..1 (default 0.25). */
  soft?: number;
};

/** A floor, a sky or a horizon band: a colour times a strength. */
export type EnvTone = { colour?: string; strength?: number };

export type EnvironmentPreset = "dark-room" | "bench" | "shop";

export type EnvironmentSpec =
  | EnvironmentPreset
  | {
      /** Start from this preset (default none: a black room with only what is stated). */
      preset?: EnvironmentPreset;
      /** The boxes, replacing the preset's. */
      boxes?: SoftBox[];
      /** Boxes added to the preset's (or to `boxes`). */
      add?: SoftBox[];
      /** What lies under the horizon. */
      floor?: EnvTone;
      /** Straight overhead; the sky runs from the horizon's colour to it. */
      sky?: EnvTone;
      /** A band along the horizon (what a turned rod catches as a line), or false for none. */
      horizon?: (EnvTone & { width?: number }) | false;
      /** Every part times this (default 1). */
      strength?: number;
      /** "camera" (default) or "model". */
      space?: "camera" | "model";
      /** The studio's lights beside it: "key" (default: only the key light; fill, rim, bounce, ambient and the look's light from above are off, the surround is the soft light) or "all" (every light as without it). */
      lights?: "key" | "all";
      /** What the tiles show behind the model (default unchanged: the studio's own backdrop): a colour "#rrggbb", or "surround" (the surround itself, blurred by `backdrop_blur`). */
      backdrop?: string;
      /** How blurred the surround behind the model is, 0 sharp to 1 (default 0.5); only with backdrop "surround". */
      backdrop_blur?: number;
    };

type Full = {
  boxes: SoftBox[];
  floor: Required<EnvTone>;
  sky: Required<EnvTone>;
  horizon: (Required<EnvTone> & { width: number }) | false;
  strength: number;
  space: "camera" | "model";
  lights: "key" | "all";
  backdrop: { colour: string } | { blur: number } | null;
};

/** The presets: only defaults. */
export const ENVIRONMENTS: Record<
  EnvironmentPreset,
  Omit<Full, "space" | "strength" | "lights" | "backdrop">
> = {
  // a product shot on black: two tall strips at the sides a little behind, a narrow strip overhead
  "dark-room": {
    boxes: [
      {
        name: "left strip",
        dir: [-1, 0.2, -0.25],
        size: [10, 70],
        strength: 6,
      },
      {
        name: "right strip",
        dir: [1, 0.25, -0.1],
        size: [10, 70],
        strength: 4,
      },
      { name: "top strip", dir: [0, 1, 0.3], size: [70, 8], strength: 3 },
    ],
    floor: { colour: "#0c0d0e", strength: 0.2 },
    sky: { colour: "#000000", strength: 0 },
    horizon: false,
  },
  // a workbench: one large box overhead, a pale floor, a grey room
  bench: {
    boxes: [
      { name: "overhead box", dir: [0, 1, 0.2], size: [90, 70], strength: 3 },
    ],
    floor: { colour: "#b8b2a6", strength: 0.7 },
    sky: { colour: "#c8ccd0", strength: 0.35 },
    horizon: { colour: "#d8d8d8", strength: 0.4, width: 12 },
  },
  // a workshop: three cool strips overhead running front to back, a coloured floor bounce
  shop: {
    boxes: [
      {
        name: "left strip",
        dir: [-0.45, 1, 0.1],
        size: [6, 80],
        strength: 5,
        colour: "#dbe7ff",
      },
      {
        name: "middle strip",
        dir: [0, 1, 0.1],
        size: [6, 80],
        strength: 5,
        colour: "#dbe7ff",
      },
      {
        name: "right strip",
        dir: [0.45, 1, 0.1],
        size: [6, 80],
        strength: 5,
        colour: "#dbe7ff",
      },
    ],
    floor: { colour: "#55705f", strength: 0.45 },
    sky: { colour: "#6f6a62", strength: 0.25 },
    horizon: { colour: "#8a8a80", strength: 0.3, width: 20 },
  },
};

export const ENVIRONMENT_NAMES = Object.keys(
  ENVIRONMENTS,
) as EnvironmentPreset[];

/** One box as the page draws it: linear colour times strength, its frame and half sizes in radians. */
export type WireBox = {
  f: V3;
  u: V3;
  v: V3;
  hu: number;
  hv: number;
  eu: number;
  ev: number;
  rgb: V3;
};

/** The environment as the page draws it (linear radiance). */
export type WireEnvironment = {
  space: "camera" | "model";
  lights: "key" | "all";
  boxes: WireBox[];
  floor: V3;
  sky: V3;
  horizon: { rgb: V3; width: number } | null;
  /** Only when stated: a colour behind the model, or the surround itself blurred. */
  backdrop?: { colour: string } | { blur: number };
};

function hex(c: string, what: string): V3 {
  const s = String(c).trim();
  const m6 = /^#([0-9a-f]{6})$/i.exec(s);
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m6)
    return [0, 2, 4].map(
      (i) => parseInt(m6[1].slice(i, i + 2), 16) / 255,
    ) as V3;
  if (m3)
    return [0, 1, 2].map((i) => parseInt(m3[1][i].repeat(2), 16) / 255) as V3;
  throw new Error(
    `look: environment ${what} colour ${JSON.stringify(c)} must be "#rrggbb" or "#rgb"`,
  );
}
const lin = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const linear = (c: V3, k: number): V3 =>
  c.map((v) => +(lin(v) * k).toFixed(6)) as V3;
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const DEG = Math.PI / 180;

/** The statement with the preset filled in and every number checked. */
export function environmentOf(spec: EnvironmentSpec): Full {
  const o = typeof spec === "string" ? { preset: spec } : spec;
  if (typeof o !== "object" || o === null)
    throw new Error(
      `look: environment must be a preset (${ENVIRONMENT_NAMES.join(", ")}) or { preset?, boxes?, add?, floor?, sky?, horizon?, strength?, space?, lights?, backdrop?, backdrop_blur? }`,
    );
  if (o.preset !== undefined && !ENVIRONMENTS[o.preset])
    throw new Error(
      `look: environment "${String(o.preset)}" is not a preset; use ${ENVIRONMENT_NAMES.join(", ")} or state boxes`,
    );
  const p = o.preset ? ENVIRONMENTS[o.preset] : null;
  const space = o.space ?? "camera";
  if (space !== "camera" && space !== "model")
    throw new Error(
      `look: environment space "${String(space)}" is not "camera" (default) or "model"`,
    );
  const lights = o.lights ?? "key";
  if (lights !== "key" && lights !== "all")
    throw new Error(
      `look: environment lights "${String(lights)}" is not "key" (default) or "all"`,
    );
  const strength = o.strength ?? 1;
  if (!(typeof strength === "number" && strength >= 0 && strength <= 20))
    throw new Error(
      `look: environment strength ${String(strength)} must be 0 to 20 (default 1)`,
    );
  const boxes = [...(o.boxes ?? p?.boxes ?? []), ...(o.add ?? [])].map((b, i) =>
    checkBox(b, i),
  );
  const tone = (
    t: EnvTone | undefined,
    d: Required<EnvTone>,
    what: string,
  ): Required<EnvTone> => {
    const out = { ...d, ...(t ?? {}) };
    hex(out.colour, what);
    if (!(
      typeof out.strength === "number" &&
      out.strength >= 0 &&
      out.strength <= 50
    ))
      throw new Error(
        `look: environment ${what} strength ${String(out.strength)} must be 0 to 50`,
      );
    return out;
  };
  const floor = tone(
    o.floor,
    p?.floor ?? { colour: "#000000", strength: 0 },
    "floor",
  );
  const sky = tone(o.sky, p?.sky ?? { colour: "#000000", strength: 0 }, "sky");
  let horizon: Full["horizon"] = false;
  const h = o.horizon === undefined ? (p?.horizon ?? false) : o.horizon;
  if (h) {
    const base = p?.horizon || { colour: "#ffffff", strength: 0.5, width: 10 };
    const t = tone(h, base, "horizon");
    const width = h.width ?? base.width;
    if (!(typeof width === "number" && width >= 0.5 && width <= 90))
      throw new Error(
        `look: environment horizon width ${String(width)} must be 0.5 to 90 degrees`,
      );
    horizon = { ...t, width };
  }
  let backdrop: Full["backdrop"] = null;
  if (o.backdrop !== undefined) {
    if (o.backdrop === "surround") {
      const blur = o.backdrop_blur ?? 0.5;
      if (!(typeof blur === "number" && blur >= 0 && blur <= 1))
        throw new Error(
          `look: environment backdrop_blur ${String(blur)} must be 0 (sharp) to 1 (default 0.5)`,
        );
      backdrop = { blur };
    } else {
      try {
        hex(o.backdrop, "backdrop");
      } catch {
        throw new Error(
          `look: environment backdrop ${JSON.stringify(o.backdrop)} must be a colour "#rrggbb" or "surround" (the surround itself, blurred); leave it out for the studio's own backdrop`,
        );
      }
      backdrop = { colour: o.backdrop };
    }
  } else if (o.backdrop_blur !== undefined)
    throw new Error(
      `look: environment backdrop_blur needs backdrop: "surround"`,
    );
  return { boxes, floor, sky, horizon, strength, space, lights, backdrop };
}

function checkBox(b: SoftBox, i: number): SoftBox {
  const what = `box ${b?.name ?? i + 1}`;
  if (
    !b ||
    !Array.isArray(b.dir) ||
    b.dir.length !== 3 ||
    !b.dir.every(Number.isFinite) ||
    !Math.hypot(...b.dir)
  )
    throw new Error(
      `look: environment ${what} needs dir: [x, y, z] toward the box, not all 0`,
    );
  const s = typeof b.size === "number" ? [b.size, b.size] : b.size;
  if (
    !Array.isArray(s) ||
    s.length !== 2 ||
    !s.every((v) => typeof v === "number" && v >= 0.5 && v <= 170)
  )
    throw new Error(
      `look: environment ${what} size must be degrees 0.5 to 170, one number or [across, along]`,
    );
  if (!(typeof b.strength === "number" && b.strength >= 0 && b.strength <= 50))
    throw new Error(
      `look: environment ${what} strength ${String(b.strength)} must be 0 to 50`,
    );
  if (b.soft !== undefined && !(b.soft >= 0 && b.soft <= 1))
    throw new Error(
      `look: environment ${what} soft ${String(b.soft)} must be 0 to 1`,
    );
  if (b.colour !== undefined) hex(b.colour, what);
  return { ...b, name: b.name ?? `box ${i + 1}`, size: [s[0], s[1]] };
}

/** The statement as the page draws it. */
export function wireEnvironment(spec: EnvironmentSpec): WireEnvironment {
  const e = environmentOf(spec);
  const k = e.strength;
  return {
    space: e.space,
    lights: e.lights,
    boxes: e.boxes.map((b) => {
      const f = norm(b.dir);
      // an overhead (or underfoot) box runs its "along" toward the camera, any other one upward
      const ref: V3 = Math.abs(f[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
      const v = norm(cross(cross(f, ref), f));
      const u = norm(cross(v, f));
      const [a, l] = b.size as [number, number];
      const soft = b.soft ?? 0.25;
      return {
        f,
        u: u.map((x) => +x.toFixed(6)) as V3,
        v: v.map((x) => +x.toFixed(6)) as V3,
        hu: (a / 2) * DEG,
        hv: (l / 2) * DEG,
        eu: Math.max(0.25 * DEG, (a / 2) * DEG * soft),
        ev: Math.max(0.25 * DEG, (l / 2) * DEG * soft),
        rgb: linear(hex(b.colour ?? "#ffffff", b.name!), b.strength * k),
      };
    }),
    floor: linear(hex(e.floor.colour, "floor"), e.floor.strength * k),
    sky: linear(hex(e.sky.colour, "sky"), e.sky.strength * k),
    horizon: e.horizon
      ? {
          rgb: linear(hex(e.horizon.colour, "horizon"), e.horizon.strength * k),
          width: e.horizon.width * DEG,
        }
      : null,
    ...(e.backdrop ? { backdrop: e.backdrop } : {}),
  };
}

const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * Linear radiance of the environment in a direction of its own space. The studio page draws the
 * same function (page/studio.js `envRadiance`); keep the two the same.
 */
export function environmentRadiance(w: WireEnvironment, d: V3): V3 {
  const n = norm(d);
  const out: V3 = [0, 0, 0];
  const y = n[1];
  // floor below, sky above, blended across 2 degrees at the horizon
  const t = smooth((y + 0.035) / 0.07);
  const up = Math.sqrt(Math.max(0, y));
  const hz = w.horizon ? w.horizon.rgb : w.sky;
  for (let c = 0; c < 3; c++) {
    const skyC = hz[c] + (w.sky[c] - hz[c]) * up;
    out[c] = w.floor[c] * (1 - t) + (w.horizon ? skyC : w.sky[c]) * t;
  }
  if (w.horizon) {
    const a = Math.asin(Math.max(-1, Math.min(1, y)));
    const g = Math.exp(-(a * a) / (2 * (w.horizon.width / 2.355) ** 2));
    for (let c = 0; c < 3; c++) out[c] += w.horizon.rgb[c] * g;
  }
  for (const b of w.boxes) {
    const z = dot(n, b.f);
    if (z <= 0) continue;
    const au = Math.abs(Math.atan2(dot(n, b.u), z));
    const av = Math.abs(Math.atan2(dot(n, b.v), z));
    const s =
      smooth((b.hu - au) / b.eu + 0.5) * smooth((b.hv - av) / b.ev + 0.5);
    if (s > 0) for (let c = 0; c < 3; c++) out[c] += b.rgb[c] * s;
  }
  return out;
}

const r2 = (v: number) => +v.toFixed(2);

/** The reply: the preset, each box, the floor, sky and horizon. */
export function environmentText(spec: EnvironmentSpec): string {
  const e = environmentOf(spec);
  const name =
    typeof spec === "string"
      ? spec
      : spec.preset
        ? `${spec.preset} (changed)`
        : "stated";
  const boxes = e.boxes
    .map(
      (b) =>
        `${b.name} toward [${b.dir.map(r2).join(", ")}] ${(b.size as number[]).join(" x ")} deg strength ${r2(b.strength)}${b.colour ? ` ${b.colour}` : ""}`,
    )
    .join("; ");
  return (
    `environment ${name} in ${e.space} space (x right, y up, z toward the ${e.space === "camera" ? "camera" : "model's front"}), reflected by roughness (sharp when polished, blurred when satin) and giving a little ambient colour: ` +
    `${e.boxes.length} soft box${e.boxes.length === 1 ? "" : "es"}${e.boxes.length ? ` (${boxes})` : ""}; floor ${e.floor.colour} x ${r2(e.floor.strength)}; sky ${e.sky.colour} x ${r2(e.sky.strength)}; ` +
    `${e.horizon ? `horizon ${e.horizon.colour} x ${r2(e.horizon.strength)}, ${e.horizon.width} deg wide` : "no horizon band"}${e.strength !== 1 ? `; all times ${r2(e.strength)}` : ""}; ` +
    (e.lights === "key"
      ? 'the studio keeps only its key light (fill, rim, bounce, ambient and light from above off: lights: "all" keeps them)'
      : "the studio keeps every light") +
    (e.backdrop
      ? "colour" in e.backdrop
        ? `; backdrop ${e.backdrop.colour} behind the model`
        : `; backdrop the surround itself, blurred ${e.backdrop.blur} (0 sharp, 1 most)`
      : "")
  );
}

/** Tone: "none" (no curve, a face over white clips), "rolloff" (default knee 0.6), or a stated knee. */
export type ToneSpec = "none" | "rolloff" | { knee: number };

/** The knee of the roll-off (linear), or null for none. The default: roll-off with an environment, none without. */
export function toneOf(
  t: ToneSpec | undefined,
  withEnvironment: boolean,
): number | null {
  if (t === undefined) return withEnvironment ? 0.6 : null;
  if (t === "none") return null;
  if (t === "rolloff") return 0.6;
  if (
    typeof t === "object" &&
    t &&
    typeof t.knee === "number" &&
    t.knee >= 0.2 &&
    t.knee <= 0.95
  )
    return t.knee;
  throw new Error(
    `look: tone ${JSON.stringify(t)} must be "none", "rolloff" or { knee: 0.2 to 0.95 } (linear; default "rolloff" with an environment, "none" without)`,
  );
}

/** The roll-off itself (linear in, linear out), the same curve the page draws. */
export function rolloff(x: number, knee: number): number {
  if (x <= knee) return x;
  const s = 1 - knee;
  const t = (x - knee) / s;
  return knee + (s * t) / (1 + t);
}

const toSrgb = (v: number) =>
  Math.round(
    255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055),
  );

export function toneText(knee: number | null, stated: boolean): string {
  if (knee === null)
    return `tone none${stated ? "" : " (the default without an environment)"}: a face over white clips`;
  return `tone roll-off above ${knee} linear (sRGB ${toSrgb(knee)}; below it nothing changes): linear 1 draws as sRGB ${toSrgb(rolloff(1, knee))}, 2 as ${toSrgb(rolloff(2, knee))}, 4 as ${toSrgb(rolloff(4, knee))}${stated ? "" : " (the default with an environment)"}`;
}
