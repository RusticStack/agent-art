// Tool profiles: which tools a server offers. One registry for tools/list, tools/call and the CLI bridge.
// Each tool states its home profile where it is defined (`profile` on its entry). Released tools live in
// src/mcp.js (TOOLS), new 3D tools in src/tools3d/index.ts (TOOLS3D, the one registration point).
import { TOOLS } from './mcp.js';
import { TOOLS3D } from './tools3d/index.ts';

/** Profile names, in the order errors list them. */
export const PROFILES = ['default', '2d', 'audio', 'legacy3d', '3d', 'all'];
/** The profiles a tool can belong to (its `profile` field). */
export const HOME_PROFILES = ['2d', 'audio', 'legacy3d', '3d'];
/**
 * What the default profile lists: exactly the released 1.0.1 list. New 3D tools join only when released. A tool in
 * one of these homes that is not released yet carries inDefault: false (art_hud): its home profile and all list it.
 */
const DEFAULT_HOMES = ['2d', 'audio', 'legacy3d', '3d']; // 3d joined at beta 2 (owner): art_solid, art_surface, art_look

/**
 * Size limit of each profile's tools/list JSON, in characters. The one place for these limits.
 * default: the released limit (43960 measured at 1.0.1; 44379 with OPT18 A5's art_list scope and art_project where/use/import; 44390 with A6's help topic projects). 3d: a first value, raised once, deliberately,
 * when the new tools land (architecture.md section 5). all: default + 3d.
 */
export const PROFILE_LIMITS = {
  default: 49000, // 48756 measured at beta 2 with art_solid, art_surface, art_look (was 44500 at 44390)
  '2d': 30500, // 28634 measured at 1.0.1; 29626 with art_hud; +344 with OPT18 A5; 29981 with A6 (help topic projects)
  audio: 2500, // 2190 measured
  legacy3d: 13500, // 13138 measured
  '3d': 4500, // 4367 measured with art_solid, art_surface, art_look (beta 2)
  all: 50000, // 49673 measured at beta 2 (was 56500)
};

/** Every registered tool: released first (in their order), then the new 3D tools. */
export function allTools() {
  return [...TOOLS, ...TOOLS3D];
}

/** 'a,b' | ['a'] | undefined -> list of valid profile names; an unknown name throws with the valid ones. */
export function resolveProfile(spec) {
  const list = (Array.isArray(spec) ? spec : String(spec ?? '').split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  if (!list.length) return ['default'];
  for (const p of list) if (!PROFILES.includes(p)) throw new Error(`Unknown tool profile "${p}". Profiles: ${PROFILES.join(', ')} (several: "2d,3d")`);
  return list;
}

/**
 * The home profiles a spec names, split by how they were named: through 'default' (a tool with inDefault: false
 * is left out) or directly / through 'all' (every tool of the home).
 */
function homesOf(spec) {
  const homes = new Set(), viaDefault = new Set();
  for (const p of resolveProfile(spec)) {
    if (p === 'default') DEFAULT_HOMES.forEach((h) => viaDefault.add(h));
    else if (p === 'all') HOME_PROFILES.forEach((h) => homes.add(h));
    else homes.add(p);
  }
  return { homes, viaDefault };
}

/** The tools of a profile, in registry order. */
export function toolsFor(spec) {
  const { homes, viaDefault } = homesOf(spec);
  return allTools().filter((t) => homes.has(t.profile) || (viaDefault.has(t.profile) && t.inDefault !== false));
}

/** tools/list entries of a profile. */
export function listFor(spec) {
  return toolsFor(spec).map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
}

/** The tool `name` if the profile offers it; else an error that says which profile has it. */
export function findTool(name, spec) {
  const list = resolveProfile(spec);
  const tool = toolsFor(list).find((t) => t.name === name);
  if (tool) return tool;
  const other = allTools().find((t) => t.name === name);
  if (other) {
    const p = other.profile;
    throw new Error(`${name} is in tool profile "${p}", not in "${list.join(',')}". Start the server with --profile ${p} (or AGENT_ART_PROFILE=${p}); --profile all offers every tool`);
  }
  throw new Error(`Unknown tool ${name} (tools: ${toolsFor(list).map((t) => t.name).join(', ')})`);
}

/** The profile chosen by an option value, else AGENT_ART_PROFILE, else default. */
export function activeProfile(option, env = process.env) {
  return resolveProfile(typeof option === 'string' && option ? option : env.AGENT_ART_PROFILE);
}
