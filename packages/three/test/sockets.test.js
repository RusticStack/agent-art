// findSocket / listSockets: a socket is found by its name with or without "socket_", whether the file names the
// node exactly (smooth style) or with the prefix (pixel style), through extras.socket (userData.socket).
import { describe, expect, it } from 'vitest';
import { Group, Object3D } from 'three';
import { findSocket, listSockets } from '../src/sockets.js';

/** @param {string} name @param {unknown} [socket] */
const node = (name, socket) => { const o = new Object3D(); o.name = name; if (socket !== undefined) o.userData.socket = socket; return o; };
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

describe('listSockets', () => {
  it('lists both forms by their bare names', () => {
    const s = scene(node('muzzle', 'muzzle'), node('socket_grip_r', 'grip_r'), node('socket_sight'), node('body'));
    expect(listSockets(s).map((x) => x.name).sort()).toEqual(['grip_r', 'muzzle', 'sight']);
  });
});
