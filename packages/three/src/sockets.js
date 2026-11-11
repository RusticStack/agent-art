// @ts-check
// Socket lookup for Agent Art assets. A socket is an empty node (muzzle, grip, hardpoint ...) whose glTF
// `extras.socket` holds its name; GLTFLoader copies that to `userData.socket`. The node itself is named exactly
// `<name>` in the smooth style and `socket_<name>` in the pixel style (or either, by the export's
// socket_prefix option; a socket whose exact name a part already has keeps `socket_<name>`, and repeated or mirrored
// sockets get `_l` / `_r` or `_2`, `_3`), so a game that asks for "muzzle" must not depend on which one the file used.
// A mirrored or repeated socket also carries the shared name in `extras.socket_group` (`hp_wing_l` and `hp_wing_r`
// are both in the group `hp_wing`), so a game can ask for the pair by the name the author used.

/**
 * The socket nodes under `root`: the nodes the export marked (`userData.socket`), and, for files written before
 * the mark existed, empty nodes (no mesh) named `socket_<name>`. A mesh called `socket_sight` is a part, not a socket.
 * `group` is the shared name (`userData.socket_group`, else the socket name itself).
 * @param {import('three').Object3D} root
 * @returns {{ key: string, group: string, node: import('three').Object3D }[]}
 */
function socketNodes(root) {
  /** @type {{ key: string, group: string, node: import('three').Object3D }[]} */
  const out = [];
  root.traverse((o) => {
    const s = o.userData?.socket;
    const g = o.userData?.socket_group;
    if (s !== undefined && s !== null) out.push({ key: String(s), group: g !== undefined && g !== null ? String(g) : String(s), node: o });
    else if (o.name.startsWith('socket_') && !(/** @type {any} */ (o).isMesh || /** @type {any} */ (o).geometry)) out.push({ key: o.name.slice(7), group: o.name.slice(7), node: o });
  });
  return out;
}

/** @param {string} n */
const sideRank = (n) => (/_l$/.test(n) ? 0 : /_r$/.test(n) ? 1 : 2);
/**
 * Deterministic order inside a group: `_l` first, `_r` second, the rest after; then by node name.
 * @param {{ node: import('three').Object3D }} a
 * @param {{ node: import('three').Object3D }} b
 */
const byGroupOrder = (a, b) => sideRank(a.node.name) - sideRank(b.node.name) || (a.node.name < b.node.name ? -1 : a.node.name > b.node.name ? 1 : 0);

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
export function findSocket(root, name) {
  const list = socketNodes(root), want = String(name);
  const exact = list.find((s) => s.node.name === want);
  if (exact) return exact.node;
  const key = want.replace(/^socket_/, '');
  const same = list.filter((s) => s.key === key || s.group === key).sort(byGroupOrder);
  if (same.length) return same[0].node;
  return list.find((s) => s.node.name === key || s.node.name === `socket_${key}`)?.node ?? null;
}

/**
 * Every node of the socket group `name` (`"hp_wing"` gives `hp_wing_l` then `hp_wing_r`), in the order `findSocket`
 * picks from: `_l` before `_r`, then by node name. A plain socket gives a list of one; an unknown name gives [].
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name the group, or one socket's name
 * @returns {import('three').Object3D[]}
 */
export function findSockets(root, name) {
  const list = socketNodes(root), key = String(name).replace(/^socket_/, '');
  const group = list.filter((s) => s.key === key || s.group === key).sort(byGroupOrder).map((s) => s.node);
  if (group.length) return group;
  const one = findSocket(root, name);
  return one ? [one] : [];
}

/**
 * Every socket under `root` as `{ name, group, node }`: `name` is the node's name without any `socket_` prefix, so
 * repeated or mirrored sockets (`engine_l`, `engine_r`) are told apart; `group` is the shared name
 * (`extras.socket_group`, e.g. `engine`), the same as the socket's own name when it is not part of a group.
 * @param {import('three').Object3D} root
 * @returns {{ name: string, group: string, node: import('three').Object3D }[]}
 */
export function listSockets(root) {
  return socketNodes(root).map((s) => ({ name: s.node.name.startsWith('socket_') ? s.node.name.slice(7) : s.node.name || s.key, group: s.group, node: s.node }));
}
