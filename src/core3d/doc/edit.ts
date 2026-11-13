// Edits. Each takes a document and returns a new valid document plus a short change record.
// The input document is never changed. A refused edit throws a DocError and changes nothing.
import {
  AXES,
  DocError,
  FORMAT,
  FORMAT_VERSION,
  OPEN_SECTIONS,
  STAGES,
  UNITS,
} from "./types.ts";
import type {
  AssetDoc,
  Change,
  EditResult,
  Joint,
  Json,
  JsonObject,
  LedgerEntry,
  NameDecl,
  OpenSection,
  Operation,
  Part,
  Placement,
  Solid,
  Stage,
} from "./types.ts";
import { checkId, refOwner, validate } from "./validate.ts";

const clone = <T>(v: T): T => structuredClone(v);

function done(doc: AssetDoc, change: Change): EditResult {
  validate(doc);
  return { doc, change };
}

const short = (ids: string[], n = 6): string =>
  ids.length <= n
    ? ids.join(", ")
    : `${ids.slice(0, n).join(", ")} +${ids.length - n} more`;

/** A new document with a stable name, optional solids and parts. */
export function createDoc(spec: {
  name: string;
  solids?: Solid[];
  parts?: Part[];
  joints?: Joint[];
}): EditResult {
  checkId(spec.name, "asset");
  const doc: AssetDoc = {
    format: FORMAT,
    version: FORMAT_VERSION,
    name: spec.name,
    units: UNITS,
    axes: AXES,
    solids: clone(spec.solids ?? []),
    ops: [],
    parts: clone(spec.parts ?? []),
    joints: clone(spec.joints ?? []),
    ledger: {},
    frozen: null,
    surface: null,
    rig: null,
    references: null,
  };
  return done(doc, {
    edit: "create",
    ids: [spec.name],
    text: `created ${spec.name} (${doc.solids.length} solids)`,
  });
}

export function addSolids(doc: AssetDoc, solids: Solid[]): EditResult {
  const d = clone(doc);
  d.solids.push(...clone(solids));
  const ids = solids.map((s) => s.name);
  return done(d, {
    edit: "add solids",
    ids,
    text: `added solids ${short(ids)}`,
  });
}

/** An operation as given to addOps: names, inputs and params may be left out. */
export interface OpSpec {
  id: string;
  kind: string;
  solid: string;
  stage: Stage;
  params?: JsonObject;
  inputs?: string[];
  names?: NameDecl[];
  /** Place right after this operation id. */
  after?: string;
  /** Place right before this operation id. */
  before?: string;
}

/**
 * Add operations (many per call), in the order given. Without after/before each goes to the
 * end of the recipe, except that it goes before the first later-stage step of its own solid
 * (so a feature added after a finish lands before the finish).
 */
export function addOps(doc: AssetDoc, specs: OpSpec[]): EditResult {
  const d = clone(doc);
  for (const s of specs) {
    const op: Operation = {
      id: s.id,
      kind: s.kind,
      solid: s.solid,
      stage: s.stage,
      params: clone(s.params ?? {}),
      inputs: clone(s.inputs ?? []),
      names: clone(s.names ?? []),
    };
    let at = d.ops.length;
    if (s.after !== undefined || s.before !== undefined) {
      const anchor = (s.after ?? s.before) as string;
      const i = d.ops.findIndex((o) => o.id === anchor);
      if (i < 0)
        throw new DocError(
          `operation "${s.id}": anchor "${anchor}" is not in the recipe; use an existing operation id`,
          s.id,
        );
      at = s.after !== undefined ? i + 1 : i;
    } else {
      const st = STAGES.indexOf(s.stage);
      const later = d.ops.findIndex(
        (o) => o.solid === s.solid && STAGES.indexOf(o.stage) > st,
      );
      if (later >= 0) at = later;
    }
    d.ops.splice(at, 0, op);
  }
  const ids = specs.map((s) => s.id);
  return done(d, {
    edit: "add",
    ids,
    text: `added ${ids.length} operation${ids.length === 1 ? "" : "s"}: ${short(ids)}`,
  });
}

export interface OpPatch {
  id: string;
  /** Merged into params; a key set to null is removed. */
  params?: { [key: string]: Json };
  /** Replaces the inputs. */
  inputs?: string[];
  /** Replaces the declared names. */
  names?: NameDecl[];
  /** Changes the kind (the evaluator function). */
  kind?: string;
}

/** Patch operations by id (many per call). */
export function patchOps(doc: AssetDoc, patches: OpPatch[]): EditResult {
  const d = clone(doc);
  const lines: string[] = [];
  for (const p of patches) {
    const op = d.ops.find((o) => o.id === p.id);
    if (!op)
      throw new DocError(
        `cannot patch "${p.id}": no such operation; list the recipe for its ids`,
        p.id,
      );
    const what: string[] = [];
    if (p.params) {
      for (const [k, v] of Object.entries(p.params)) {
        if (v === null) delete op.params[k];
        else op.params[k] = clone(v);
        what.push(`${k}=${JSON.stringify(v)}`);
      }
    }
    if (p.inputs) {
      op.inputs = clone(p.inputs);
      what.push("inputs");
    }
    if (p.names) {
      op.names = clone(p.names);
      what.push("names");
    }
    if (p.kind) {
      op.kind = p.kind;
      what.push(`kind=${p.kind}`);
    }
    lines.push(`${p.id} ${what.join(" ")}`.trim());
  }
  return done(d, {
    edit: "patch",
    ids: patches.map((p) => p.id),
    text: `patched ${short(lines, 4)}`,
  });
}

/** Remove operations. Refused while a kept operation still uses one of them. */
export function removeOps(doc: AssetDoc, ids: string[]): EditResult {
  const gone = new Set(ids);
  for (const id of ids)
    if (!doc.ops.some((o) => o.id === id))
      throw new DocError(`cannot remove "${id}": no such operation`, id);
  for (const o of doc.ops) {
    if (gone.has(o.id)) continue;
    const used = o.inputs.filter((r) => gone.has(refOwner(r)));
    if (used.length)
      throw new DocError(
        `cannot remove "${refOwner(used[0]!)}": operation "${o.id}" uses ${used.join(", ")}; remove "${o.id}" in the same call or patch its inputs first`,
        o.id,
      );
  }
  const d = clone(doc);
  d.ops = d.ops.filter((o) => !gone.has(o.id));
  return done(d, {
    edit: "remove",
    ids: [...ids],
    text: `removed ${short(ids)}`,
  });
}

/** Move one operation next to another of the same solid and stage. */
export function moveOp(
  doc: AssetDoc,
  id: string,
  to: { before?: string; after?: string },
): EditResult {
  const op = doc.ops.find((o) => o.id === id);
  if (!op) throw new DocError(`cannot move "${id}": no such operation`, id);
  const anchor = to.before ?? to.after;
  const target = doc.ops.find((o) => o.id === anchor);
  if (!target || anchor === id)
    throw new DocError(
      `cannot move "${id}": give before or after as another operation id`,
      id,
    );
  if (target.solid !== op.solid || target.stage !== op.stage)
    throw new DocError(
      `cannot move "${id}" (${op.solid} ${op.stage}) next to "${target.id}" (${target.solid} ${target.stage}); an operation moves only within its own solid and stage`,
      id,
    );
  const d = clone(doc);
  const moved = d.ops.splice(
    d.ops.findIndex((o) => o.id === id),
    1,
  )[0]!;
  const i = d.ops.findIndex((o) => o.id === anchor);
  d.ops.splice(to.before !== undefined ? i : i + 1, 0, moved);
  return done(d, {
    edit: "move",
    ids: [id],
    text: `moved ${id} ${to.before !== undefined ? "before" : "after"} ${anchor}`,
  });
}

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function rewrite(v: Json, re: RegExp, to: string): Json {
  if (typeof v === "string") return v.replace(re, to);
  if (Array.isArray(v)) return v.map((x) => rewrite(x, re, to));
  if (v && typeof v === "object") {
    const o: JsonObject = {};
    for (const [k, x] of Object.entries(v)) o[k] = rewrite(x, re, to);
    return o;
  }
  return v;
}

/**
 * Rename a result. `from` is an operation id (its names follow: `body:cap` becomes `hull:cap`)
 * or a declared name `id:role` (renamed to `id:newRole`; give `to` as the new full name).
 * Every input and every string in params that refers to it follows.
 */
export function rename(doc: AssetDoc, from: string, to: string): EditResult {
  const d = clone(doc);
  if (from.includes(":")) {
    const owner = refOwner(from);
    const role = from.slice(owner.length + 1);
    const op = d.ops.find((o) => o.id === owner);
    const decl = op?.names.find((n) => n.role === role);
    if (!op || !decl)
      throw new DocError(
        `cannot rename "${from}": no operation declares it; list the names to see what exists`,
        owner,
      );
    if (refOwner(to) !== owner || !to.includes(":"))
      throw new DocError(
        `cannot rename "${from}" to "${to}": a name keeps its operation, so write "${owner}:<new role>"`,
        owner,
      );
    decl.role = to.slice(owner.length + 1);
  } else {
    const op = d.ops.find((o) => o.id === from);
    if (!op)
      throw new DocError(`cannot rename "${from}": no such operation`, from);
    checkId(to, "operation");
    if (d.ops.some((o) => o.id === to))
      throw new DocError(
        `cannot rename "${from}" to "${to}": "${to}" is already an operation id; pick another`,
        from,
      );
    op.id = to;
  }
  const re = new RegExp(
    `(?<![A-Za-z0-9_.:-])${esc(from)}(?![A-Za-z0-9_${from.includes(":") ? ".-" : "-"}])`,
    "g",
  );
  for (const o of d.ops) {
    o.inputs = o.inputs.map((r) => r.replace(re, to));
    o.params = rewrite(o.params, re, to) as JsonObject;
  }
  return done(d, {
    edit: "rename",
    ids: [from, to],
    text: `renamed ${from} to ${to}`,
  });
}

/** Add parts, or replace parts of the same name. */
export function setParts(
  doc: AssetDoc,
  parts: Array<{ name: string; asset: string; placement?: Partial<Placement> }>,
): EditResult {
  const d = clone(doc);
  for (const p of parts) {
    const part: Part = {
      name: p.name,
      asset: p.asset,
      placement: {
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: 1,
        ...clone(p.placement ?? {}),
      },
    };
    const i = d.parts.findIndex((x) => x.name === p.name);
    if (i >= 0) d.parts[i] = part;
    else d.parts.push(part);
  }
  const ids = parts.map((p) => p.name);
  return done(d, { edit: "parts", ids, text: `set parts ${short(ids)}` });
}

/** Add joints, or replace joints of the same name. */
export function setJoints(doc: AssetDoc, joints: Joint[]): EditResult {
  const d = clone(doc);
  for (const j of clone(joints)) {
    const i = d.joints.findIndex((x) => x.name === j.name);
    if (i >= 0) d.joints[i] = j;
    else d.joints.push(j);
  }
  const ids = joints.map((j) => j.name);
  return done(d, { edit: "joints", ids, text: `set joints ${short(ids)}` });
}

/** Remove parts or joints by name. Refused while a joint or input still uses a part. */
export function removeItems(
  doc: AssetDoc,
  names: { parts?: string[]; joints?: string[] },
): EditResult {
  const d = clone(doc);
  const ps = new Set(names.parts ?? []);
  const js = new Set(names.joints ?? []);
  for (const n of [...ps, ...js])
    if (
      !d.parts.some((p) => p.name === n) &&
      !d.joints.some((j) => j.name === n)
    )
      throw new DocError(`cannot remove "${n}": no such part or joint`, n);
  d.joints = d.joints.filter((j) => !js.has(j.name));
  for (const j of d.joints)
    for (const side of [j.a, j.b])
      if (ps.has(side))
        throw new DocError(
          `cannot remove part "${side}": joint "${j.name}" uses it; remove the joint in the same call`,
          j.name,
        );
  for (const o of d.ops)
    for (const r of o.inputs)
      if (ps.has(r))
        throw new DocError(
          `cannot remove part "${r}": operation "${o.id}" uses it; patch its inputs first`,
          o.id,
        );
  d.parts = d.parts.filter((p) => !ps.has(p.name));
  const ids = [...ps, ...js];
  return done(d, { edit: "remove items", ids, text: `removed ${short(ids)}` });
}

/**
 * Ledger edits for one reference view. `entries` are added or replace entries of the same
 * name; `remove` drops entries; `replace: true` sets the whole list.
 */
export function editLedger(
  doc: AssetDoc,
  view: string,
  change: { entries?: LedgerEntry[]; remove?: string[]; replace?: boolean },
): EditResult {
  if (typeof view !== "string" || !view)
    throw new DocError("ledger view needs a name (front, left, az:el, ...)");
  const d = clone(doc);
  const list = change.replace ? [] : (d.ledger[view] ?? []);
  for (const e of clone(change.entries ?? [])) {
    const i = list.findIndex((x) => x.name === e.name);
    if (i >= 0) list[i] = e;
    else list.push(e);
  }
  const drop = new Set(change.remove ?? []);
  d.ledger[view] = list.filter((e) => !drop.has(e.name));
  const ids = [...(change.entries ?? []).map((e) => e.name), ...drop];
  return done(d, {
    edit: "ledger",
    ids,
    text: `ledger ${view}: ${ids.length} entr${ids.length === 1 ? "y" : "ies"} changed`,
  });
}

/** Set one of the open sections (frozen, surface, rig, references). Null clears it. */
export function setSection(
  doc: AssetDoc,
  section: OpenSection,
  value: JsonObject | null,
): EditResult {
  if (!OPEN_SECTIONS.includes(section))
    throw new DocError(
      `no section "${section}"; use one of ${OPEN_SECTIONS.join(", ")}`,
    );
  const d = clone(doc);
  d[section] = clone(value);
  return done(d, {
    edit: "section",
    ids: [section],
    text: `${value === null ? "cleared" : "set"} ${section}`,
  });
}
