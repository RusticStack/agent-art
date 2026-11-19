// Project per folder (OPT18 A4): /?project=<name> shows one store. The asset list and the graph hold
// only that store's assets (graph node count equals the store's), the event stream is the store's,
// the picker lists the stores, and switching loads the other page without opening a third store.
// Own server and home, so the shared e2e home keeps no project stores.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from './fixtures.ts';
import { freePort, startServer, stopServer } from './server.ts';

let home = '', port = 0, pid = 0;
const base = () => `http://127.0.0.1:${port}`;
async function op(op: string, args: unknown, project?: string) {
  const r = await fetch(`${base()}/api/op`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, args, ...(project ? { project } : {}) }) });
  const j = await r.json();
  if (!j.ok) throw new Error(`${op}: ${j.error}`);
}

test.beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e2e-proj-'));
  port = await freePort();
  pid = await startServer(home, port, path.join(home, 'server.log'));
  await op('create', { name: 'flat_only', width: 8, height: 8 });
  for (const n of ['alpha_1', 'alpha_2', 'alpha_3']) await op('create', { name: n, width: 8, height: 8 }, 'alpha');
  await op('graph_link', { from: 'canvas:alpha_2', rel: 'variant_of', to: 'canvas:alpha_1' }, 'alpha');
  await op('create', { name: 'beta_1', width: 8, height: 8 }, 'beta');
  // a store on disk that no request names: it must never get a live Engine
  fs.mkdirSync(path.join(home, 'spaces', 'gamma', 'canvases'), { recursive: true });
});
test.afterAll(() => { stopServer(pid); });

test('bound page: one store in lists, graph and events; picker switches without opening others', async ({ page }) => {
  const urls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) urls.push(u.pathname + u.search); });
  await page.goto(`${base()}/?project=alpha`);
  await expect(page.locator('#browser')).toContainText('alpha_3');
  await expect(page.locator('#browser')).not.toContainText('flat_only');
  await expect(page.locator('#browser')).not.toContainText('beta_1');

  // graph: node count equals the store's
  // (sub-assets are hidden by default, as in the viewer)
  const SUB = new Set(['layer', 'anim', 'frame', 'rigpart', 'modelpart']);
  const doc = await (await fetch(`${base()}/api/graph?project=alpha`)).json();
  const storeNodes = doc.nodes.filter((n: { kind: string }) => !SUB.has(n.kind)).length;
  expect(storeNodes).toBe(3);
  await page.click('#graphBtn');
  await expect(page.locator('.vtoolbar').first()).toContainText(new RegExp(`(^|[^0-9])${storeNodes} nodes`));

  // every store request names alpha; health and the store list are global
  const api = urls.filter((u) => !/^\/api\/(health|projects)(\?|$)/.test(u));
  expect(api.length).toBeGreaterThan(3);
  expect(api.filter((u) => !/[?&]project=alpha(&|$)/.test(u))).toEqual([]);
  expect(urls.some((u) => u.startsWith('/api/events?project=alpha'))).toBe(true);

  // live events are the store's: an agent change in alpha shows, one in beta does not
  await op('create', { name: 'alpha_live', width: 8, height: 8 }, 'alpha');
  await op('create', { name: 'beta_live', width: 8, height: 8 }, 'beta');
  await page.keyboard.press('Escape');
  await expect(page.locator('#browser')).toContainText('alpha_live');
  await expect(page.locator('#browser')).not.toContainText('beta_live');

  // picker: (home) and the stores on disk; switching loads beta's page
  const picker = page.locator('#projectPicker');
  await expect(picker).toHaveValue('alpha');
  expect(await picker.locator('option').allTextContents()).toEqual(['(home)', 'alpha', 'beta', 'gamma']);
  urls.length = 0;
  await picker.selectOption('beta');
  await page.waitForURL(/\?project=beta$/);
  await expect(page.locator('#browser')).toContainText('beta_1');
  await expect(page.locator('#browser')).not.toContainText('alpha_1');
  expect(urls.filter((u) => !/^\/api\/(health|projects)(\?|$)/.test(u)).filter((u) => !/[?&]project=beta(&|$)/.test(u))).toEqual([]);
  const health = await (await fetch(`${base()}/api/health`)).json();
  expect(health.projects.sort()).toEqual(['alpha', 'beta']);
});

test('unbound page: the flat home, no project parameter', async ({ page }) => {
  const urls: string[] = [];
  page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) urls.push(u.pathname + u.search); });
  await page.goto(`${base()}/`);
  await expect(page.locator('#browser')).toContainText('flat_only');
  await expect(page.locator('#browser')).not.toContainText('alpha_1');
  await expect(page.locator('#projectPicker')).toHaveValue('(home)');
  expect(urls.filter((u) => u.includes('project='))).toEqual([]);
});
