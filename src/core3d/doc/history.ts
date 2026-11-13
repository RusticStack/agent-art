// Undo history: every edit is one entry holding the document after it and its change record.
import { DocError } from "./types.ts";
import type { AssetDoc, Change, EditResult } from "./types.ts";

export interface HistoryEntry {
  doc: AssetDoc;
  change: Change;
}

/** Entries in order; `at` is the entry the current document comes from. */
export interface History {
  entries: HistoryEntry[];
  at: number;
}

/** A history whose first entry is the created document. */
export function startHistory(first: EditResult): History {
  return { entries: [{ doc: first.doc, change: first.change }], at: 0 };
}

export const current = (h: History): AssetDoc => h.entries[h.at]!.doc;

/** Record an edit. Entries after the current one (undone edits) are dropped. */
export function record(h: History, r: EditResult): History {
  return {
    entries: [
      ...h.entries.slice(0, h.at + 1),
      { doc: r.doc, change: r.change },
    ],
    at: h.at + 1,
  };
}

export function undo(h: History, steps = 1): History {
  if (h.at - steps < 0)
    throw new DocError(
      `cannot undo ${steps}: only ${h.at} edit${h.at === 1 ? "" : "s"} to undo`,
    );
  return { entries: h.entries, at: h.at - steps };
}

export function redo(h: History, steps = 1): History {
  const left = h.entries.length - 1 - h.at;
  if (steps > left)
    throw new DocError(
      `cannot redo ${steps}: only ${left} undone edit${left === 1 ? "" : "s"}`,
    );
  return { entries: h.entries, at: h.at + steps };
}

/** Short lines, newest last; `>` marks the current entry, undone entries are marked. */
export function historyLines(h: History, last = 20): string[] {
  const from = Math.max(0, h.entries.length - last);
  const out: string[] = [];
  if (from > 0) out.push(`(${from} older)`);
  for (let i = from; i < h.entries.length; i++)
    out.push(
      `${i === h.at ? ">" : " "} ${i} ${h.entries[i]!.change.text}${i > h.at ? " (undone)" : ""}`,
    );
  return out;
}
