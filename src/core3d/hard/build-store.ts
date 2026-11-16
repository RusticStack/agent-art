// The hard-surface build's disk cache: what a statement gave (its refusals, notes, names and
// reply lines) and, for the parts a later build needs (the model, the parts a union takes, the
// parts finished before a union), the part itself as the library's bytes, so a new process
// rebuilding an unchanged document reads the model instead of building it.
//
// Folder: <home>/cache/hard-build, home from the argument, else AGENT_ART_HOME, else
// ~/.agent-art. One file per statement key: `<key>.meta.bin` (always) and `<key>.part.bin` (the
// part, when kept). Keys hash the statement, its inputs' keys and BUILD_STORE_VERSION, which
// holds a hash of the build's own source files, so other code never reads them. The folder is kept under its limit (default
// BUILD_STORE_LIMIT): the files used longest ago go first. A file that cannot be read is a miss.

import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PackedPart } from "../kernel/exact/part.ts";
import { readStore, trimStore, writeStore } from "../surface/store.ts";
import type { FinishReport } from "./finish.ts";

/**
 * Changes whenever what a statement's result holds, how it is keyed, or the code that builds it
 * changes. The last part is a hash of every source file the build reaches by import (from
 * `build.ts`) and of `package.json` (its library versions): a merge that changes how a statement
 * builds gives new keys by itself, with no stamp to remember. Records of other code are simply
 * not matched (nothing is deleted; the folder's limit trims the oldest used files as before).
 */
// 2: a finish refuses a result with a loose vertex (parts finished before that may carry one)
// 3: keys hold the traced outlines, pictures and other statements' faces a statement reads;
//    a union keeps its bodies separate (records of joined unions are not read)
// 4: the code hash
export const BUILD_STORE_VERSION = `hard-build-4/${toolVersion()}/${codeStamp(
  new URL("./build.ts", import.meta.url),
  [new URL("../../../package.json", import.meta.url)],
)}`;

/** The folder is kept under this many bytes (the oldest used files go first). */
export const BUILD_STORE_LIMIT = 4 * 1024 ** 3;

function toolVersion(): string {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(
        new URL("../../../package.json", import.meta.url),
        "utf8",
      ),
    ) as { version?: string };
    return pkg.version ?? "0";
  } catch {
    return "0";
  }
}

/**
 * A short hash of a source file and every file it reaches by relative import (static, dynamic
 * with a literal path, re-exports), in a fixed order, plus the `extra` files. A file that cannot
 * be read counts as its path alone. 16 hex characters.
 */
export function codeStamp(entry: URL, extra: URL[] = []): string {
  const h = createHash("sha256");
  const seen = new Set<string>();
  const IMPORT_RE =
    /(?:\bfrom\s+|\bimport\s*\(?\s*|\bexport\s+\*\s+from\s+)["'](\.{1,2}\/[^"']+)["']/g;
  const root = path.dirname(fileURLToPath(entry));
  const queue = [entry];
  const files: { key: string; text: string }[] = [];
  while (queue.length) {
    const u = queue.shift()!;
    const p = fileURLToPath(u);
    if (seen.has(p)) continue;
    seen.add(p);
    let text: string;
    try {
      text = fs.readFileSync(p, "utf8");
    } catch {
      files.push({ key: path.relative(root, p), text: "" });
      continue;
    }
    files.push({ key: path.relative(root, p), text });
    for (const m of text.matchAll(IMPORT_RE)) queue.push(new URL(m[1]!, u));
  }
  for (const u of extra) {
    let text = "";
    try {
      text = fs.readFileSync(u, "utf8");
    } catch {
      // missing: its name alone
    }
    files.push({ key: `extra:${path.basename(fileURLToPath(u))}`, text });
  }
  files.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const f of files) {
    h.update(f.key.replace(/\\/g, "/"));
    h.update("\0");
    h.update(f.text.replace(/\r\n/g, "\n"));
    h.update("\0");
  }
  return h.digest("hex").slice(0, 16);
}

/** <home>/cache/hard-build: home from the argument, else AGENT_ART_HOME, else ~/.agent-art. */
export function buildStoreDir(home?: string): string {
  const h =
    home ?? process.env.AGENT_ART_HOME ?? path.join(os.homedir(), ".agent-art");
  return path.join(h, "cache", "hard-build");
}

/** What a statement gave, without its part. */
export interface StoredMeta {
  version: string;
  id: string;
  kind: string;
  /** The statement has a result (false: refused with nothing to pass on). */
  hasValue: boolean;
  /** Its result is its first input's, passed through (a refused change). */
  pass: boolean;
  owned: boolean;
  names: string[];
  /** The part's face names (for the unseen check). */
  partNames: string[];
  /** The part's reply lines (union warnings and the like). */
  lines: string[];
  refusals: unknown[];
  notes: string[];
  ms: number;
  finish?: FinishReport;
  /** A `<key>.part.bin` was written. */
  part: boolean;
}

export class BuildStore {
  readonly dir: string;
  readonly limit: number;
  /** Bytes and files written, files read, in this store's life. */
  written = 0;
  writtenFiles = 0;
  readFiles = 0;

  constructor(dir: string = buildStoreDir(), limit = BUILD_STORE_LIMIT) {
    this.dir = dir;
    this.limit = limit;
  }

  private file(key: string, what: "meta" | "part"): string {
    return path.join(this.dir, `${key}.${what}.bin`);
  }

  /** The statement's record, or null (missing, unreadable, another version, its part gone). */
  meta(key: string): StoredMeta | null {
    const m = readStore<StoredMeta>(this.file(key, "meta"));
    if (!m || m.version !== BUILD_STORE_VERSION) return null;
    if (m.part && !fs.existsSync(this.file(key, "part"))) return null;
    this.readFiles++;
    return m;
  }

  part(key: string): PackedPart | null {
    const p = readStore<PackedPart>(this.file(key, "part"));
    if (p) this.readFiles++;
    return p;
  }

  has(key: string): boolean {
    return fs.existsSync(this.file(key, "meta"));
  }

  put(key: string, meta: StoredMeta, part?: PackedPart): void {
    if (part) {
      this.written += writeStore(this.file(key, "part"), part);
      this.writtenFiles++;
    }
    this.written += writeStore(this.file(key, "meta"), meta);
    this.writtenFiles++;
  }

  trim(): number {
    return trimStore(this.dir, this.limit);
  }
}
