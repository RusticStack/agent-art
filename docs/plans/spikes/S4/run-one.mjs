// One (case, method) measurement in a fresh process (so maxRSS is honest).
//   node run-one.mjs <case> <method>      -> one JSON line on stdout
// methods: inhouse | xatlas | xatlas_q | xatlas_bf | xatlas_2048 | hybrid | hybrid_norot | hybrid_bf
import { buildCase } from './lib/meshes.mjs';
import { facetsOf, UNWRAP_LIMITS } from '../../../../src/uvunwrap.js';
import { soupOf, metricsOf, hashResult } from './lib/core.mjs';
import { initXatlas, runInhouse, runXatlas, runHybrid } from './lib/methods.mjs';

const [name, method] = process.argv.slice(2);
const rss = () => Math.round(process.resourceUsage().maxRSS / 1024); // MB
const out = { case: name, method };
try {
  const initMs = await initXatlas();
  const c = buildCase(name);
  // the tool refuses over 20000 facets: lift that only to build the topology, then probe the real limits below
  const REAL_FACETS = UNWRAP_LIMITS.facets;
  UNWRAP_LIMITS.facets = 1e9;
  const topo = facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material);
  UNWRAP_LIMITS.facets = REAL_FACETS;
  const soup = soupOf(topo);
  Object.assign(out, { triangles: soup.nt, welded_vertices: soup.nv, facets: topo.facets.length, wasm_init_ms: +initMs.toFixed(1) });

  // in-house is also the chart source of the hybrid methods
  // probe once whether the tool's real limits (20000 facets, 4096 islands, 2048 atlas) are enough; the timed run then uses that mode
  let capped = true;
  try { if (topo.facets.length > REAL_FACETS) throw new Error(`unwrap: over ${REAL_FACETS} facets (${topo.facets.length}): decimate / remesh first, or unwrap only parts:[..]`); runInhouse(topo, soup, { capped: true }); } catch (e) { capped = false; out.capped_error = e.message.slice(0, 400); }
  const inhouse = () => ({ ...runInhouse(topo, soup, { capped }), uncapped: !capped });
  const X = {
    xatlas: () => runXatlas(soup),
    xatlas_q: () => runXatlas(soup, { chart: { maxCost: 1, maxIterations: 3 } }),
    xatlas_bf: () => runXatlas(soup, { pack: { bruteForce: true } }),
    xatlas_2048: () => runXatlas(soup, { pack: { resolution: 2048 } }),
  };
  let run;
  if (method === 'inhouse') run = inhouse;
  else if (X[method]) run = X[method];
  else if (method.startsWith('hybrid')) {
    const base = inhouse();
    out.hybrid_source_uncapped = !!base.uncapped;
    const pack = method === 'hybrid_norot' ? { rotateCharts: false, rotateChartsToAxis: false } : method === 'hybrid_bf' ? { bruteForce: true } : {};
    run = () => runHybrid(soup, base, { pack });
  } else throw new Error(`unknown method ${method}`);

  const rss0 = rss();
  const w0 = performance.now();
  const r1 = run();
  const wall1 = performance.now() - w0;
  const rss1 = rss();
  const h1 = hashResult(r1.res);
  const m = metricsOf(soup, r1.res);
  const w1 = performance.now();
  const r2 = run();
  const wall2 = performance.now() - w1;
  const h2 = hashResult(r2.res);
  Object.assign(out, {
    ok: true, uncapped: !!r1.uncapped, metrics: m, timing_first: r1.timing, wall_first_ms: +wall1.toFixed(1), wall_second_ms: +wall2.toFixed(1),
    info: r1.info, hash: h1, deterministic_in_process: h1 === h2, rss_mb_before: rss0, rss_mb_peak: rss1, rss_mb_end: rss(),
  });
} catch (e) {
  out.ok = false; out.error = String(e.stack || e).slice(0, 800);
}
console.log(JSON.stringify(out));
