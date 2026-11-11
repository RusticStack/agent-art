/**
 * Find the socket called `name` (`"muzzle"` or `"socket_muzzle"`) under `root`; null when the file has none.
 * Matches `userData.socket` first (the file's own statement), then a node named `socket_<name>`.
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name
 * @returns {import('three').Object3D | null}
 */
export function findSocket(root: import("three").Object3D, name: string): import("three").Object3D | null;
/**
 * Every socket under `root` as `{ name, node }` (name without any `socket_` prefix).
 * @param {import('three').Object3D} root
 * @returns {{ name: string, node: import('three').Object3D }[]}
 */
export function listSockets(root: import("three").Object3D): {
    name: string;
    node: import("three").Object3D;
}[];
