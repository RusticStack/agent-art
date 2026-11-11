// Evidence for runtime-package work (P0.2): the 3D viewer in four shading modes on three models, shadows on, AO off.
// Skipped unless P02_SHOTS_DIR is set. Writes <dir>/<model>_<mode>.png (a 512 px clip centred on the canvas) and, when
// P02_FULL_DIR is set, the whole canvas too. Compare two runs with scripts/shot-diff.mjs. Software GL is deterministic for
// this setup (no GTAOPass), see docs/plans/spikes/S2.md.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from './fixtures.ts';
import { runTool } from './cli.ts';

const OUT = process.env.P02_SHOTS_DIR;
const FULL = process.env.P02_FULL_DIR;
const MODELS = ['rifle', 'crate_v2', 'arms'];
const MODES: [string, string][] = [['1', 'wire'], ['2', 'solid'], ['3', 'material'], ['4', 'rendered']];
const dbg = (page: Page) => page.evaluate(() => (window as unknown as { agentArt: { debug: { viewer(s: string): unknown } } }).agentArt.debug.viewer('A') as Record<string, unknown>);

test.skip(!OUT, 'set P02_SHOTS_DIR to capture the P0.2 evidence images');

test('3D viewer evidence: 3 models x 4 modes (shadows on, AO off, quality low)', async ({ app, page }) => {
  test.setTimeout(240_000);
  fs.mkdirSync(OUT!, { recursive: true });
  if (FULL) fs.mkdirSync(FULL, { recursive: true });
  runTool('art_model', { action: 'create', name: 'arms', template: 'fp_arms' });
  await page.addInitScript(() => { try { localStorage.removeItem('agent-art:modelView'); } catch { /* ignore */ } });
  const shading = app.slot('A').locator('.model-viewer .vtoolbar.shading');
  const canvas = app.modelCanvas();
  const settle = async () => {
    await page.waitForTimeout(350);
    await expect.poll(async () => (await dbg(page)).idle, { message: 'viewer idle', timeout: 20_000 }).toBe(true);
    await page.waitForTimeout(250);
  };
  for (const model of MODELS) {
    await app.goto('model:' + model);
    await expect(app.viewerStatus()).toContainText(/\d+ tris/, { timeout: 20_000 });
    for (const [key, mode] of MODES) {
      await app.blur();
      await app.press(key);
      await expect(shading.locator(`[role=radiogroup] [role=radio][data-mode="${mode}"]`)).toHaveAttribute('aria-checked', 'true');
      if (mode === 'rendered') {
        await shading.locator('select[title^="Quality"]').selectOption('low');
        const ao = app.modelToggle('AO');
        if (await ao.isChecked()) await ao.click();
        const sh = app.modelToggle('Shadows');
        if (!(await sh.isChecked())) await sh.click();
      }
      await settle();
      const box = (await canvas.boundingBox())!;
      const w = Math.min(512, Math.floor(box.width)), h = Math.min(512, Math.floor(box.height));
      const clip = { x: Math.round(box.x + (box.width - w) / 2), y: Math.round(box.y + (box.height - h) / 2), width: w, height: h };
      fs.writeFileSync(path.join(OUT!, `${model}_${mode}.png`), await page.screenshot({ clip }));
      if (FULL) fs.writeFileSync(path.join(FULL, `${model}_${mode}.png`), await canvas.screenshot());
      const d = await dbg(page);
      if (mode === 'rendered') expect(d).toMatchObject({ shadows: true, ao: false, composer: false });
    }
    // Rendered with AO on: the PostFX path. GTAOPass noise comes from Math.random in the viewer, so two runs of the same build
    // differ by up to about 29 levels; compare these against a same-build noise baseline, not for exact equality.
    const ao = app.modelToggle('AO');
    if (!(await ao.isChecked())) await ao.click();
    await settle();
    const box = (await canvas.boundingBox())!;
    const w = Math.min(512, Math.floor(box.width)), h = Math.min(512, Math.floor(box.height));
    const clip = { x: Math.round(box.x + (box.width - w) / 2), y: Math.round(box.y + (box.height - h) / 2), width: w, height: h };
    fs.writeFileSync(path.join(OUT!, `${model}_rendered_ao.png`), await page.screenshot({ clip }));
    expect(await dbg(page)).toMatchObject({ shadows: true, ao: true, composer: true });
    await ao.click();   // back to AO off for the next model
  }
});
