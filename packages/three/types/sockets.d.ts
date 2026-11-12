/**
 * Find the socket called `name` (`"muzzle"` or `"socket_muzzle"`) under `root`; null when the file has none.
 * A socket node with exactly that node name wins; otherwise the socket whose name matches without the `socket_`
 * prefix (a file with both `muzzle` and `socket_muzzle` gives each its own node). Only socket nodes count: a part
 * that happens to be called `muzzle` is not one. The shared name of a mirrored or repeated group (`hp_wing` for
 * `hp_wing_l` and `hp_wing_r`) finds the first node of that group (`_l` before `_r`, then by name); use
 * `findSockets` for all of them.
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name
 * @returns {import('three').Object3D | null}
 */
export function findSocket(root: import("three").Object3D, name: string): import("three").Object3D | null;
/**
 * Every node of the socket group `name` (`"hp_wing"` gives `hp_wing_l` then `hp_wing_r`), in the order `findSocket`
 * picks from: `_l` before `_r`, then by node name. A plain socket gives a list of one; an unknown name gives [].
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name the group, or one socket's name
 * @returns {import('three').Object3D[]}
 */
export function findSockets(root: import("three").Object3D, name: string): import("three").Object3D[];
/**
 * Every socket under `root` as `{ name, group, node }`: `name` is the node's name without any `socket_` prefix, so
 * repeated or mirrored sockets (`engine_l`, `engine_r`) are told apart; `group` is the shared name
 * (`extras.socket_group`, e.g. `engine`), the same as the socket's own name when it is not part of a group.
 * @param {import('three').Object3D} root
 * @returns {{ name: string, group: string, node: import('three').Object3D }[]}
 */
export function listSockets(root: import("three").Object3D): {
    name: string;
    group: string;
    node: import("three").Object3D;
}[];
