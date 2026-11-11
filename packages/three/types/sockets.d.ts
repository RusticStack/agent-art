/**
 * Find the socket called `name` (`"muzzle"` or `"socket_muzzle"`) under `root`; null when the file has none.
 * A socket node with exactly that node name wins; otherwise the socket whose name matches without the `socket_`
 * prefix (a file with both `muzzle` and `socket_muzzle` gives each its own node). Only socket nodes count: a part
 * that happens to be called `muzzle` is not one.
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name
 * @returns {import('three').Object3D | null}
 */
export function findSocket(root: import("three").Object3D, name: string): import("three").Object3D | null;
/**
 * Every socket under `root` as `{ name, node }`: `name` is the node's name without any `socket_` prefix, so repeated
 * or mirrored sockets (`engine_l`, `engine_r`) are told apart.
 * @param {import('three').Object3D} root
 * @returns {{ name: string, node: import('three').Object3D }[]}
 */
export function listSockets(root: import("three").Object3D): {
    name: string;
    node: import("three").Object3D;
}[];
