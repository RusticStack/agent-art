// The hard-surface build's disk cache: what a statement gave (its refusals, notes, names and
// reply lines) and, for the parts a later build needs (the model, the parts a union takes, the
// parts finished before a union), the part itself as the library's bytes, so a new process
// rebuilding an unchanged document reads the model instead of building it.
//
// Folder: <home>/cache/hard-build, home from the argument, else AGENT_ART_HOME, else
// ~/.agent-art. One file per statement key: `<key>.meta.bin` (always) and `<key>.part.bin` (the
// part, when kept). Keys hash the statement, its inputs' keys and BUILD_STORE_VERSION, so another
// version of the tools never reads them. The folder is kept under its limit (default
// BUILD_STORE_LIMIT): the files used longest ago go first. A file that cannot be read is a miss.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PackedPart } from "../kernel/exact/part.ts";
import { readStore, trimStore, writeStore } from "../surface/store.ts";
import type { FinishReport } from "./finish.ts";

/** Changes whenever what a statement's result holds or how it is keyed changes. */
// 2: a finish refuses a result with a loose vertex (parts finished before that may carry one)
// 3: keys hold the traced outlines, pictures and other statements' faces a statement reads;
//    a union keeps its bodies separate (records of joined unions are not read)
export const BUILD_STORE_VERSION = `hard-build-3/${toolVersion()}`;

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
