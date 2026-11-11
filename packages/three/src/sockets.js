// @ts-check
// Socket lookup for Agent Art assets. A socket is an empty node (muzzle, grip, hardpoint ...) whose glTF
// `extras.socket` holds its name; GLTFLoader copies that to `userData.socket`. The node itself is named exactly
// `<name>` in the smooth style and `socket_<name>` in the pixel style (or either, by the export's
// socket_prefix option; a socket whose exact name a part already has keeps `socket_<name>`, and repeated or mirrored
// sockets get `_l` / `_r` or `_2`, `_3`), so a game that asks for "muzzle" must not depend on which one the file used.

/**
 * The socket nodes under `root`: the nodes the export marked (`userData.socket`), and, for files written before
 * the mark existed, empty nodes (no mesh) named `socket_<name>`. A mesh called `socket_sight` is a part, not a socket.
 * @param {import('three').Object3D} root
 * @returns {{ key: string, node: import('three').Object3D }[]}
 */
function socketNodes(root) {
  /** @type {{ key: string, node: import('three').Object3D }[]} */
  const out = [];
  root.traverse((o) => {
    const s = o.userData?.socket;
    if (s !== undefined && s !== null) out.push({ key: String(s), node: o });
    else if (o.name.startsWith('socket_') && !(/** @type {any} */ (o).isMesh || /** @type {any} */ (o).geometry)) out.push({ key: o.name.slice(7), node: o });
  });
  return out;
}

/**
 * Find the socket called `name` (`"muzzle"` or `"socket_muzzle"`) under `root`; null when the file has none.
 * A socket node with exactly that node name wins; otherwise the socket whose name matches without the `socket_`
 * prefix (a file with both `muzzle` and `socket_muzzle` gives each its own node). Only socket nodes count: a part
 * that happens to be called `muzzle` is not one.
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name
 * @returns {import('three').Object3D | null}
 */
export function findSocket(root, name) {
  const list = socketNodes(root), want = String(name);
  const exact = list.find((s) => s.node.name === want);
  if (exact) return exact.node;
  const key = want.replace(/^socket_/, '');
  return (list.find((s) => s.key === key) ?? list.find((s) => s.node.name === key || s.node.name === `socket_${key}`))?.node ?? null;
}

/**
 * Every socket under `root` as `{ name, node }`: `name` is the node's name without any `socket_` prefix, so repeated
 * or mirrored sockets (`engine_l`, `engine_r`) are told apart.
 * @param {import('three').Object3D} root
 * @returns {{ name: string, node: import('three').Object3D }[]}
 */
export function listSockets(root) {
  return socketNodes(root).map((s) => ({ name: s.node.name.startsWith('socket_') ? s.node.name.slice(7) : s.node.name || s.key, node: s.node }));
}
