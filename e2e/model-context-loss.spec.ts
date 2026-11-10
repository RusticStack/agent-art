// A lost WebGL context (software GL does this to a fraction of page loads) must leave the 3D viewer drawing the same
// picture after it is restored: clear colour, sun shadows and the Rendered + AO output all come back.
import { test, expect, type Page } from './fixtures.ts';

type Dbg = Record<string, unknown>;
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { agentArt: { debug: { viewer(s: string): unknown } } }).agentArt.debug.viewer('A') as Dbg);

function diffShare(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(async ([x, y]) => {
    const load = async (s: string) => { const i = new Image(); i.src = 'data:image/png;base64,' + s; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d')!; g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const [p, q] = await Promise.all([load(x), load(y)]);
    if (p.length !== q.length) return 1;
    let n = 0;
    for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 12) n++;
    return n / (p.length / 4);
  }, [a, b]);
}

test('3D viewer: after a forced context loss and restore the Rendered picture and its shadows are back', async ({ app, page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => { try { localStorage.removeItem('agent-art:modelView'); } catch { /* ignore */ } });
  const shading = app.slot('A').locator('.model-viewer .vtoolbar.shading');
  const canvas = app.modelCanvas();
  const shot = async (clip?: { x: number; y: number; width: number; height: number }) => (await (clip ? page.screenshot({ clip }) : canvas.screenshot())).toString('base64');
  /** the viewer's readiness signal: context alive, no load, no render pending (after 350 ms for the action to arrive) */
  const idle = async () => {
    await page.waitForTimeout(350);
    await expect.poll(async () => (await dbg(page)).idle, { message: 'viewer idle', timeout: 20_000 }).toBe(true);
  };

  await app.goto('model:crate_v2');
  await expect(app.viewerStatus()).toContainText(/\d+ tris/, { timeout: 20_000 });
  await app.blur();
  await app.press('4');
  await shading.locator('select[title^="Quality"]').selectOption('low');
  await idle();
  const box = (await canvas.boundingBox())!;
  const lower = { x: box.x, y: box.y + box.height * 2 / 3, width: box.width, height: box.height / 3 };
  const before = await shot(lower);

  const lossesBefore = Number((await dbg(page)).contextLosses ?? 0);
  await page.evaluate(() => {
    const gl = (document.querySelector('.model-stage canvas') as HTMLCanvasElement).getContext('webgl2') as WebGL2RenderingContext;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __lose: typeof ext }).__lose = ext;
    ext.loseContext();
  });
  await expect.poll(async () => (await dbg(page)).contextLost).toBe(true);
  await expect(app.viewerStatus()).toContainText(/context lost/);
  // a shading change while the context is gone must not hide that nothing is drawing
  await app.press('4');
  await expect(app.viewerStatus()).toContainText(/context lost/);
  await page.evaluate(() => (window as unknown as { __lose: { restoreContext(): void } }).__lose.restoreContext());
  await expect.poll(async () => (await dbg(page)).contextLost, { timeout: 20_000 }).toBe(false);
  await idle();
  expect(Number((await dbg(page)).contextLosses)).toBe(lossesBefore + 1);

  // the same picture as before the loss (the dark background, the shadow, AO), not a black frame
  const after = await shot(lower);
  expect(await diffShare(page, before, after)).toBeLessThan(0.005);
  // and the sun shadow still switches on and off
  await app.modelToggle('Shadows').click();
  await idle();
  expect(await diffShare(page, after, await shot(lower))).toBeGreaterThan(0.005);
});
