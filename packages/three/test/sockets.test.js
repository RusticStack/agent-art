// findSocket / listSockets: a socket is found by its name with or without "socket_", whether the file names the
// node exactly (smooth style) or with the prefix (pixel style), through extras.socket (userData.socket).
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, Object3D } from 'three';
import { findSocket, listSockets } from '../src/sockets.js';

/** @param {string} name @param {unknown} [socket] */
const node = (name, socket) => { const o = new Object3D(); o.name = name; if (socket !== undefined) o.userData.socket = socket; return o; };
const mesh = (name) => { const m = new Mesh(new BoxGeometry()); m.name = name; return m; };
const scene = (...kids) => { const g = new Group(); g.add(...kids); return g; };

describe('findSocket', () => {
  it('finds an exact-named socket by "muzzle" and by "socket_muzzle"', () => {
    const s = scene(node('body'), node('muzzle', 'muzzle'));
    expect(findSocket(s, 'muzzle')?.name).toBe('muzzle');
    expect(findSocket(s, 'socket_muzzle')?.name).toBe('muzzle');
  });
  it('finds a prefixed socket by either name, with or without extras', () => {
    const s = scene(node('body'), node('socket_muzzle', 'muzzle'));
    expect(findSocket(s, 'muzzle')?.name).toBe('socket_muzzle');
    expect(findSocket(s, 'socket_muzzle')?.name).toBe('socket_muzzle');
    const bare = scene(node('socket_muzzle'));
    expect(findSocket(bare, 'muzzle')?.name).toBe('socket_muzzle');
  });
  it('does not take a part that happens to be called like the socket for one', () => {
    expect(findSocket(scene(node('muzzle')), 'muzzle')).toBeNull();
  });
  it('finds nested sockets and answers null for an unknown one', () => {
    const parent = node('barrel'); parent.add(node('muzzle', 'muzzle'));
    expect(findSocket(scene(parent), 'muzzle')?.parent?.name).toBe('barrel');
    expect(findSocket(scene(parent), 'sight')).toBeNull();
  });
});

describe('findSocket: exact node name first, only real sockets', () => {
  it('a file with both muzzle and socket_muzzle gives each its own node', () => {
    const a = node('muzzle', 'muzzle'), b = node('socket_muzzle', 'muzzle');
    const s = scene(b, a);
    expect(findSocket(s, 'muzzle')).toBe(a);
    expect(findSocket(s, 'socket_muzzle')).toBe(b);
  });
  it('a mesh named socket_sight is a part, not a socket (also in the list)', () => {
    const s = scene(mesh('socket_sight'), node('socket_grip'));
    expect(findSocket(s, 'sight')).toBeNull();
    expect(findSocket(s, 'socket_sight')).toBeNull();
    expect(listSockets(s).map((x) => x.name)).toEqual(['grip']);
  });
  it('a socket whose name a part has is found by its bare name through the prefixed node', () => {
    const part = mesh('stock'), sock = node('socket_stock', 'stock');
    const s = scene(part, sock);
    expect(findSocket(s, 'stock')).toBe(sock);
    expect(findSocket(s, 'socket_stock')).toBe(sock);
  });
  it('mirrored sockets keep their own names (the key is shared)', () => {
    const l = node('plume_l', 'plume'), r = node('plume_r', 'plume');
    const s = scene(l, r);
    expect(findSocket(s, 'plume_l')).toBe(l);
    expect(findSocket(s, 'plume_r')).toBe(r);
    expect(findSocket(s, 'plume')).toBe(l);
    expect(listSockets(s).map((x) => x.name)).toEqual(['plume_l', 'plume_r']);
  });
});

describe('listSockets', () => {
  it('lists both forms by their bare names', () => {
    const s = scene(node('muzzle', 'muzzle'), node('socket_grip_r', 'grip_r'), node('socket_sight'), node('body'));
    expect(listSockets(s).map((x) => x.name).sort()).toEqual(['grip_r', 'muzzle', 'sight']);
  });
});
