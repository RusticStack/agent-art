// @ts-check
// Socket lookup for Agent Art assets. A socket is an empty node (muzzle, grip, hardpoint ...) whose glTF
// `extras.socket` holds its name; GLTFLoader copies that to `userData.socket`. The node itself is named exactly
// `<name>` in the smooth style and `socket_<name>` in the pixel style (or either, by the export's
// socket_prefix option), so a game that asks for "muzzle" must not depend on which one the file used.

/**
 * Find the socket called `name` (`"muzzle"` or `"socket_muzzle"`) under `root`; null when the file has none.
 * Matches `userData.socket` first (the file's own statement), then a node named `socket_<name>`.
 * @param {import('three').Object3D} root usually `asset.scene`
 * @param {string} name
 * @returns {import('three').Object3D | null}
 */
export function findSocket(root, name) {
  const key = String(name).replace(/^socket_/, '');
  /** @type {import('three').Object3D | null} */
  let byExtras = null;
  /** @type {import('three').Object3D | null} */
  let byName = null;
  root.traverse((o) => {
    const s = o.userData?.socket;
    if (!byExtras && s !== undefined && String(s) === key) byExtras = o;
    if (!byName && o.name === `socket_${key}`) byName = o;
  });
  return byExtras ?? byName;
}

/**
 * Every socket under `root` as `{ name, node }` (name without any `socket_` prefix).
 * @param {import('three').Object3D} root
 * @returns {{ name: string, node: import('three').Object3D }[]}
 */
export function listSockets(root) {
  /** @type {{ name: string, node: import('three').Object3D }[]} */
  const out = [];
  root.traverse((o) => {
    const s = o.userData?.socket;
    if (s !== undefined) out.push({ name: String(s), node: o });
    else if (o.name.startsWith('socket_')) out.push({ name: o.name.slice(7), node: o });
  });
  return out;
}
