// T2 (F2): an fx part bound to a model socket by name: {type:"fx", kind, socket:"muzzle"}. The part is built at the
// socket (its at, and its dir unless the part gives one), and the glb fx marker keeps the socket name, so the runtime's
// createFXFromModel mounts the live effect on that socket node (it follows the socket when the socket moves).
/** -> def with every socket-bound fx part placed at its socket (def unchanged when no part names a socket). */
export function bindFxSockets(def) {
  if (!Array.isArray(def.parts) || !def.parts.some((p) => p && p.type === 'fx' && p.socket !== undefined)) return def;
  const S = def.sockets && typeof def.sockets === 'object' ? def.sockets : {};
  const parts = def.parts.map((p) => {
    if (!p || p.type !== 'fx' || p.socket === undefined) return p;
    if (typeof p.socket !== 'string' || !p.socket) throw new Error('fx socket must be a socket name (a key of the model\'s sockets)');
    const s = S[p.socket];
    if (!s) throw new Error(`fx socket "${p.socket}" is not a socket of this model (sockets: ${Object.keys(S).join(', ') || 'none'}); add sockets:{${p.socket}:{at:[x,y,z], dir?:[x,y,z]}} or fix the name`);
    const at = Array.isArray(s) ? s : s.at;
    if (!Array.isArray(at) || at.length !== 3) throw new Error(`socket "${p.socket}" has no at:[x,y,z]`);
    return { ...p, at: p.at ?? at, ...(p.dir === undefined && Array.isArray(s.dir) ? { dir: s.dir } : {}) };
  });
  return { ...def, parts };
}
