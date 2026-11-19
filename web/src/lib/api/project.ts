// The project this page shows: `?project=<name>` in the page URL (absent or "(home)" = the flat
// home). Read once; switching project is a page load, so no store of another project is ever
// fetched by this page. Every /api/ URL goes through withProject().
export const HOME = '(home)';

let cached: string | null | undefined;

/** The page's project, or null for the flat home. */
export function currentProject(): string | null {
  if (cached !== undefined) return cached;
  const p = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('project');
  cached = p && p !== HOME ? p : null;
  return cached;
}

/** Tests only: forget the cached project (or set it). */
export function _setProject(p?: string | null) { cached = p; }

// health and the store list describe the whole server, not one store
const GLOBAL = /^\/api\/(health|projects)(\?|$)/;

/** An /api/ URL with `project=<name>` added when the page is bound; anything else unchanged. */
export function withProject(url: string): string {
  const p = currentProject();
  if (!p || !url.startsWith('/api/') || GLOBAL.test(url) || /[?&]project=/.test(url)) return url;
  return url + (url.includes('?') ? '&' : '?') + 'project=' + encodeURIComponent(p);
}

/** The page URL of a project (null / "(home)" = the flat home), keeping no other query. */
export function projectPage(p: string | null): string {
  return p && p !== HOME ? `/?project=${encodeURIComponent(p)}` : '/';
}
