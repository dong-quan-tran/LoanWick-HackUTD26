import { runClaimedInvestigation } from '../../apps/worker/src/investigation/cloud-run.ts';
import { WorkerRunError } from '../../apps/worker/src/errors.ts';
import { createUploadStore } from '../../spacetimedb/transport/upload-store.ts';
import { readAuthorizedDownload } from '../../apps/worker/src/extraction/intake.ts';
import { makeTextPdf } from '../../apps/worker/src/extraction/pdf-text.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { DbConnection } from '../../spacetimedb/bindings/index.ts';
import { createUploadCapability } from '../../spacetimedb/transport/capability.ts';
import { startUploadTestServer } from '../../spacetimedb/tests/upload-https.ts';
import { AnalysisSnapshotSchema } from '@loanwick/contracts';
import { checkCollateralConflicts, checkGroupThreshold } from '@loanwick/analysis';
import { toAnalysisSnapshot, toDatabaseFindings } from '@loanwick/database-adapter';

interface Session { id: string; token: string }
interface Configuration { endpoint: string; database: string; sessions: Session[] }
async function eventually<T>(read: () => T | undefined | false, label: string): Promise<T> {
  const deadline = Date.now() + 5000;
  do { const value = read(); if (value !== undefined && value !== false) return value; await delay(15); } while (Date.now() < deadline);
  throw new Error(`Timed out: ${label}`);
}

test('shared analysis against a real database', { timeout: 60_000 }, async suite => {
  assert.ok(process.env.LOANWICK_BRIDGE_SESSIONS, 'Run npm run test:database with the local server ready');
  const config = JSON.parse(readFileSync(process.env.LOANWICK_BRIDGE_SESSIONS, 'utf8')) as Configuration;
  const endpoint = new URL(config.endpoint);
  assert.ok(endpoint.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname), 'Integration tests require a loopback server');
  const clients: DbConnection[] = [];
  suite.after(() => clients.forEach(c => c.disconnect()));
  function connect(id: string, views: string[]) {
    const session = config.sessions.find(s => s.id === id); assert.ok(session);
    return new Promise<DbConnection>((resolve, reject) => {
      const connection = DbConnection.builder().withUri(config.endpoint).withDatabaseName(config.database).withToken(session.token)
        .onConnect(client => client.subscriptionBuilder().onApplied(() => resolve(client)).onError(ctx => reject(ctx.event)).subscribe(views.map(view => `SELECT * FROM ${view}`)))
        .onConnectError((_ctx, error) => reject(error)).build();
      clients.push(connection);
    });
  }
  const [officer, reviewer, worker] = await Promise.all([
    connect('officer', ['staff_applications', 'staff_collateral', 'staff_jobs', 'staff_findings', 'staff_documents', 'staff_evidence', 'staff_readiness', 'staff_match_candidates', 'my_upload_grants']),
    connect('reviewer', ['staff_applications', 'staff_readiness', 'staff_audit_events']),
    connect('worker', ['my_user', 'worker_available_jobs', 'worker_snapshots', 'worker_job_outcomes', 'worker_upload_grants', 'worker_downloads']),
  ]);
  const app = (id: string) => [...officer.db.staffApplications.iter()].find(a => a.id === id);
  const outcome = (id: string) => [...worker.db.workerJobOutcomes.iter()].find(j => j.id === id);
  async function claim(applicationId: string, runKey: string) {
    await officer.reducers.requestInvestigation({ applicationId, runKey, executionMode: 'fixture' });
    const job = await eventually(() => [...officer.db.staffJobs.iter()].find(j => j.runKey === runKey), 'queued job');
    await worker.reducers.claimInvestigation({ jobId: job.id, leaseSeconds: 90 });
    const raw = await eventually(() => [...worker.db.workerSnapshots.iter()].find(s => s.id === job.id), 'claimed snapshot');
    const snapshot = toAnalysisSnapshot(raw, { assetTypeNamespace: 'legacy_equipment' });
    return { raw, snapshot };
  }
  async function finish(claimed: Awaited<ReturnType<typeof claim>>, results: ReturnType<typeof checkCollateralConflicts>) {
    const findings = await toDatabaseFindings(claimed.snapshot, results);
    await worker.reducers.completeInvestigation({ jobId: claimed.raw.id, claimEpoch: claimed.raw.claimEpoch, findings });
    const terminal = await eventually(() => outcome(claimed.raw.id), 'terminal outcome');
    if (terminal.status === 'succeeded') {
      for (const id of terminal.acceptedFindingIds) {
        await eventually(() => [...officer.db.staffFindings.iter()].find(f => f.id === id && f.jobId === claimed.raw.id && f.isCurrent), 'officer sees the accepted finding revision');
      }
    }
    return terminal;
  }
  const storage = mkdtempSync(join(tmpdir(), 'loanwick-bridge-bytes-'));
  const staged: string[] = [];
  suite.after(() => { for (const path of staged) unlinkSync(path); rmdirSync(storage); });
  async function attach(applicationId: string, suffix: string, type: string, values: Record<string, string | number | boolean>, replacesDocumentId?: string) {
    const bytes = Buffer.from(JSON.stringify({ label: 'SYNTHETIC DEMO DOCUMENT', ...values }, null, 2));
    let extractedIds: string[] = [], storedPath: string | undefined;
    const send = await startUploadTestServer(suite, worker, async input => {
      assert.equal(input.applicationId, applicationId); assert.equal(input.documentType, type);
      assert.deepEqual(input.bytes, bytes); assert.equal(input.sha256, createHash('sha256').update(bytes).digest('hex'));
      const parsed = JSON.parse(input.bytes.toString('utf8')) as Record<string, unknown>;
      assert.equal(parsed.label, 'SYNTHETIC DEMO DOCUMENT'); delete parsed.label;
      assert.deepEqual(parsed, values);
      const evidence = Object.entries(parsed).map(([fieldName, value]) => ({ id: 'analysis-' + suffix + '-' + fieldName,
        excerpt: JSON.stringify(fieldName) + ': ' + JSON.stringify(value), fieldName, fieldValue: String(value), extractionMethod: 'structured', pageNumber: undefined, locator: '$.' + fieldName }));
      extractedIds = evidence.map(e => e.id);
      storedPath = join(storage, input.documentId + '.json');
      writeFileSync(storedPath, input.bytes, { flag: 'wx', mode: 0o600 }); staged.push(storedPath);
      return { replacesDocumentId, displayFilename: suffix + '.json', storageKey: 'analysis-storage-' + suffix, extractionStatus: 'extracted', evidence };
    });
    const capability = await createUploadCapability();
    await officer.reducers.authorizeUpload({ secretHash: capability.secretHash, applicationId, documentType: type, workerUserId: 'worker', maxBytes: bytes.length });
    const grant = await eventually(() => [...officer.db.myUploadGrants.iter()].find(g => g.secretHash === capability.secretHash), 'uploader grant');
    await eventually(() => [...worker.db.workerUploadGrants.iter()].find(g => g.id === grant.id && g.status === 'ready'), 'worker grant');
    const headers = { 'X-Upload-Grant': grant.id, 'X-Upload-Secret': capability.secret, 'X-Application-Id': applicationId, 'X-Document-Type': type, Origin: 'https://loanwick.test' };
    const uploaded = await send(headers, bytes);
    assert.equal(uploaded.status, 201); assert.equal(uploaded.continued, true);
    const documentId = (JSON.parse(uploaded.body) as { documentId: string }).documentId;
    const document = await eventually(() => [...officer.db.staffDocuments.iter()].find(d => d.id === documentId), 'HTTPS document');
    assert.ok(storedPath); assert.deepEqual(readFileSync(storedPath), bytes);
    assert.equal(document.sha256, createHash('sha256').update(readFileSync(storedPath)).digest('hex'));
    assert.equal((await send(headers, bytes)).status, 403, 'Upload capability must not be replayed');
    return extractedIds;
  }
  let acceptedHigh: string;
  let acceptedGroup: string;
  await suite.test('every seeded document hash and evidence excerpt matches a canonical source', async () => {
    const manifest = JSON.parse(readFileSync(new URL('../../fixtures/database/manifest.json', import.meta.url), 'utf8')) as { cases: { number: number; sourcePath: string; paymentSourcePath: string }[]; untrustedPath: string };
    const documents = await eventually(() => { const rows = [...officer.db.staffDocuments.iter()]; return rows.length === 17 ? rows : undefined; }, 'all seed documents');
    const sources = new Map<string, string>();
    for (const entry of manifest.cases) {
      sources.set(`demo-doc-${entry.number}`, readFileSync(new URL('../../' + entry.sourcePath, import.meta.url), 'utf8'));
      sources.set(`demo-payment-doc-${entry.number}`, readFileSync(new URL('../../' + entry.paymentSourcePath, import.meta.url), 'utf8'));
    }
    sources.set('demo-doc-untrusted-text', readFileSync(new URL('../../' + manifest.untrustedPath, import.meta.url), 'utf8'));
    for (const document of documents) {
      const source = sources.get(document.id); assert.ok(source, 'Canonical source exists');
      assert.equal(document.sha256, createHash('sha256').update(source).digest('hex'));
      assert.match(source, /SYNTHETIC DEMO DOCUMENT/);
    }
    const evidence = [...officer.db.staffEvidence.iter()];
    assert.equal(evidence.length, 23);
    for (const item of evidence) {
      const source = sources.get(item.documentId); assert.ok(source, `Source document ${item.id}`); assert.ok(source.includes(item.excerpt), `Source excerpt ${item.id}`);
      assert.equal(item.pageNumber, undefined);
      assert.match(item.locator ?? '', /^line [1-9][0-9]*$/);
      const line = source.split('\n')[Number(item.locator!.slice(5)) - 1];
      assert.ok(line?.includes(item.excerpt), `Source locator ${item.id}`);
      if (item.fieldName === 'exclusiveOwnershipClaim') { assert.equal(item.fieldValue, 'true'); assert.match(item.excerpt, /claims exclusive ownership/); }
      if (item.fieldName === 'amountCents' || item.fieldName === 'currency') assert.ok(item.excerpt.includes(item.fieldValue!));
    }
  });
  await suite.test('fresh seed produces a supported ownership conflict without extra uploads', async () => {
    const claimed = await claim('demo-case-1', 'analysis-seed');
    AnalysisSnapshotSchema.parse(claimed.snapshot);
    assert.equal('borrowerUserId' in claimed.snapshot.applications[0], false);
    const findings = checkCollateralConflicts(claimed.snapshot);
    assert.equal(findings.length, 1); assert.equal(findings[0].evidenceState, 'contradicted'); assert.equal(findings[0].severity, 'high');
    const terminal = await finish(claimed, findings);
    assert.equal(terminal.status, 'succeeded'); assert.equal(terminal.acceptedFindingIds.length, 1);
    acceptedHigh = terminal.acceptedFindingIds[0];
  });
  await suite.test('real ownership evidence produces a stored high conflict through the shared check', async () => {
    for (const n of [1, 2]) {
      const id = `demo-case-${n}`, before = app(id)!.collateralRevision;
      const evidenceIds = await attach(id, `ownership-${n}`, 'collateral_schedule', { identifier: 'FL-004821', exclusiveOwnershipClaim: true }, `demo-doc-${n}`);
      const updated = await eventually(() => { const a = app(id); return a && a.collateralRevision > before ? a : undefined; }, 'new collateral revision');
      await officer.reducers.recordCollateralClaim({ id: `demo-collateral-${n}`, applicationId: id, expectedCollateralRevision: updated.collateralRevision,
        identifier: 'FL-004821', normalizedIdentifier: 'FL-004821', description: 'Synthetic forklift', active: true, exclusiveOwnershipClaim: true, evidenceIds });
    }
    const claimed = await claim('demo-case-1', 'analysis-supported');
    const findings = checkCollateralConflicts(claimed.snapshot);
    assert.equal(findings.length, 1); assert.equal(findings[0].severity, 'high'); assert.equal(findings[0].evidenceIds.length, 4);
    const terminal = await finish(claimed, findings); assert.equal(terminal.status, 'succeeded');
    assert.deepEqual(terminal.acceptedFindingIds, [acceptedHigh]);
    const stored = await eventually(() => [...officer.db.staffFindings.iter()].find(f => f.id === acceptedHigh), 'persisted high finding');
    assert.equal(stored.type, 'collateral_conflict'); assert.equal(stored.isCurrent, true);
    assert.deepEqual([...stored.evidenceIds].sort(), [...findings[0].evidenceIds].sort());
  });
  await suite.test('a repeated real check refreshes the same finding instead of duplicating it', async () => {
    const claimed = await claim('demo-case-1', 'analysis-repeat');
    const terminal = await finish(claimed, checkCollateralConflicts(claimed.snapshot));
    assert.equal(terminal.status, 'succeeded'); assert.deepEqual(terminal.acceptedFindingIds, [acceptedHigh]);
    assert.equal([...officer.db.staffFindings.iter()].filter(f => f.type === 'collateral_conflict').length, 1);
  });
  await suite.test('related-case changes reject completion even when the reducer resolves', async () => {
    const claimed = await claim('demo-case-1', 'analysis-stale');
    const findings = checkCollateralConflicts(claimed.snapshot);
    const related = await eventually(() => { const a = app('demo-case-2'); return a; }, 'related case');
    await reviewer.reducers.changePaymentInstructions({ applicationId: related.id, expectedPaymentRevision: related.paymentRevision,
      syntheticAccountToken: 'demo_account_2', maskedDisplay: '**** 2026', beneficiaryName: 'Synthetic updated beneficiary', evidenceIds: ['demo-payment-evidence-2'] });
    const terminal = await finish(claimed, findings);
    assert.equal(terminal.status, 'failed'); assert.equal(terminal.errorCode, 'STALE_RESULTS'); assert.deepEqual(terminal.acceptedFindingIds, []);
    const current = [...worker.db.workerSnapshots.iter()].find(s => s.id === claimed.raw.id);
    if (current) assert.throws(() => toAnalysisSnapshot(current, { assetTypeNamespace: 'legacy_equipment' }), /stale/);
    assert.equal([...officer.db.staffFindings.iter()].filter(f => f.type === 'collateral_conflict').length, 1);
  });
  await suite.test('fresh seed produces the confirmed-group finding without extra uploads', async () => {
    const claimed = await claim('demo-case-5', 'analysis-group-seeded');
    const findings = checkGroupThreshold(claimed.snapshot);
    assert.equal(findings.length, 1); assert.equal(findings[0].facts.totalCents, 115_000_000);
    const terminal = await finish(claimed, findings);
    assert.equal(terminal.status, 'succeeded'); assert.equal(terminal.acceptedFindingIds.length, 1);
    acceptedGroup = terminal.acceptedFindingIds[0];
  });
  await suite.test('authorized amount evidence enables a real stored confirmed-group finding', async () => {
    for (const n of [5, 6]) {
      const id = `demo-case-${n}`;
      const evidenceIds = await attach(id, `group-${n}`, 'supporting_document', { amountCents: Number(app(id)!.amountCents), currency: 'USD', confirmedGroup: 'SYNTH-CEDAR' });
      await officer.reducers.recordEntity({ id: `analysis-entity-${n}`, applicationId: id, name: `Synthetic group ${n}`, normalizedName: `synthetic group ${n}`, evidenceIds });
    }
    await officer.reducers.createMatchCandidate({ id: 'analysis-group-link', leftEntityId: 'analysis-entity-5', rightEntityId: 'analysis-entity-6', matchedAttributes: ['shared_parent'], similarityScore: 10000 });
    await reviewer.reducers.reviewMatchCandidate({ candidateId: 'analysis-group-link', decision: 'confirmed_related', rationale: 'Reviewed synthetic common ownership and request amounts' });
    const claimed = await claim('demo-case-5', 'analysis-group-supported');
    const findings = checkGroupThreshold(claimed.snapshot);
    assert.equal(findings.length, 1); assert.equal(findings[0].facts.totalCents, 115_000_000);
    const terminal = await finish(claimed, findings); assert.equal(terminal.status, 'succeeded'); assert.equal(terminal.acceptedFindingIds.length, 1);
    assert.deepEqual(terminal.acceptedFindingIds, [acceptedGroup]);
    const stored = await eventually(() => [...officer.db.staffFindings.iter()].find(f => f.id === terminal.acceptedFindingIds[0]), 'group finding');
    assert.equal(stored.type, 'group_review_required'); assert.match(stored.explanation, /115000000/);
  });
  await suite.test('shared office addresses produce no concern through the real worker scope', async () => {
    const claimed = await claim('demo-case-3', 'analysis-negative');
    const findings = [...checkCollateralConflicts(claimed.snapshot), ...checkGroupThreshold(claimed.snapshot)];
    assert.deepEqual(findings, []); assert.equal((await finish(claimed, findings)).status, 'succeeded');
  });
  await suite.test('private PDF bytes become cited findings across sessions and corrections invalidate the result', async t => {
    const root = mkdtempSync(join(tmpdir(), 'loanwick-upload-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = createUploadStore(root);
    const send = await startUploadTestServer(t, worker, async input => {
      const stored = await store(input);
      assert.deepEqual(readAuthorizedDownload(root, stored.storageKey, input.applicationId), input.bytes);
      assert.throws(() => readAuthorizedDownload(root, stored.storageKey, 'other-application'));
      return stored;
    }, root);
    async function upload(applicationId: string, identifier: string, documentType: string, replaces?: string) {
      const bytes = makeTextPdf(['SYNTHETIC DEMO DOCUMENT', 'Equipment serial number: ' + identifier,
        'Demo borrower claims sole and exclusive ownership of the listed equipment.']);
      const { secretHash, secret } = await createUploadCapability();
      await officer.reducers.authorizeUpload({ secretHash, applicationId, documentType, workerUserId: 'worker', maxBytes: bytes.length });
      const grant = await eventually(() => [...worker.db.workerUploadGrants.iter()].find(g => g.secretHash === secretHash), 'worker grant');
      const headers = { 'X-Upload-Grant': grant.id, 'X-Upload-Secret': secret, 'X-Application-Id': applicationId,
        'X-Document-Type': documentType, 'Content-Type': 'application/pdf', Origin: 'https://loanwick.test' };
      const response = await send(headers, bytes);
      assert.equal(response.status, 201);
      const { documentId } = JSON.parse(response.body) as { documentId: string };
      const doc = await eventually(() => [...officer.db.staffDocuments.iter()].find(d => d.id === documentId), 'saved schedule');
      assert.equal(doc.applicationId, applicationId);
      assert.equal(doc.sha256, createHash('sha256').update(bytes).digest('hex'));
      assert.equal(doc.version, replaces ? 2 : 1);
      const ticket = await createUploadCapability();
      await reviewer.reducers.authorizeDownload({ documentId, version: doc.version, secretHash: ticket.secretHash, ttlSeconds: 30 });
      await eventually(() => [...worker.db.workerDownloads.iter()].some(g => g.secretHash === ticket.secretHash), 'download authorized');
      const retrieve = () => send({ 'X-Download-Secret': ticket.secret }, Buffer.alloc(0), 'POST', '/documents/original');
      const original = await retrieve();
      assert.equal(original.status, 200);
      assert.deepEqual(Buffer.from(original.body, 'latin1'), bytes);
      assert.equal((await retrieve()).status, 403);
      await eventually(() => [...reviewer.db.staffAuditEvents.iter()].some(e => e.action === 'original_accessed' &&
        e.applicationId === applicationId && e.safeDetails === documentId + ' v' + doc.version), 'original access audit');

      assert.equal('storageKey' in doc, false);
      assert.equal((await send(headers, bytes)).status, 403);
      const evidence = [...officer.db.staffEvidence.iter()].filter(e => e.documentId === doc.id);
      assert.equal(evidence.length, 2);
      assert.ok(evidence.every(e => e.pageNumber === 1 && e.documentVersion === doc.version && e.extractionMethod === 'pdf_text'));
      const serial = evidence.find(e => e.fieldName === 'identifier');
      assert.equal(serial?.fieldValue, identifier);
      assert.ok(evidence.some(e => e.fieldName === 'exclusiveOwnershipClaim' && e.fieldValue === 'true'));
      return { doc, evidence };
    }
    async function schedule(applicationId: string, identifier: string, replaces?: string) {
      const { doc } = await upload(applicationId, identifier, 'collateral_schedule', replaces);
      const input = { applicationId, documentId: doc.id, expectedCollateralRevision: app(applicationId)!.collateralRevision,
        replacesClaimId: replaces ? 'schedule-' + replaces : undefined };
      if (replaces) {
        await assert.rejects(officer.reducers.confirmSchedule({ ...input, replacesClaimId: undefined }), /STALE_REVIEW/);
        await assert.rejects(officer.reducers.confirmSchedule({ ...input, expectedCollateralRevision: 0 }), /STALE_REVIEW/);
        assert.ok([...officer.db.staffDocuments.iter()].some(d => d.id === replaces && d.current));
      }
      await officer.reducers.confirmSchedule(input);
      await officer.reducers.confirmSchedule(input);
      const active = [...officer.db.staffCollateral.iter()].filter(c => c.applicationId === applicationId && c.active);
      assert.deepEqual(active.map(c => c.identifier), [identifier]);
      if (replaces) assert.ok([...officer.db.staffDocuments.iter()].some(d => d.id === replaces && !d.current));
      return doc;
    }
    // Attaching supporting evidence alone must never establish a claim.
    const supporting = await upload('demo-case-3', 'LW-3100', 'supporting_document');
    const initial = await claim(supporting.doc.applicationId, 'lw03-supporting');
    assert.ok(initial.snapshot.documents.some(d => d.id === supporting.doc.id));
    assert.ok(initial.snapshot.evidence.some(e => e.documentId === supporting.doc.id));
    assert.equal(initial.snapshot.collateral.some(c => c.identifier === 'LW-3100'), false);
    assert.equal((await finish(initial, checkCollateralConflicts(initial.snapshot))).status, 'succeeded');
    const first = await schedule('demo-case-3', 'LW-3100');
    const second = await schedule('demo-case-4', 'LW-3100');
    const run = await claim(first.applicationId, 'lw03-shared');
    assert.deepEqual(run.raw.sources.map(s => s.applicationId), [second.applicationId]);
    const conflicts = checkCollateralConflicts(run.snapshot);
    assert.equal(conflicts.length, 1);
    const saved = await finish(run, conflicts);
    assert.equal(saved.status, 'succeeded');
    const other = await connect('reviewer', ['staff_jobs', 'staff_documents', 'staff_findings', 'staff_evidence']);
    const find = () => [...other.db.staffFindings.iter()].find(f => f.id === saved.acceptedFindingIds[0]);
    const scope = (id: string) => [...other.db.staffJobs.iter()].find(j => j.id === id)?.comparison;
    const before = scope(run.raw.id);
    assert.deepEqual(before, { version: run.raw.id + '-' + run.raw.claimEpoch, total: 7, compared: 4,
      matched: 1, skipped: 0, targetComparable: true, current: true });
    const current = find();
    assert.ok(current?.isCurrent);
    assert.equal(current.type, 'collateral_conflict');
    const citations = [...other.db.staffEvidence.iter()].filter(e => current.evidenceIds.includes(e.id));
    assert.equal(citations.length, 4);
    for (const doc of [first, second]) {
      assert.ok([...other.db.staffDocuments.iter()].some(d => d.id === doc.id && d.sha256 === doc.sha256));
      assert.ok(citations.some(e => e.documentId === doc.id && e.excerpt.includes('LW-3100') && e.locator === 'page 1 line 2'));
    }
    await officer.reducers.requestInvestigation({ applicationId: first.applicationId, runKey: 'lw05-notes', executionMode: 'live' });
    const notesJob = await eventually(() => [...officer.db.staffJobs.iter()].find(j => j.runKey === 'lw05-notes'), 'notes job');
    await worker.reducers.claimInvestigation({ jobId: notesJob.id, leaseSeconds: 90 });
    const notesClaim = await eventually(() => [...worker.db.workerSnapshots.iter()].find(j => j.id === notesJob.id), 'notes claim');
    const notesFindings = await toDatabaseFindings(run.snapshot, conflicts);
    const note = { findingKey: notesFindings[0]!.deduplicationKey, evidenceIds: current.evidenceIds, text: 'Confirm the shared equipment ID.' };
    await worker.reducers.completeInvestigation({ jobId: notesJob.id, claimEpoch: notesClaim.claimEpoch,
      findings: notesFindings, modelId: 'synthetic-model', provider: {
        model: 'synthetic-model', outcome: 'succeeded', durationMs: 12, explanations: [note],
      } });
    const report = await eventually(() => [...other.db.staffJobs.iter()].find(j => j.id === notesJob.id)?.provider, 'reviewer sees provider report');
    assert.deepEqual(report.explanations, [note]);
    assert.equal(report.durationMs, 12);
    await officer.reducers.requestInvestigation({ applicationId: first.applicationId, runKey: 'lw05-offline', executionMode: 'live' });
    await eventually(() => [...worker.db.workerAvailableJobs.iter()].some(j => j.status === 'queued'), 'queued live check');
    const offline = await runClaimedInvestigation({
      client: Object.assign(worker, { subscriptionReady: true }),
      config: { executionMode: 'live', nvidiaModel: 'synthetic-model', nvidiaApiKey: '', nvidiaBaseUrl: 'https://example.invalid',
        maxTokens: 512, temperature: 0, maxSteps: 8, timeoutMs: 5000, uploadDir: root },
      signal: new AbortController().signal,
      investigate: async () => { throw new WorkerRunError('PROVIDER_ERROR', 'simulated outage'); },
    });
    assert.equal(offline.outcome, 'succeeded');
    assert.equal(offline.findings.length, 1);
    assert.deepEqual(offline.findings[0]?.evidenceIds.slice().sort(), current.evidenceIds.slice().sort());
    assert.equal(offline.drafts.length, 1);
    const requestId = offline.drafts[0]!.requestId;
    await eventually(() => [...other.db.staffJobs.iter()].some(j => j.id === offline.jobId &&
      j.provider?.outcome === 'MODEL_UNAVAILABLE' && j.provider.explanations.length === 0), 'saved provider outage');
    await schedule(second.applicationId, 'LW-3200', second.id);
    await assert.rejects(officer.reducers.sendClarification({ requestId }), /INVALID_STATE/);
    await eventually(() => find()?.isCurrent === false, 'reviewer sees stale conflict before rerun');
    const rerun = await claim(first.applicationId, 'lw03-corrected');
    assert.deepEqual(rerun.raw.sources, []);
    assert.deepEqual(checkCollateralConflicts(rerun.snapshot), []);
    assert.equal((await finish(rerun, [])).status, 'succeeded');
    assert.equal(find()?.isCurrent, false);
    await eventually(() => scope(rerun.raw.id)?.current === true, 'fresh comparison visible');
    assert.equal(scope(run.raw.id)?.current, false);
    assert.equal(scope(run.raw.id)?.matched, 1);
    assert.equal(scope(rerun.raw.id)?.matched, 0);
    assert.equal(scope(rerun.raw.id)?.compared, 4);
    assert.notEqual(scope(rerun.raw.id)?.version, before.version);
    // A nonmatching case enters the comparable portfolio during the next job.
    const pending = await claim(first.applicationId, 'lw03-membership');
    await schedule('demo-case-6', 'LW-3300');
    assert.equal((await finish(pending, [])).errorCode, 'STALE_RESULTS');
    await eventually(() => scope(rerun.raw.id)?.current === false, 'prior no-match is stale');
    const expanded = await claim(first.applicationId, 'lw03-expanded');
    assert.deepEqual(expanded.raw.sources, []);
    assert.equal((await finish(expanded, [])).status, 'succeeded');
    await eventually(() => scope(expanded.raw.id)?.compared === 5, 'added member counted once');
  });
});
