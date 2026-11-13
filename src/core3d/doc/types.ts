// The asset document: one per 3D asset (architecture.md section 3).
// Plain JSON data. Every edit returns a new document; nothing here computes geometry.

/** Plain JSON value. */
export type Json = null | boolean | number | string | Json[] | JsonObject;
export type JsonObject = { [key: string]: Json };

/** Format written by this build. An older or newer version is refused on load. */
export const FORMAT = "agent-art.asset3d";
export const FORMAT_VERSION = 1;
export const UNITS = "metres";
export const AXES =
  "right-handed, Y up; the asset faces +Z, its left side is +X; long assets point the nose or muzzle to +Z";

/** Solid kinds: exact (CAD kernel) or skin (mesh kernel, sculpted then faceted). */
export type SolidKind = "exact" | "skin";
export const SOLID_KINDS: readonly SolidKind[] = ["exact", "skin"];

/** Stages of a solid, in their fixed order. */
export type Stage = "form" | "features" | "finish";
export const STAGES: readonly Stage[] = ["form", "features", "finish"];

/** Kinds of name an operation declares. */
export type NameKind = "region" | "landmark" | "edge" | "socket";
export const NAME_KINDS: readonly NameKind[] = [
  "region",
  "landmark",
  "edge",
  "socket",
];

/**
 * Ids of operations, solids, parts, joints: a letter, then letters, digits, `_` or `-`;
 * at most 48 characters. No `:` `[` `]` `|` `.`, because kernel names are
 * `<operation id>:<role>` and selections are `name[a|b]`.
 */
export const ID_RULE =
  "a letter, then letters, digits, _ or - (at most 48; no : [ ] | .)";
export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/;
/** Roles inside a name (`body:cap.start`): letters, digits, `_` `-` `.`. */
export const ROLE_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/;

/** A name an operation declares; its full name is `<operation id>:<role>`. */
export interface NameDecl {
  role: string;
  kind: NameKind;
}

/** One step of the recipe. */
export interface Operation {
  /** Never changes except by an explicit rename. */
  id: string;
  /** What the evaluator runs ("extrude", "cut", "chamfer", ...). */
  kind: string;
  /** Solid this operation belongs to. */
  solid: string;
  stage: Stage;
  params: JsonObject;
  /** Earlier results: an operation id (`body`), a declared or produced name (`body:cap.start`) or a part name. */
  inputs: string[];
  /** Names this operation declares (listed on request with this operation as their maker). */
  names: NameDecl[];
}

export interface Solid {
  name: string;
  kind: SolidKind;
}

/** Placement of a part: metres and degrees (XYZ order), applied scale then rotate then move. */
export interface Placement {
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  /** Optional relation that produced the placement (filled by the relations package). */
  relation?: JsonObject;
}

/** Another document used as a named part. */
export interface Part {
  name: string;
  /** Stable name of the other asset document. */
  asset: string;
  placement: Placement;
}

export type JointKind = "hinge" | "slide" | "rotate";
export const JOINT_KINDS: readonly JointKind[] = ["hinge", "slide", "rotate"];

/**
 * Which solids or parts move against each other. Hinge and rotate limits are degrees,
 * slide limits metres. A rotate joint without limits turns freely.
 */
export interface Joint {
  name: string;
  kind: JointKind;
  /** The fixed side: a solid or part name. */
  a: string;
  /** The moving side: a solid or part name. */
  b: string;
  axis: {
    origin: [number, number, number];
    direction: [number, number, number];
  };
  limits?: [number, number];
}

/**
 * "seen": traced on the reference, nothing built yet. "not built": listed without a trace.
 * "built": something in the recipe stands for it. "matched": compared and within tolerance.
 * "off": compared and off by `off.by` metres at `off.where`.
 */
export type LedgerState = "seen" | "not built" | "built" | "matched" | "off";
export const LEDGER_STATES: readonly LedgerState[] = [
  "seen",
  "not built",
  "built",
  "matched",
  "off",
];

/** One traced part of one reference view. */
export interface LedgerEntry {
  name: string;
  state: LedgerState;
  /** For state "off": by how much (metres) and where (region or text). */
  off?: { by: number; where: string };
  /** Name of the traced outline in the references section that shows this part. */
  outline?: string;
  /** Width and height of the outline's bounds in metres (once the view's scale is known). */
  size?: [number, number];
}

/** Sections later packages fill without a format change. */
export const OPEN_SECTIONS = [
  "frozen",
  "surface",
  "rig",
  "references",
] as const;
export type OpenSection = (typeof OPEN_SECTIONS)[number];

export interface AssetDoc {
  format: typeof FORMAT;
  version: number;
  name: string;
  units: typeof UNITS;
  axes: typeof AXES;
  solids: Solid[];
  /** The recipe, in run order. Per solid the stages never go back. */
  ops: Operation[];
  parts: Part[];
  joints: Joint[];
  /** Per reference view name. */
  ledger: { [view: string]: LedgerEntry[] };
  frozen: JsonObject | null;
  surface: JsonObject | null;
  rig: JsonObject | null;
  references: JsonObject | null;
}

/** What one edit did, for the reply and the history. */
export interface Change {
  /** Edit name: create, add, patch, remove, move, rename, ... */
  edit: string;
  /** Ids or names the edit touched. */
  ids: string[];
  /** One short line. */
  text: string;
}

export interface EditResult {
  doc: AssetDoc;
  change: Change;
}

/** A refused document or edit. `id` is the operation (or other item) at fault. */
export class DocError extends Error {
  id: string | undefined;
  constructor(message: string, id?: string) {
    super(message);
    this.name = "DocError";
    this.id = id;
  }
}
