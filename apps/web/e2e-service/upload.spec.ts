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
  await expect(page.locator('section[aria-label="Verification results"] details')).toHaveCount(3);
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

async function verifyPdf(page: Page, buffer: Buffer) {
  await page.route('**/api/investigate', async route => route.fulfill({ response: await route.fetch({ url: api }) }));
  await page.goto('/verify');
  await page.getByLabel('Loan contract', { exact: true }).setInputFiles({ name: 'terms.pdf', mimeType: 'application/pdf', buffer });
  await page.getByRole('button', { name: 'Verify contract', exact: true }).click();
}

test('shows passages and digest even without a portfolio finding', async ({ page }) => {
  await verifyPdf(page, makeTextPdf(['Business name: Example Demo', 'identifier: FL-999999', 'amountCents: 300']));
  await page.getByText('Source passages').click();
  await expect(page.locator('code').filter({ hasText: /^[a-f0-9]{64}$/ })).toBeVisible();
  const passage = page.locator('blockquote').filter({ hasText: 'identifier: FL-999999' });
  await expect(passage).toContainText(/page 1 line 2/i);
});

test('two serials require confirmation and both original passages remain visible', async ({ page }) => {
  await verifyPdf(page, makeTextPdf(['identifier: FL-999999', 'identifier: FL-004821']));
  await expect(page.getByRole('heading', { name: 'Verification incomplete' })).toBeVisible();
  await expect(page.getByText(/Review required for Equipment ID/)).toBeVisible();
  await expect(page.getByText('identifier: FL-999999')).toBeVisible();
  await expect(page.getByText('identifier: FL-004821')).toBeVisible();
  await expect(page.getByText(/not added to Applications/)).toBeVisible();
  await expect(page.getByText(/No equipment conflict flagged/)).toHaveCount(0);
});

test('amount disagreement blocks submission even if the serial is comparable', async ({ page }) => {
  await verifyPdf(page, makeTextPdf(['identifier: FL-999999', 'amountCents: 200', 'amountCents: 300']));
  await expect(page.getByText(/Review required for Loan amount/)).toBeVisible();
  await expect(page.getByText(/3 of 8 synthetic demo loans/)).toBeVisible();
  await expect(page.getByText(/not added to Applications/)).toBeVisible();
});

test('a locked PDF gives a recovery step instead of a comparison', async ({ page }) => {
  const { readFileSync } = await import('node:fs');
  await verifyPdf(page, readFileSync('../worker/tests/locked.pdf'));
  await expect(page.getByText(/Upload an unlocked copy/).first()).toBeVisible();
  await expect(page.getByLabel('Verification results')).toHaveCount(0);
});

test('a mismatched source digest prevents submission', async ({ page }) => {
  await page.route('**/api/investigate', async route => {
    const body = await (await route.fetch({ url: api })).json();
    body.case.documents[0].sha256 = '0'.repeat(64);
    await route.fulfill({ json: body });
  });
  await select(page, 'FL-999999');
  await expect(page.getByText(/citations do not match/).first()).toBeVisible();
  await expect(page.getByLabel('Verification results')).toHaveCount(0);
});

test('Word support follows the worker setting and cites the original paragraph', async ({ page }) => {
  await page.route('**/api/investigate', async route => route.fulfill({ response: await route.fetch({ url: api }) }));
  await page.goto('/verify');
  await page.getByLabel('Loan contract', { exact: true }).setInputFiles('../worker/tests/schedule.docx');
  await page.getByRole('button', { name: 'Verify contract', exact: true }).click();
  if (process.env.LOANWICK_DOCX !== '1') {
    await expect(page.getByText(/Word processing is disabled/).first()).toBeVisible();
    return;
  }
  await page.getByText('Source passages').click();
  await expect(page.getByText(/paragraph 2 · Docx/)).toBeVisible();
});

test('a scan never gets an automatic clearance', async ({ page }) => {
  const { readFileSync } = await import('node:fs');
  await verifyPdf(page, readFileSync('../worker/tests/scan.pdf'));
  if (process.env.LOANWICK_OCR === '1') {
    await expect(page.getByText(/Review required for OCR transcription/)).toBeVisible();
    await expect(page.getByText(/page 1 line .*Pdf ocr/).first()).toBeVisible();
  } else {
    await expect(page.getByText(/Upload a PDF with selectable text/).first()).toBeVisible();
  }
  await expect(page.getByText('Added to Applications for review.')).toHaveCount(0);
});

for (const valid of [true, false]) {
  test(`a ${valid ? 'supported' : 'foreign'} AI citation keeps the deterministic sources visible`, async ({ page }) => {
    await page.route('**/api/investigate', async route => {
      const data = await (await route.fetch({ url: api })).json();
      const text = 'Compare the schedule with the purchase receipt.';
      const explanations = data.findings.map((finding: { id: string; evidenceIds: string[] }) => ({
        findingKey: finding.id, text, evidenceIds: valid ? finding.evidenceIds : ['ev-unrelated'],
      }));
      await route.fulfill({ json: { ...data, executionMode: 'live', model: 'synthetic-model', assistantSummary: text,
        provider: { model: 'synthetic-model', outcome: 'succeeded', durationMs: 12, explanations } } });
    });
    await select(page, 'FL-004821');
    await page.locator('section[aria-label="Verification results"] summary').first().click();
    await expect(page.locator('cite').filter({ hasText: 'Northline' }).first()).toBeVisible();
    if (valid) {
      await page.getByText('AI explanation · synthetic-model').first().click();
      await expect(page.getByText('Compare the schedule with the purchase receipt.').first()).toBeVisible();
    } else {
      await expect(page.getByText(/AI explanation unavailable/)).toBeVisible();
      await expect(page.getByText(/purchase receipt|ev-unrelated/)).toHaveCount(0);
    }
  });
}
