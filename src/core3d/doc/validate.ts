// Validator: refuses a document that breaks a rule, naming the item at fault and what to change.
import {
  AXES,
  DocError,
  FORMAT,
  FORMAT_VERSION,
  ID_PATTERN,
  ID_RULE,
  JOINT_KINDS,
  LEDGER_STATES,
  NAME_KINDS,
  OPEN_SECTIONS,
  ROLE_PATTERN,
  SOLID_KINDS,
  STAGES,
  UNITS,
} from "./types.ts";
import type { AssetDoc, Json, Operation } from "./types.ts";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isVec3 = (v: unknown): boolean =>
  Array.isArray(v) &&
  v.length === 3 &&
  v.every((x) => typeof x === "number" && Number.isFinite(x));

function isJson(v: unknown, depth = 0): v is Json {
  if (depth > 64) return false;
  if (v === null || typeof v === "string" || typeof v === "boolean")
    return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((x) => isJson(x, depth + 1));
  if (isObj(v)) return Object.values(v).every((x) => isJson(x, depth + 1));
  return false;
}

export function checkId(id: unknown, what: string): string {
  if (typeof id !== "string" || !ID_PATTERN.test(id))
    throw new DocError(
      `${what} id ${JSON.stringify(id)} is not allowed: use ${ID_RULE}`,
      typeof id === "string" ? id : undefined,
    );
  return id;
}

/** The operation id a reference points at: `body:cap.start` gives `body`. */
export const refOwner = (ref: string): string => {
  const i = ref.indexOf(":");
  return i < 0 ? ref : ref.slice(0, i);
};

/** Find a dependency cycle through forward references, as ids in order, or null. */
function findCycle(ops: Operation[]): string[] | null {
  const byId = new Map(ops.map((o) => [o.id, o]));
  const state = new Map<string, number>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    state.set(id, 1);
    stack.push(id);
    for (const ref of byId.get(id)?.inputs ?? []) {
      const dep = refOwner(ref);
      if (!byId.has(dep)) continue;
      if (state.get(dep) === 1)
        return [...stack.slice(stack.indexOf(dep)), dep];
      if (!state.get(dep)) {
        const c = visit(dep);
        if (c) return c;
      }
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const o of ops) {
    if (!state.get(o.id)) {
      const c = visit(o.id);
      if (c) return c;
    }
  }
  return null;
}

/** Throws a DocError naming the first broken rule; returns the document when valid. */
export function validate(doc: AssetDoc): AssetDoc {
  if (!isObj(doc)) throw new DocError("an asset document must be an object");
  if (doc.format !== FORMAT)
    throw new DocError(
      `format is ${JSON.stringify(doc.format)}; an asset document has format "${FORMAT}"`,
    );
  if (doc.version !== FORMAT_VERSION)
    throw new DocError(
      `format version ${JSON.stringify(doc.version)} is not read by this build (it reads version ${FORMAT_VERSION}); no migration exists yet, so rebuild the asset in this version`,
    );
  checkId(doc.name, "asset");
  if (doc.units !== UNITS) throw new DocError(`units must be "${UNITS}"`);
  if (doc.axes !== AXES) throw new DocError(`axes must be "${AXES}"`);
  for (const k of ["solids", "ops", "parts", "joints"] as const)
    if (!Array.isArray(doc[k])) throw new DocError(`${k} must be a list`);

  const taken = new Map<string, string>();
  const claim = (name: string, what: string): void => {
    const prev = taken.get(name);
    if (prev)
      throw new DocError(
        `${what} "${name}" uses a name already taken by ${prev}; pick another name`,
        name,
      );
    taken.set(name, `${what} "${name}"`);
  };

  const solids = new Map<string, string>();
  for (const s of doc.solids) {
    checkId(s?.name, "solid");
    if (!SOLID_KINDS.includes(s.kind))
      throw new DocError(
        `solid "${s.name}" has kind ${JSON.stringify(s.kind)}; use "exact" or "skin"`,
        s.name,
      );
    if (solids.has(s.name))
      throw new DocError(`solid "${s.name}" is listed twice`, s.name);
    solids.set(s.name, s.kind);
  }
  const parts = new Set<string>();
  for (const p of doc.parts) {
    checkId(p?.name, "part");
    claim(p.name, "part");
    if (solids.has(p.name))
      throw new DocError(
        `part "${p.name}" has the name of a solid; pick another name`,
        p.name,
      );
    checkId(p.asset, `part "${p.name}" asset`);
    const pl = p.placement;
    if (
      !isObj(pl) ||
      !isVec3(pl.position) ||
      !isVec3(pl.rotation) ||
      typeof pl.scale !== "number" ||
      !(pl.scale > 0) ||
      (pl.relation !== undefined &&
        !(isObj(pl.relation) && isJson(pl.relation)))
    )
      throw new DocError(
        `part "${p.name}" placement must be { position: [x,y,z] metres, rotation: [x,y,z] degrees, scale > 0 }`,
        p.name,
      );
    parts.add(p.name);
  }

  // Operations: ids, solids, stage order, names, inputs.
  const seen = new Map<string, number>();
  const declared = new Set<string>();
  const lastStage = new Map<string, number>();
  doc.ops.forEach((op, i) => {
    checkId(op?.id, "operation");
    if (seen.has(op.id))
      throw new DocError(
        `operation id "${op.id}" is used twice (steps ${seen.get(op.id)! + 1} and ${i + 1}); ids must be unique, rename one`,
        op.id,
      );
    claim(op.id, "operation");
    seen.set(op.id, i);
    if (typeof op.kind !== "string" || !op.kind)
      throw new DocError(`operation "${op.id}" has no kind`, op.id);
    if (!solids.has(op.solid))
      throw new DocError(
        `operation "${op.id}" belongs to unknown solid ${JSON.stringify(op.solid)}; add the solid first or use one of: ${[...solids.keys()].join(", ") || "(none)"}`,
        op.id,
      );
    const st = STAGES.indexOf(op.stage);
    if (st < 0)
      throw new DocError(
        `operation "${op.id}" has stage ${JSON.stringify(op.stage)}; use form, features or finish`,
        op.id,
      );
    const prev = lastStage.get(op.solid) ?? 0;
    if (st < prev)
      throw new DocError(
        `operation "${op.id}" (${op.stage}) comes after a ${STAGES[prev]} step of solid "${op.solid}"; stages run form, features, finish, so move it before the first ${STAGES[prev]} step`,
        op.id,
      );
    lastStage.set(op.solid, st);
    if (!isObj(op.params) || !isJson(op.params))
      throw new DocError(
        `operation "${op.id}" params must be a plain JSON object (finite numbers, strings, lists, objects)`,
        op.id,
      );
    if (!Array.isArray(op.names))
      throw new DocError(`operation "${op.id}" names must be a list`, op.id);
    for (const n of op.names) {
      if (!isObj(n) || typeof n.role !== "string" || !ROLE_PATTERN.test(n.role))
        throw new DocError(
          `operation "${op.id}" declares name role ${JSON.stringify(n?.role)}; a role is letters, digits, _ - . (like "cap.start")`,
          op.id,
        );
      if (!NAME_KINDS.includes(n.kind))
        throw new DocError(
          `operation "${op.id}" name "${n.role}" has kind ${JSON.stringify(n.kind)}; use ${NAME_KINDS.join(", ")}`,
          op.id,
        );
      const full = `${op.id}:${n.role}`;
      if (declared.has(full))
        throw new DocError(`name "${full}" is declared twice`, op.id);
      declared.add(full);
    }
    if (
      !Array.isArray(op.inputs) ||
      op.inputs.some((r) => typeof r !== "string")
    )
      throw new DocError(
        `operation "${op.id}" inputs must be a list of names`,
        op.id,
      );
  });

  doc.ops.forEach((op, i) => {
    for (const ref of op.inputs) {
      if (parts.has(ref)) continue;
      const owner = refOwner(ref);
      const at = seen.get(owner);
      if (at === undefined)
        throw new DocError(
          `operation "${op.id}" has unknown input "${ref}"; use an earlier operation id, one of its names ("id:role") or a part name`,
          op.id,
        );
      if (at >= i) {
        const cycle = findCycle(doc.ops);
        if (cycle)
          throw new DocError(
            `operations form a cycle ${cycle.join(" -> ")}; remove one of these inputs`,
            op.id,
          );
        throw new DocError(
          at === i
            ? `operation "${op.id}" uses itself as input "${ref}"; remove that input`
            : `operation "${op.id}" uses "${ref}" made later (step ${at + 1}); move "${op.id}" after "${owner}" or use an earlier result`,
          op.id,
        );
      }
    }
  });

  for (const j of doc.joints) {
    checkId(j?.name, "joint");
    claim(j.name, "joint");
    if (!JOINT_KINDS.includes(j.kind))
      throw new DocError(
        `joint "${j.name}" has kind ${JSON.stringify(j.kind)}; use hinge, slide or rotate`,
        j.name,
      );
    for (const side of [j.a, j.b])
      if (!solids.has(side) && !parts.has(side))
        throw new DocError(
          `joint "${j.name}" names "${side}", which is no solid or part; use one of: ${[...solids.keys(), ...parts].join(", ")}`,
          j.name,
        );
    if (j.a === j.b)
      throw new DocError(
        `joint "${j.name}" joins "${j.a}" to itself; name two sides`,
        j.name,
      );
    if (!isObj(j.axis) || !isVec3(j.axis.origin) || !isVec3(j.axis.direction))
      throw new DocError(
        `joint "${j.name}" axis must be { origin: [x,y,z] metres, direction: [x,y,z] }`,
        j.name,
      );
    if (j.axis.direction.every((x) => x === 0))
      throw new DocError(`joint "${j.name}" axis direction is zero`, j.name);
    if (j.limits !== undefined) {
      const l = j.limits;
      if (
        !Array.isArray(l) ||
        l.length !== 2 ||
        !l.every(Number.isFinite) ||
        l[0] > l[1]
      )
        throw new DocError(
          `joint "${j.name}" limits must be [min, max] with min <= max (${j.kind === "slide" ? "metres" : "degrees"})`,
          j.name,
        );
    } else if (j.kind !== "rotate")
      throw new DocError(
        `joint "${j.name}" (${j.kind}) needs limits [min, max]; only a rotate joint may turn freely`,
        j.name,
      );
  }

  if (!isObj(doc.ledger))
    throw new DocError("ledger must be an object of views");
  for (const [view, list] of Object.entries(doc.ledger)) {
    if (!Array.isArray(list))
      throw new DocError(`ledger view "${view}" must be a list of entries`);
    const names = new Set<string>();
    for (const e of list) {
      if (!isObj(e) || typeof e.name !== "string" || !e.name)
        throw new DocError(`ledger view "${view}" has an entry without a name`);
      if (names.has(e.name))
        throw new DocError(
          `ledger view "${view}" lists "${e.name}" twice`,
          e.name,
        );
      names.add(e.name);
      if (!LEDGER_STATES.includes(e.state))
        throw new DocError(
          `ledger "${view}" entry "${e.name}" has state ${JSON.stringify(e.state)}; use ${LEDGER_STATES.join(", ")}`,
          e.name,
        );
      if (e.outline !== undefined && typeof e.outline !== "string")
        throw new DocError(
          `ledger "${view}" entry "${e.name}": outline must be the name of a traced outline`,
          e.name,
        );
      if (
        e.size !== undefined &&
        !(
          Array.isArray(e.size) &&
          e.size.length === 2 &&
          e.size.every((v) => Number.isFinite(v) && v >= 0)
        )
      )
        throw new DocError(
          `ledger "${view}" entry "${e.name}": size must be [width, height] in metres`,
          e.name,
        );
      if (e.state === "off") {
        if (
          !e.off ||
          !Number.isFinite(e.off.by) ||
          typeof e.off.where !== "string"
        )
          throw new DocError(
            `ledger "${view}" entry "${e.name}" is off: give off { by: metres, where: "region" }`,
            e.name,
          );
      } else if (e.off !== undefined)
        throw new DocError(
          `ledger "${view}" entry "${e.name}" has off but state "${e.state}"; drop off or set state "off"`,
          e.name,
        );
    }
  }
  for (const k of OPEN_SECTIONS) {
    const v = doc[k];
    if (v !== null && !(isObj(v) && isJson(v)))
      throw new DocError(`section ${k} must be null or a plain JSON object`);
  }
  return doc;
}
