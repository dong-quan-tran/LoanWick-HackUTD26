import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');

test('built demo uses the same-origin worker for all three outcomes and can be reset', async ({ page }) => {
  test.setTimeout(60_000);
  const report = execFileSync(process.execPath, ['scripts/demo/smoke.mjs'], { cwd: root, encoding: 'utf8' });
  expect(JSON.parse(report)).toEqual({ demo: 'passed', scenarios: 3 });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [name, heading] of [
    ['conflict', '1 item needs review'],
    ['no-match', 'No equipment conflict flagged among the loans checked'],
    ['incomplete', 'Equipment ID missing — comparison incomplete'],
  ]) {
    await page.goto('/verify');
    await page.getByLabel('Loan contract', { exact: true }).setInputFiles(resolve(root, 'demo-files', name + '.pdf'));
    await page.getByRole('button', { name: 'Verify contract', exact: true }).click();
    const results = page.getByRole('region', { name: 'Verification results' });
    await expect(results.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    if (name === 'incomplete') {
      await expect(page.getByText('This contract was not added to Applications.', { exact: false })).toBeVisible();
    } else {
      await expect(page.getByText('Added to Applications for review.')).toBeVisible();
    }
    if (process.env.LOANWICK_CAPTURE_DEMO === '1') {
      const directory = resolve(root, 'docs/demo');
      mkdirSync(directory, { recursive: true });
      await page.evaluate(async () => { await document.fonts.ready; });
      await results.screenshot({ path: resolve(directory, name + '.png'), animations: 'disabled' });
    }
  }
  await page.goto('/applications');
  await expect(page.getByRole('row')).toHaveCount(11);
  await page.getByText('Demo controls', { exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Reset synthetic demo' }).click();
  await expect(page.getByRole('row')).toHaveCount(9);
});
