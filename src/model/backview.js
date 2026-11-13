// K3 (C8): a back view on any blueprint. views.back paths are drawn as seen from behind the model: u = -x (the
// viewer's right is the model's right side, -X), v = y up; depth [d0, d1] runs toward that viewer (-Z), so
// z = [-d1, -d0]. They are folded into the front view (x mirrored, points reversed so the winding stays, depth
// flipped) for every build; the sheet draws them in their own panel. A worn or carved figure path (on:) with no
// depth gets depth [0, 1] from behind (the back half of the piece).
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
// a point [u, v] or an arc {c, r, a0, a1} (degrees): x mirrored; a reversed arc runs from 180 - a1 to 180 - a0
const flipPt = (p, rev = true) => (Array.isArray(p) && p.length >= 2 ? [-Number(p[0]), ...p.slice(1)] : isObj(p) && Array.isArray(p.c) ? { ...p, c: [-Number(p.c[0]), Number(p.c[1])], a0: 180 - Number(rev ? p.a1 : p.a0), a1: 180 - Number(rev ? p.a0 : p.a1) } : p);
const flipLoop = (L) => (Array.isArray(L) ? L.map((p) => flipPt(p)).reverse() : L);

/** One back-view path -> the same path in front-view coordinates. */
export function backToFront(p) {
  if (!isObj(p)) return p;
  const q = { ...p };
  const closed = !(p.op === 'groove' && p.open === true) && p.op !== 'line';
  if (Array.isArray(p.pts)) q.pts = closed ? flipLoop(p.pts) : p.pts.map((x) => flipPt(x, false));
  if (Array.isArray(p.holes)) q.holes = p.holes.map(flipLoop);
  if (Array.isArray(p.round) && Array.isArray(p.pts) && closed) q.round = p.round.slice().reverse();
  if (Array.isArray(p.at) && p.at.length === 2) q.at = flipPt(p.at, false);
  if (Array.isArray(p.depth) && p.depth.length === 2) q.depth = [-Number(p.depth[1]), -Number(p.depth[0])];
  else if (p.depth === undefined && typeof p.on === 'string') q.depth = [-1, 0];
  return q;
}
const listOf = (body) => (Array.isArray(body) ? body : body?.paths);

/**
 * Raw blueprint -> {bp (views.back folded into views.front), back: the raw back paths, backIds}. A blueprint
 * without views.back comes back unchanged (same object).
 */
export function foldBack(bp) {
  if (!isObj(bp) || !isObj(bp.views) || bp.views.back === undefined) return { bp, back: null, backIds: null };
  const back = listOf(bp.views.back);
  if (!Array.isArray(back)) throw new Error('blueprint views.back must be {paths:[..]} (drawn as seen from behind: x of the drawing = -x of the model)');
  const front = listOf(bp.views.front) ?? [];
  const ids = new Set(front.map((p) => p?.id));
  for (const p of back) if (p && ids.has(p.id)) throw new Error(`blueprint views.back: id "${p.id}" is also a front-view path; the back view is folded into the front view, so give it its own id`);
  const { back: _b, ...rest } = bp.views;
  return { bp: { ...bp, views: { ...rest, front: { ...(isObj(bp.views.front) ? bp.views.front : {}), paths: [...front, ...back.map(backToFront)] } } }, back, backIds: new Set(back.map((p) => p?.id)) };
}

/** A joint marker's back:[u, y] (seen from behind) -> front:[-u, y] when front is not drawn. */
export function backMarker(j) {
  if (!isObj(j) || j.back === undefined || j.front !== undefined) return j;
  if (!Array.isArray(j.back) || j.back.length !== 2) throw new Error('a joint marker back must be [u, y] (metres, seen from behind: u = -x)');
  return { ...j, front: [-Number(j.back[0]), Number(j.back[1])] };
}
