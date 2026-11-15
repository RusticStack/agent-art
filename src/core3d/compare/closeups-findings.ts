// The findings file of the close-up sheets: one entry per sheet under five heads, written empty by
// `closeups` and filled by the agent that looks at each sheet; `closeupsCheck` refuses a file with
// an unfilled sheet and counts what was found per head, per sheet kind and per stated kind.
import fs from "node:fs";

/** The five heads every sheet is judged under. */
export const HEADS = ["shape", "edges", "missing", "extra", "surface"] as const;
export type Head = (typeof HEADS)[number];

/** What each head asks, as the file states it for the reader. */
export const HEAD_TEXT: Record<Head, string> = {
  shape: "outline, size and form of the parts against the picture",
  edges:
    "hard folds, chamfers, rounds: crisp where the picture is crisp, rounded where it is rounded",
  missing:
    "parts or small hardware the picture has and the model lacks (count them)",
  extra:
    "parts the model has and the picture does not, or a part in the wrong place",
  surface: "colour, material, markings, relief",
};

/** Answers that count as looked at with nothing to report. */
const NOTHING = /^(nothing seen|agrees|none|n\/?a: background)\.?$/i;

export type FindingEntry = {
  view: string;
  /** "tile r0c1", "part hull (+x copy)", "extra lamp". */
  sheet: string;
  kind: "tile" | "part" | "extra";
  file: string;
  /** Places in this view are not measured (the model sits off the picture): judge shapes only. */
  placesNotMeasured?: boolean;
  /** Optional tags of the kinds of difference seen ("separate pieces", "hard fold"...). */
  kinds?: string[];
} & Record<Head, string>;

export type FindingsFile = {
  asset: string;
  heads: Record<Head, string>;
  howto: string;
  sheets: FindingEntry[];
};

export function emptyFindings(
  asset: string,
  sheets: Omit<FindingEntry, Head>[],
): FindingsFile {
  return {
    asset,
    heads: HEAD_TEXT,
    howto:
      'Open each sheet\'s file and fill every head with what you see (picture against model), or "nothing seen" / "agrees". Then run closeupsCheck on this file.',
    sheets: sheets.map((s) => ({
      ...s,
      shape: "",
      edges: "",
      missing: "",
      extra: "",
      surface: "",
    })),
  };
}

export type FindingsCount = {
  sheets: number;
  /** Sheets with a finding (text other than "nothing seen" / "agrees") under each head. */
  perHead: Record<Head, number>;
  /** Sheets with any finding, per sheet kind. */
  perSheetKind: Record<"tile" | "part" | "extra", number>;
  /** Sheets per stated kind of difference (`kinds` tags). */
  perKind: Record<string, number>;
  lines: string[];
};

export class FindingsError extends Error {}

/**
 * Checks a findings file (a path or the object): every sheet must have text under every head.
 * Refuses (throws) naming the first unfilled sheets and heads; else counts the findings.
 */
export function closeupsCheck(findings: string | FindingsFile): FindingsCount {
  const f: FindingsFile =
    typeof findings === "string"
      ? (JSON.parse(fs.readFileSync(findings, "utf8")) as FindingsFile)
      : findings;
  if (!f || !Array.isArray(f.sheets))
    throw new FindingsError(
      "closeups check: this is not a findings file (no sheets list). Try: the findings.json closeups wrote",
    );
  const open: string[] = [];
  let unfilled = 0;
  for (const s of f.sheets) {
    const miss = HEADS.filter((h) => typeof s[h] !== "string" || !s[h].trim());
    if (miss.length) {
      unfilled++;
      if (open.length < 6)
        open.push(`${s.view} ${s.sheet} (${miss.join(", ")}): ${s.file}`);
    }
  }
  if (unfilled)
    throw new FindingsError(
      `closeups check: ${unfilled} of ${f.sheets.length} sheets are not filled; first: ${open.join("; ")}. Try: open each sheet and write what you see under every head, or "nothing seen" / "agrees"`,
    );
  const perHead = Object.fromEntries(HEADS.map((h) => [h, 0])) as Record<
    Head,
    number
  >;
  const perSheetKind = { tile: 0, part: 0, extra: 0 };
  const perKind: Record<string, number> = {};
  for (const s of f.sheets) {
    let any = false;
    for (const h of HEADS)
      if (!NOTHING.test(s[h].trim())) ((perHead[h] += 1), (any = true));
    if (any) perSheetKind[s.kind] = (perSheetKind[s.kind] ?? 0) + 1;
    for (const k of s.kinds ?? []) perKind[k] = (perKind[k] ?? 0) + 1;
  }
  const lines = [
    `closeups check: ${f.sheets.length} sheets filled; findings per head: ${HEADS.map((h) => `${h} ${perHead[h]}`).join(", ")}; sheets with a finding: ${perSheetKind.tile} tiles, ${perSheetKind.part} parts, ${perSheetKind.extra} extra`,
  ];
  const kinds = Object.entries(perKind).sort((a, b) => b[1] - a[1]);
  if (kinds.length)
    lines.push(`kinds: ${kinds.map(([k, n]) => `${k} ${n}`).join(", ")}`);
  return { sheets: f.sheets.length, perHead, perSheetKind, perKind, lines };
}
