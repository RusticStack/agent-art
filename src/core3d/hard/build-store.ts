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
import {
  decodeRecord,
  plainRecord,
  readStore,
  trimStore,
  writeStore,
} from "../surface/store.ts";
import type { FinishReport } from "./finish.ts";

/**
 * Changes whenever what a statement's result holds, how it is keyed, or the code that builds it
 * changes. The last part is a hash of every source file the build reaches by import (from
 * `build.ts`) but the files that only store or list documents (STAMP_SKIP), and of the versions
 * of the libraries the backends load (from `package.json`): a merge that changes how a statement
 * builds gives new keys by itself, with no stamp to remember. Records of other code are not
 * matched; when a new version first writes, records of other versions not used for
 * PRUNE_IDLE_MS are deleted (BuildStore.prune).
 */
// 2: a finish refuses a result with a loose vertex (parts finished before that may carry one)
// 3: keys hold the traced outlines, pictures and other statements' faces a statement reads;
//    a union keeps its bodies separate (records of joined unions are not read)
// 4: the code hash

/**
 * Files the build reaches that cannot change a statement's result: document saving, undo history
 * and listings, and the stores' own file code (a record says how it is packed; the record's
 * shape is the number at the head of BUILD_STORE_VERSION). Paths from `hard/`.
 */
export const STAMP_SKIP = [
  "build-store.ts",
  "../surface/store.ts",
  "../doc/store.ts",
  "../doc/history.ts",
  "../doc/summary.ts",
  "../../base/store.js",
];

/** The libraries whose versions key the store (the backends load them). */
const STAMP_LIBRARIES = [
  "replicad",
  "replicad-opencascadejs",
  "manifold-3d",
  "meshoptimizer",
];

/** The build's code stamp: `build.ts` and what it imports but STAMP_SKIP, and the library versions. */
export function buildStamp(): string {
  const here = new URL("./build.ts", import.meta.url);
  return codeStamp(
    here,
    [libraryVersions()],
    STAMP_SKIP.map((p) => new URL(p, here)),
  );
}

/** `{ key, text }` of the library versions in `package.json` (all sections), as the stamp reads them. */
export function libraryVersions(): { key: string; text: string } {
  let pkg: Record<string, Record<string, string> | undefined> = {};
  try {
    pkg = JSON.parse(
      fs.readFileSync(
        new URL("../../../package.json", import.meta.url),
        "utf8",
      ),
    );
  } catch {
    // missing: no versions
  }
  const v = STAMP_LIBRARIES.map((n) => [
    n,
    pkg.dependencies?.[n] ??
      pkg.optionalDependencies?.[n] ??
      pkg.peerDependencies?.[n] ??
      pkg.devDependencies?.[n] ??
      null,
  ]);
  return { key: "libraries", text: JSON.stringify(v) };
}

/** Records of another version unused this long are deleted when a new version first writes. */
export const PRUNE_IDLE_MS = 60 * 60 * 1000;

// (after the lists it reads)
export const BUILD_STORE_VERSION = `hard-build-4/${toolVersion()}/${buildStamp()}`;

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
export function codeStamp(
  entry: URL,
  extra: (URL | { key: string; text: string })[] = [],
  skip: URL[] = [],
): string {
  const h = createHash("sha256");
  const seen = new Set<string>(skip.map((u) => fileURLToPath(u)));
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
    if (!(u instanceof URL)) {
      files.push({ key: `extra:${u.key}`, text: u.text });
      continue;
    }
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

  private pruned = false;
  /** Records deleted by `prune` in this store's life. */
  prunedFiles = 0;

  /**
   * Deletes the records of other versions (and parts without a record) not used for `idleMs`,
   * once per version: the folder's `version` file names the version that last pruned. A record
   * that does not read is another version's. Returns the files deleted.
   */
  prune(idleMs = PRUNE_IDLE_MS, version = BUILD_STORE_VERSION): number {
    const mark = path.join(this.dir, "version");
    try {
      if (fs.readFileSync(mark, "utf8") === version) return 0;
    } catch {
      // no mark yet
    }
    if (!fs.existsSync(this.dir)) return 0;
    const old = Date.now() - idleMs;
    const names = fs.readdirSync(this.dir);
    const live = new Set<string>();
    let n = 0;
    const drop = (f: string) => {
      try {
        fs.rmSync(path.join(this.dir, f), { force: true });
        n++;
      } catch {
        // another process has it open: left for next time
      }
    };
    const idle = (f: string) => {
      try {
        return fs.statSync(path.join(this.dir, f)).mtimeMs < old;
      } catch {
        return false;
      }
    };
    for (const f of names) {
      if (!f.endsWith(".meta.bin")) continue;
      const key = f.slice(0, -".meta.bin".length);
      let v: string | undefined;
      try {
        // read without marking it used
        const m = decodeRecord<{ version?: string }>(
          plainRecord(fs.readFileSync(path.join(this.dir, f))),
        );
        v = m.version;
      } catch {
        v = undefined;
      }
      if (v === version || !idle(f)) {
        live.add(key);
        continue;
      }
      drop(f);
    }
    for (const f of names)
      if (
        f.endsWith(".part.bin") &&
        !live.has(f.slice(0, -".part.bin".length)) &&
        idle(f)
      )
        drop(f);
    try {
      fs.writeFileSync(mark, version);
    } catch {
      // a read-only folder: pruned again next time
    }
    this.prunedFiles += n;
    return n;
  }

  put(key: string, meta: StoredMeta, part?: PackedPart): void {
    if (!this.pruned) {
      this.pruned = true;
      this.prune();
    }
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
