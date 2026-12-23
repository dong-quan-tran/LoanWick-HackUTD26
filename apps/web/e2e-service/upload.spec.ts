import { expect, test, type Page } from '@playwright/test';
import { makeTextPdf } from '../../worker/src/extraction/pdf-text';

async function select(page: Page, serial: string) {
  await page.goto('/verify');
  const buffer = makeTextPdf([
    'LOANWICK DEMO - SYNTHETIC DOCUMENT',
    'Business name: Redwood Warehouse Services',
    'Requested loan amount: USD 180,000.00',
    'Currency: USD',
    'Equipment description: Warehouse forklift',
    ...(serial ? [`Equipment serial number: ${serial}`] : []),
    'Redwood Warehouse Services claims sole and exclusive ownership of the listed equipment.',
  ]);
  await page.getByLabel('Loan contract', { exact: true }).setInputFiles({ name: 'contract.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: 'Verify contract', exact: true }).click();
}

const api = 'http://127.0.0.1:18787/api/investigate';
test('missing equipment ID cannot produce a clean comparison', async ({ page }) => {
  await page.route('**/api/investigate', async route => route.fulfill({ response: await route.fetch({ url: api }) }));
  await select(page, '');
  await expect(page.getByRole('heading', { name: 'Equipment ID missing — comparison incomplete' })).toBeVisible();
  await expect(page.getByText(/Ask the borrower for the equipment ID/)).toBeVisible();
  await expect(page.getByText(/No other loan|Verification complete/)).toHaveCount(0);
});

test('unique serial shows actual scope and duplicate resubmission is rejected', async ({ page }) => {
  await page.route('**/api/investigate', async route => route.fulfill({ response: await route.fetch({ url: api }) }));
  await select(page, 'FL-999999');
  await expect(page.getByText('No equipment conflict flagged among the loans checked')).toBeVisible();
  await expect(page.getByText(/3 of 8 synthetic demo loans/)).toBeVisible();
  await expect(page.getByText(/No live AI was used/)).toBeVisible();
  await expect(page.getByText('Added to Applications for review.')).toBeVisible();
  await select(page, 'FL-999999');
  await expect(page.getByRole('heading', { name: 'Submission failed', exact: true })).toBeVisible();
});

test('a failed explanation preserves the conflict and source evidence', async ({ page }) => {
  await page.route('**/api/investigate', async route => {
    const response = await route.fetch({ url: api });
    await route.fulfill({ json: { ...await response.json(), executionMode: 'live', model: 'configured-model',
      assistantSummary: 'Untrusted summary', explanationError: 'TIMEOUT' } });
  });
  await select(page, 'FL-004821');
  await expect(page.getByText(/AI explanation unavailable/)).toBeVisible();
  await expect(page.getByText(/configured-model|Untrusted summary/)).toHaveCount(0);
  await page.locator('section[aria-label="Verification results"] summary').first().click();
  await expect(page.locator('cite').filter({ hasText: 'Northline' }).first()).toBeVisible();
  await expect(page.locator('cite').filter({ hasText: 'contract.pdf' }).first()).toBeVisible();
});

test('server sample is explicit and never submits a selected file', async ({ page }) => {
  await page.route('**/api/investigate', async route => {
    expect(route.request().postDataBuffer()).toBeNull();
    await route.fulfill({ response: await route.fetch({ url: api }) });
  });
  await page.goto('/verify');
  await page.getByRole('button', { name: 'Try a sample verification' }).click();
  await expect(page.getByText('Sample check finished.')).toBeVisible();
  await expect(page.getByText(/No live AI was used/)).toBeVisible();
});

test('partial coverage keeps all findings visible and never marks the case clear', async ({ page }) => {
  await page.route('**/api/investigate', async route => {
    const response = await route.fetch({ url: api });
    const body = await response.json();
    await route.fulfill({ json: { ...body, coverage: { ...body.coverage, status: 'partial', skipped: 1 },
      findings: [...body.findings, { ...body.findings[0], id: 'second-finding' }] } });
  });
  await select(page, 'FL-004821');
  await expect(page.getByText('Skipped equipment records: 1.', { exact: false })).toBeVisible();
  await expect(page.locator('section[aria-label="Verification results"] details')).toHaveCount(2);
  await expect(page.getByText(/not added to Applications/)).toBeVisible();
});

test('wrong file digest is rejected before any result is displayed', async ({ page }) => {
  await page.route('**/api/investigate', async route => {
    const response = await route.fetch({ url: api });
    await route.fulfill({ json: { ...await response.json(), sha256: 'f'.repeat(64) } });
  });
  await select(page, 'FL-999999');
  await expect(page.getByText(/does not match the requested document/)).toBeVisible();
  await expect(page.getByLabel('Verification results')).toHaveCount(0);
});

test('cancelling a delayed upload discards the result before a new run', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const requested = page.waitForRequest('**/api/investigate');
  await page.route('**/api/investigate', async route => {
    const response = await route.fetch({ url: api });
    await gate;
    await route.fulfill({ response });
  });
  await select(page, 'FL-999999');
  await requested;
  await page.getByRole('button', { name: 'Cancel verification' }).click();
  release();
  await expect(page.getByRole('button', { name: 'Choose contract' })).toBeVisible();
  await page.getByRole('button', { name: 'Try a sample verification' }).click();
  await expect(page.getByText('Sample check finished.')).toBeVisible();
  await expect(page.getByText(/FL-999999|Added to Applications/)).toHaveCount(0);
});

test('a busy worker offers retry without showing fabricated findings', async ({ page }) => {
  await page.route('**/api/investigate', route => route.fulfill({ status: 429 }));
  await select(page, 'FL-004821');
  await expect(page.getByText(/service is busy/)).toBeVisible();
  await expect(page.getByLabel('Verification results')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New verification' })).toBeEnabled();
});
