// Saving and loading through the base Store interface (keys, never paths).
import type { Store } from "../../base/store.js";
import { DocError, FORMAT, FORMAT_VERSION } from "./types.ts";
import type { AssetDoc } from "./types.ts";
import { checkId, validate } from "./validate.ts";

/** Store key of an asset document. */
export const docKey = (name: string): string =>
  `assets3d/${checkId(name, "asset")}.json`;

/** The stored form: the document itself as JSON, readable by an agent. */
export function saveDoc(store: Store, doc: AssetDoc): string {
  validate(doc);
  const key = docKey(doc.name);
  store.writeJSON(key, doc);
  return key;
}

export function loadDoc(store: Store, name: string): AssetDoc {
  const key = docKey(name);
  const raw = store.readJSON(key) as AssetDoc | null;
  if (raw === null)
    throw new DocError(
      `no asset "${name}" in the store; list assets to see the names`,
      name,
    );
  if (raw?.format === FORMAT && raw.version !== FORMAT_VERSION)
    throw new DocError(
      `asset "${name}" was saved in format version ${raw.version}; this build reads version ${FORMAT_VERSION} only and has no migration yet`,
      name,
    );
  return validate(raw);
}

/** Names of the stored asset documents. */
export function listDocs(store: Store): string[] {
  return store
    .list("assets3d/")
    .filter((k) => k.endsWith(".json"))
    .map((k) => k.slice("assets3d/".length, -".json".length));
}
