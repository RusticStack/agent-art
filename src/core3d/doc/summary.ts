// Text forms of a document: a short summary and a full listing of one solid.
import { DocError, STAGES } from "./types.ts";
import type { AssetDoc, NameKind } from "./types.ts";

/** The summary stays under this many characters, whatever the document size. */
export const SUMMARY_LIMIT = 1200;

const cut = (items: string[], n: number): string =>
  items.length <= n
    ? items.join(", ")
    : `${items.slice(0, n).join(", ")} +${items.length - n} more`;

/** Declared names with the operation that made each. */
export function listNames(
  doc: AssetDoc,
  kind?: NameKind,
): Array<{ name: string; kind: NameKind; op: string }> {
  const out: Array<{ name: string; kind: NameKind; op: string }> = [];
  for (const o of doc.ops)
    for (const n of o.names)
      if (!kind || n.kind === kind)
        out.push({ name: `${o.id}:${n.role}`, kind: n.kind, op: o.id });
  return out;
}

/** Short text: solids with counts per stage, names, parts, joints, ledger state. */
export function summarize(doc: AssetDoc): string {
  const lines: string[] = [
    `${doc.name}: ${doc.ops.length} operations, ${doc.solids.length} solids, metres, Y up, faces +Z`,
  ];
  for (const s of doc.solids) {
    const ops = doc.ops.filter((o) => o.solid === s.name);
    const counts = STAGES.map(
      (st) => `${st} ${ops.filter((o) => o.stage === st).length}`,
    ).join(", ");
    lines.push(`solid ${s.name} (${s.kind}): ${counts}`);
  }
  const names = listNames(doc);
  if (names.length) {
    const kinds = ["region", "landmark", "edge", "socket"] as const;
    const per = kinds
      .map((k) => [k, names.filter((n) => n.kind === k)] as const)
      .filter(([, l]) => l.length)
      .map(
        ([k, l]) =>
          `${l.length} ${k}s (${cut(
            l.map((n) => n.name),
            3,
          )})`,
      );
    lines.push(`names: ${per.join("; ")}`);
  }
  if (doc.parts.length)
    lines.push(
      `parts: ${cut(
        doc.parts.map((p) => `${p.name}=${p.asset}`),
        6,
      )}`,
    );
  if (doc.joints.length)
    lines.push(
      `joints: ${cut(
        doc.joints.map((j) => `${j.name} ${j.kind} ${j.a}-${j.b}`),
        6,
      )}`,
    );
  const views = Object.entries(doc.ledger);
  if (views.length)
    lines.push(
      `ledger: ${cut(
        views.map(([v, l]) => {
          const c = (s: string) => l.filter((e) => e.state === s).length;
          return `${v} ${c("built")}/${l.length} built, ${c("off")} off`;
        }),
        6,
      )}`,
    );
  const open = (["frozen", "surface", "rig", "references"] as const).filter(
    (k) => doc[k] !== null,
  );
  if (open.length) lines.push(`sections: ${open.join(", ")}`);
  lines.push(`next: list one solid's operations for ids and params`);
  let text = lines.join("\n");
  if (text.length > SUMMARY_LIMIT)
    text = `${text.slice(0, SUMMARY_LIMIT - 12)}\n(truncated)`;
  return text;
}

/** Every operation of one solid, one line each: id kind stage <- inputs params. */
export function listSolid(doc: AssetDoc, solid: string): string {
  const s = doc.solids.find((x) => x.name === solid);
  if (!s)
    throw new DocError(
      `no solid "${solid}"; solids: ${doc.solids.map((x) => x.name).join(", ")}`,
      solid,
    );
  const ops = doc.ops.filter((o) => o.solid === solid);
  return [
    `solid ${solid} (${s.kind}), ${ops.length} operations:`,
    ...ops.map(
      (o) =>
        `${o.id} ${o.kind} ${o.stage}${o.inputs.length ? ` <- ${o.inputs.join(", ")}` : ""} ${JSON.stringify(o.params)}${o.names.length ? ` names ${o.names.map((n) => n.role).join(", ")}` : ""}`,
    ),
  ].join("\n");
}
