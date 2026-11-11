// The convergence runner of the critique tests (test/critique3d.test.js): it drives every corpus model
// through the fix loop (critique -> apply the first command -> critique again) and collects every
// broken promise as a failure line (it does not assert, so a deliberately broken critique can be shown
// to fail: the mutation test). Per model:
//   - every round is scored, the score never drops, no state repeats, the fix text is its apply call
//   - the applied command's verified:{score_after, issues_after} is what the next critique shows
//     (recheckAll: every other command too, on a copy)
//   - DESIGN PRESERVED: every part's centre moves at most `move` x its size (default 0.25; floating
//     fixes may close a gap up to the part's size: 1), a part centred on x = 0 / z = 0 stays centred,
//     a part attached to its parent stays attached, no part is deleted and the part count changes only
//     by the unions the applied commands state
//   - the independent oracle (small plain models): a pass has no detached, overlapping or z-fighting
//     parts but those the critique keeps on purpose (info: seated rig joints, sockets, clips,
//     see-through cases, kit insides); a fail / needs_work names only defects the oracle also finds
//     (no false fails)
//   - the expected outcome (expect[name]): the final verdict, at most `rounds` rounds, at least `cmds`
//     verified commands applied
//   - THE RIG RULE: no applied command moves, resizes, retypes or joins a rig-bound part (it or an
//     ancestor a clip / pose / constraint / mechanism target, a socket target or carrier, a skeleton
//     node, an own pivot / joint; a bare parent is grouping), nor moves a static parent carrying one;
//     a looks-only edit of a rig-bound part says "looks only"; a command on an arrayed / mirrored
//     part says "all N copies"
//   - only a command holds a runnable call: advice, unverified and not-examined fixes (and `next`
//     when the first issue has no command) are words
//   - no issue of the same part and copy grows after an applied command (its depth / gap / area /
//     share up by more than 5% + a sampling slack)
import { runTool } from '../../src/mcp.js';
import { PART_DOCS, PART_COMMON } from '../../src/model3d.js';
import { ASSEMBLIES } from '../../src/kitparts.js';
import { oracle, partBoxes, touching } from './critique3d-oracle.js';
// (centre / sizeOf below take the oracle's {mn, mx} boxes)

const make = (e, name, parts, extra = {}) => e.run('model_create', { name, parts, unwrap: false, overwrite: true, ...extra });
const crit = (e, name, a = {}) => e.run('asset_critique', { name, style: 'smooth', ...a });
const bad = (r) => r.issues.filter((x) => x.severity === 'error' || x.severity === 'warning');
/** Every error / warning of a reply (shown or not): the progress counts. */
const badCount = (r) => Object.values(r.progress || {}).reduce((s, p) => s + p.issues, 0);
const centre = (b) => [0, 1, 2].map((k) => (b.mn[k] + b.mx[k]) / 2);
/** Rig-bound part names of a stored model (the rule of fixes.js rigBound, from the definition). */
// (a bare parent link is grouping: such a part is static unless something below articulates it)
const rigNames = (def) => {
  const s = new Set();
  const anim = JSON.stringify([def.clips ?? null, def.poses ?? null, def.constraints ?? null, def.mechanisms ?? def.mechanism ?? null]);
  const own = JSON.stringify([def.sockets ?? null, def.skeleton ?? null, def.skin ?? null]);
  const parts = (def.parts || []).filter((p) => p && p.name !== undefined);
  const byName = new Map(parts.map((p) => [String(p.name), p]));
  for (const p of parts) {
    const n = JSON.stringify(p.name);
    let bound = anim.includes(n) || own.includes(n) || !!p.bone || (p.pivot !== undefined && p.pivot !== null) || (p.joint !== undefined && p.joint !== null);
    for (let a = byName.get(String(p.parent)), k = 0; !bound && a && k < 64; a = byName.get(String(a.parent)), k++) bound = anim.includes(JSON.stringify(a.name));
    if (bound) s.add(String(p.name));
  }
  return s;
};
/** Parts whose move carries a rig-bound child (a static parent of a rig-bound part). */
const carriesRig = (def, rig) => {
  const s = new Set(), parts = (def.parts || []).filter((p) => p && p.name !== undefined);
  for (const p of parts) if (rig.has(String(p.name))) {
    const byName = new Map(parts.map((x) => [String(x.name), x]));
    for (let a = byName.get(String(p.parent)), k = 0; a && k < 64; a = byName.get(String(a.parent)), k++) s.add(String(a.name));
  }
  return s;
};
/** Fields a command may change on a rig-bound part (looks only). */
const RIG_SAFE = new Set(['bevel', 'caps', 'color', 'material', 'texture', 'emissive', 'smooth']);
const CALL = /art_model (update|remesh) \{/;
const MAG = { interpenetration: 'depth', floating: 'gap', z_fighting: 'area', sharp_edges: 'share', open_mesh: 'open_len' };
const issueKey = (x) => `${x.id}|${JSON.stringify(x.part ?? [...(x.parts || [])].map(String).sort())}|${JSON.stringify(x.copy ?? x.copies ?? null)}`;
const sizeOf = (b) => Math.max(...[0, 1, 2].map((k) => b.mx[k] - b.mn[k]));

/** relaxed JSON (bare keys) of the first art_model call in a fix text */
export function firstCall(text) {
  const m = text.match(/art_model (update) (\{.*)$/);
  if (!m) return null;
  let depth = 0, end = 0;
  for (let i = 0; i < m[2].length; i++) { if (m[2][i] === '{') depth++; else if (m[2][i] === '}' && --depth === 0) { end = i + 1; break; } }
  return { action: m[1], ...JSON.parse(m[2].slice(0, end).replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":')) };
}

/**
 * Drive every model of corpus ({name: parts | {parts, extra}}) on engine e. -> {fails: [lines], table:
 * [lines], observed: {name: {verdict, rounds, cmds, move}}, commands, passes}.
 */
export async function runCorpus(e, corpus, { expect = {}, recheckAll = false, maxRounds = 20, useOracle = true, only = null } = {}) {
  const call = async (op, a) => e.run(op, a);
  const getModel = (n) => e.models.get(n);
  const fails = [], table = [], observed = {};
  let commands = 0, passes = 0;
  for (const [name, m] of Object.entries(corpus)) {
    if (only && !only.includes(name)) continue;
    const fail = (msg) => fails.push(`${name}: ${msg}`);
    const parts = Array.isArray(m) ? m : m.parts, extra = Array.isArray(m) ? {} : m.extra || {};
    let r = null, rounds = 0, cmds = 0, prev = null, prevR = null;
    const scores = [], stated = new Set();
    try {
      make(e, name, parts, extra);
      const before = structuredClone(e.models.get(name));
      const seen = new Set([JSON.stringify(before.parts)]);
      for (;;) {
        r = crit(e, name);
        if (typeof r.score !== 'number') { fail(`round ${rounds}: not scored (${r.verdict})`); break; }
        if (scores.length && r.score < scores[scores.length - 1]) fail(`round ${rounds}: score ${r.score} < ${scores[scores.length - 1]}`);
        scores.push(r.score);
        // the applied command's promise: this critique is its re-check
        if (prev && (r.score !== prev.verified.score_after || badCount(r) !== prev.verified.issues_after)) fail(`round ${rounds}: verified ${JSON.stringify(prev.verified)} but the re-critique shows score ${r.score}, ${badCount(r)} issues`);
        const top = bad(r)[0];
        // only a command holds a runnable call
        for (const x of r.issues) if (x.fix_kind !== 'command' && CALL.test(String(x.fix))) fail(`round ${rounds}: ${x.fix_kind} holds a call: ${String(x.fix).slice(0, 140)}`);
        if (top && top.fix_kind !== 'command' && CALL.test(r.next)) fail(`round ${rounds}: next holds a call for an issue without a command`);
        // no issue of the same part and copy grew after the last applied command
        if (prevR) {
          const slack = (r.metrics.floating?.tolerance ?? 0.16) / 4;
          const before = new Map(bad(prevR).map((x) => [issueKey(x), x]));
          for (const x of bad(r)) {
            const b = before.get(issueKey(x)), k = MAG[x.id];
            if (!b || typeof x.measure?.[k] !== 'number' || typeof b.measure?.[k] !== 'number') continue;
            const sl = k === 'gap' || k === 'share' ? 1e-6 : slack;
            if (x.measure[k] > b.measure[k] * 1.05 + sl) fail(`round ${rounds}: ${issueKey(x)} grew ${b.measure[k]} -> ${x.measure[k]}`);
          }
        }
        if (recheckAll) {
          for (const x of r.issues.filter((y) => y.fix_kind === 'command' && y !== top)) {
            const copy = `${name}__v`;
            e.run('model_create', { ...structuredClone(e.models.get(name)), name: copy, overwrite: true, unwrap: false });
            await runTool(x.apply.tool, { ...x.apply.args, name: copy }, call);
            const v = crit(e, copy, { full: true });
            commands++;
            if (v.score !== x.verified.score_after || badCount(v) !== x.verified.issues_after) fail(`round ${rounds}: ${x.fix.slice(0, 120)} verified ${JSON.stringify(x.verified)}, re-checked ${v.score}/${badCount(v)}`);
          }
        }
        if (!top) break;
        if (top.fix_kind !== 'command') { if (top.apply) fail('advice carries apply'); break; }
        if (rounds >= maxRounds) { fail(`still ${JSON.stringify(bad(r).map((x) => [x.id, x.fix_kind]))} after ${maxRounds} rounds`); break; }
        const { tool, args } = top.apply;
        if (tool !== 'art_model') fail(`apply tool ${tool}`);
        if (JSON.stringify(firstCall(top.fix)) !== JSON.stringify(JSON.parse(JSON.stringify(args)))) fail(`round ${rounds}: the fix text is not the apply call: ${top.fix.slice(0, 160)}`);
        // plain words first: what changes (and where to) before the call
        if (/^art_model/.test(top.fix) || !/^[a-z"]/.test(top.fix)) fail(`round ${rounds}: the command does not say what changes: ${top.fix.slice(0, 120)}`);
        const rig = rigNames(e.models.get(name)), carries = carriesRig(e.models.get(name), rig);
        for (const [k, patch] of Object.entries(args.set || {})) {
          if (patch === null) { fail(`round ${rounds}: a command deletes part ${k}`); continue; }
          if (rig.has(String(k)) && Object.keys(patch).some((f) => !RIG_SAFE.has(f))) fail(`round ${rounds}: a command changes rig-bound ${k} (${Object.keys(patch).join(', ')})`);
          if (rig.has(String(k)) && Object.keys(patch).every((f) => RIG_SAFE.has(f)) && !/looks only/.test(top.fix)) fail(`round ${rounds}: a looks-only edit of rig-bound ${k} does not say so`);
          if (carries.has(String(k)) && Object.keys(patch).some((f) => ['at', 'transform', 'on_hull', 'rotate', 'boolean'].includes(f))) fail(`round ${rounds}: a command moves ${k}, which carries a rig-bound child`);
          const sp = e.models.get(name).parts.find((p, i) => p && (String(p.name) === k || String(i) === k));
          if (sp && (sp.array || (sp.mirror !== undefined && sp.mirror !== null && sp.mirror !== false)) && !/all \d+ copies/.test(top.fix)) fail(`round ${rounds}: a command on arrayed / mirrored ${k} does not say "all N copies": ${top.fix.slice(0, 140)}`);
          const cur = e.run('model_info', { name }).parts_def.find((p, i) => p.name === k || String(i) === k);
          if (!cur) { fail(`part ${k} does not exist`); continue; }
          const type = patch.type ?? cur.type;
          // on_hull is the ship kit's placement (kitparts.js), not in the part usage line; the usage
          // line lists required sizes bare ("w,h,d (default ...)")
          for (const opt of Object.keys(patch)) if (!['type', 'name', 'target', 'parent', 'on_hull'].includes(opt) && !new RegExp(`(^|[ ,{|(])${opt}(\\??:|,| \\()`).test(`${PART_DOCS[type]} ${PART_COMMON}`)) fail(`${type} takes no ${opt}`);
          if (patch.boolean === 'union') stated.add(k);
        }
        await runTool(tool, args, call);
        cmds++; commands++;
        prev = top; prevR = r;
        const h = JSON.stringify(e.models.get(name).parts);
        if (seen.has(h)) { fail(`round ${rounds} returns to an earlier state (a loop)`); break; }
        seen.add(h);
        rounds++;
      }
      // ---- design preserved ----
      const after = e.models.get(name);
      if (after.parts.length !== before.parts.length) fail(`part count ${before.parts.length} -> ${after.parts.length}`);
      const unions = after.parts.filter((p, i) => p && p.boolean === 'union' && before.parts[i]?.boolean !== 'union').map((p) => String(p.name));
      for (const u of unions) if (!stated.has(u)) fail(`${u} was unioned without a command saying so`);
      const plain = !after.parts.some((p) => p && (ASSEMBLIES[p.type] || p.on_hull || p.type === 'model'));
      let maxMove = 0;
      if (plain) {
        // a union trims the faces of both parts (and absorbs a contained one): their placement is
        // judged by their stored at; every other part by its geometry too
        const B0 = partBoxes(before, getModel, { raw: true }), B1 = partBoxes(after, getModel, { raw: true });
        const targets = new Set(after.parts.filter((p, i) => p && p.boolean === 'union' && before.parts[i]?.boolean !== 'union').map((p) => String(p.target)));
        const lim = expect[name]?.move ?? 0.25;
        const atOf = (p) => (p.transform?.translate ?? p.transform?.at ?? p.at ?? [0, 0, 0]).map(Number);
        before.parts.forEach((p0, i) => {
          const p1 = after.parts[i], pn = String(p0.name ?? i), b0 = B0[pn];
          if (!p1 || !b0) return;
          const a0 = atOf(p0), a1 = atOf(p1), s = Math.max(1e-9, sizeOf(b0));
          const frac = Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]) / s;
          maxMove = Math.max(maxMove, frac);
          if (frac > lim + 1e-6) fail(`${pn} moved ${(100 * frac).toFixed(0)}% of its size (limit ${Math.round(100 * lim)}%)`);
          const c0 = centre(b0);
          for (const k of [0, 2]) {
            if (Math.abs(c0[k]) > 1e-6 * Math.max(1, s)) continue;
            // (a mirrored part's at may move: its copies stay symmetric)
            const mirrored = [].concat(p0.mirror ?? []).map((v) => String(v).toLowerCase()).includes('xyz'[k]);
            if (unions.includes(pn) || targets.has(pn) || !B1[pn]) { if (!mirrored && Math.abs(a1[k] - a0[k]) > 1e-6) fail(`${pn} was centred on ${'xyz'[k]} = 0 and its at moved ${(a1[k] - a0[k]).toFixed(3)}`); continue; }
            const c1 = centre(B1[pn]);
            if (Math.abs(c1[k]) > 1e-3) fail(`${pn} was centred on ${'xyz'[k]} = 0 and is now at ${c1[k].toFixed(3)}`);
          }
        });
        for (const p of before.parts) {
          if (!p || p.parent === undefined || p.parent === null || p.name === undefined) continue;
          if (touching(before, getModel, String(p.name), String(p.parent)) && !touching(after, getModel, String(p.name), String(p.parent))) fail(`${p.name} came off its parent ${p.parent}`);
        }
      }
      // ---- the independent oracle ----
      if (useOracle && plain && r) {
        const tol = { contact: r.metrics.floating?.tolerance ?? 0.16, depth: r.metrics.interpenetration?.tolerance ?? 0.32 };
        const key = (a, b) => [String(a), String(b)].sort().join('|');
        // what the critique keeps on purpose (info), from the full reply: a pair is kept when both parts
        // are named by one info line (its own parts or its similar ones)
        const full = crit(e, name, { full: true });
        const keptNames = full.issues.filter((x) => x.severity === 'info' && x.id === 'interpenetration').map((x) => new Set([...(x.parts || []), ...(x.similar?.parts || [])].map(String)));
        const kept = { has: (k) => { const [a, b] = k.split('|'); return keptNames.some((s) => s.has(a) && s.has(b)); } };
        const keptFloat = new Set(full.issues.filter((x) => x.severity === 'info' && x.id === 'floating').flatMap((x) => [x.part, ...(x.parts || [])].map(String)));
        if (r.verdict === 'pass') {
          const o = oracle(after, getModel, tol);
          const det = o.detached.filter((p) => !keptFloat.has(String(p)));
          if (det.length) fail(`pass, but the oracle finds detached parts ${JSON.stringify(det)}`);
          const ov = o.overlaps.filter(([a, b]) => !kept.has(key(a, b)));
          if (ov.length) fail(`pass, but the oracle finds overlaps ${JSON.stringify(ov)}`);
          const zf = o.zfight.filter(([a, b]) => !kept.has(key(a, b)) && !o.overlaps.some(([c, d]) => key(c, d) === key(a, b)));
          if (zf.length) fail(`pass, but the oracle finds z-fighting ${JSON.stringify(zf)}`);
        } else {
          // what the critique still reports must be real (the oracle at half the tolerances)
          const o = oracle(after, getModel, { contact: tol.contact * 0.9, depth: tol.depth / 2, zfight: 0.048 });
          const ovs = new Set(o.overlaps.map(([a, b]) => key(a, b))), zfs = new Set(o.zfight.map(([a, b]) => key(a, b)));
          for (const x of bad(r)) {
            if (x.id === 'interpenetration' && x.parts && !ovs.has(key(...x.parts))) fail(`false fail? the oracle finds no overlap of ${x.parts.join(' / ')}`);
            // (a stranded joined shell is its target's in the oracle)
            const own = after.parts.find((p) => p && String(p.name) === String(x.part));
            if (x.id === 'floating' && !o.detached.includes(String(x.part)) && !(own?.boolean && o.detached.includes(String(own.target)))) fail(`false fail? the oracle finds ${x.part} attached`);
            if (x.id === 'z_fighting' && x.measure?.facing === 'same' && !zfs.has(key(...x.parts))) fail(`false fail? the oracle finds no z-fighting of ${x.parts.join(' / ')}`);
          }
        }
      }
      observed[name] = { verdict: r?.verdict, rounds, cmds, move: Math.round(maxMove * 100) / 100 };
      const exp = expect[name];
      if (exp) {
        if (exp.verdict !== r?.verdict) fail(`verdict ${r?.verdict}, expected ${exp.verdict}`);
        if (exp.rounds !== undefined && rounds > exp.rounds) fail(`${rounds} rounds, expected at most ${exp.rounds}`);
        if (exp.cmds !== undefined && cmds < exp.cmds) fail(`${cmds} verified commands applied, expected at least ${exp.cmds}`);
      }
      if (r?.verdict === 'pass') passes++;
    } catch (err) { fail(`threw ${String(err.stack || err).split('\n').slice(0, 3).join(' | ')}`); }
    table.push(`${name}: ${rounds} round${rounds === 1 ? '' : 's'}, ${r?.verdict} (${scores.join(' -> ')})${r && bad(r).length ? `, ends with advice: ${bad(r)[0].id}` : ''}`);
  }
  return { fails, table, observed, commands, passes };
}
