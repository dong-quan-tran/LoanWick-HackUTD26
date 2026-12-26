import { caseTimeline } from './case-timeline';
import { FindingExplanation } from './components/FindingExplanation';
import { ComparisonScope } from './components/ComparisonScope';
import { useEffect, useRef, useState, useId } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams, useLocation } from 'react-router';
import type { BorrowerCaseView, CheckType, ClarificationRequest, DocumentMetadata, DomainError, PresentedFinding, OperationResult, PortfolioItem, StaffCaseView } from '@loanwick/contracts/domain';
import { CHECK_TYPES } from '@loanwick/contracts/domain';
import { Icon } from './components/Icon';
import { correlationId, readable } from './adapters/types';
import type { BorrowerApplicationSummary, FrontendAdapter, SessionState } from './adapters/types';
import styles from './App.module.css';
import motion from './motion.module.css';
import { ContractVerification } from './ContractVerification';
import { WorkspaceShell } from './components/WorkspaceShell';
import { PortfolioSummary } from './components/PortfolioSummary';
import { summarizePortfolio, nextAction, workQueue } from './portfolio';
import { presentCaseFinding, presentCaseEvidence, evidenceStateLabel, citedDocumentVersions } from './case-evidence';

const money = (cents: number, currency: string) => new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
const time = (value: string) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const checkNames: Record<CheckType, string> = { collateral_review: 'Collateral review', document_consistency_review: 'Document consistency', payment_verification: 'Payment verification' };
const reasonNames: Record<string, string> = { INVESTIGATION_MISSING: 'Run an investigation before release.', INVESTIGATION_STALE: 'Inputs changed. Run a fresh investigation.', INVESTIGATION_PENDING: 'An investigation is still running.', CLARIFICATION_PENDING: 'A borrower clarification is still open.', BLOCKING_FINDINGS: 'Resolve or escalate the blocking concern through human review.', ALREADY_RELEASED: 'A simulated release already exists.', INVALID_STAGE: 'This application is not in a release-eligible stage.', PAYMENT_EVIDENCE_REQUIRED: 'Select current payment evidence.' };

function Badge({ value, children }: { value: string; children?: ReactNode }) {
  return <span className={`${styles.badge} ${styles[`status_${value}`] ?? ''}`}>{children ?? readable(value)}</span>;
}
function Empty({ title, children }: { title: string; children: ReactNode }) { return <div className={styles.empty}><Icon name="document" size={26} /><h3>{title}</h3><p>{children}</p></div>; }
function Feedback({ error, message }: { error?: boolean; message: string }) { return <div className={error ? styles.error : styles.notice} role={error ? 'alert' : 'status'}><Icon name={error ? 'alert' : 'check'} /><span>{message}</span></div>; }
function useAction() {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean } | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const run = async <T,>(task: () => Promise<OperationResult<T>>, message: string): Promise<T | undefined> => {
    if (pending) return; setPending(true); setFeedback(null);
    try {
      const result = await task();
      if (!alive.current) return;
      if (result.ok) { setFeedback({ message }); return result.value; }
      setFeedback({ message: `${result.error.message} Reference: ${result.error.correlationId}`, error: true });
    } catch (e) { if (alive.current) setFeedback({ message: e instanceof Error ? e.message : 'The operation could not be confirmed. Refresh before retrying.', error: true }); }
    finally { if (alive.current) setPending(false); }
  };
  return { pending, run, feedback, clear: () => setFeedback(null), element: feedback && <Feedback {...feedback} /> };
}

export function App({ adapter }: { adapter: FrontendAdapter }) {
  const route = useLocation();
  const [session, setSession] = useState<SessionState>({ status: 'connecting', user: null, message: null });
  useEffect(() => adapter.subscribeSession(setSession), [adapter]);
  if (route.pathname === '/verify' && session.user?.role !== 'borrower' && session.user?.role !== 'reviewer') {
    return <ContractVerification adapter={adapter} session={session} />;
  }
  return <WorkspaceApp adapter={adapter} session={session} />;
}

function WorkspaceApp({ adapter, session }: { adapter: FrontendAdapter; session: SessionState }) {
  const route = useLocation();
  useEffect(() => { document.getElementById('main')?.focus({ preventScroll: true }); }, [route.pathname]);
  const selectedCase = route.pathname.match(/\/(?:cases|borrower)\/([^/]+)/)?.[1] ?? session.defaultApplicationId ?? 'app-excavator-a';
  return <WorkspaceShell adapter={adapter} session={session} applicationId={selectedCase}>
    <main id="main" tabIndex={-1} className={styles.main}>
      {adapter.startupNotice && <Feedback message={adapter.startupNotice} />}
      {session.status !== 'connected' && <div className={styles.connectionWarning}><Feedback error message={session.message ?? 'Connecting to the authorized session…'} /><button onClick={() => adapter.retry()}><Icon name="refresh" />Retry connection</button></div>}
      {session.user ? <Routes key={session.user.id}>
        <Route path="/applications" element={session.user.role === 'borrower' ? <Navigate replace to={`/borrower/${selectedCase}`} /> : <Portfolio adapter={adapter} />} />
        <Route path="/cases/:applicationId" element={session.user.role === 'borrower' ? <Forbidden /> : <CaseWorkspace adapter={adapter} role={session.user.role} />} />
        <Route path="/borrower/:applicationId" element={session.user.role === 'borrower' ? <BorrowerWorkspace adapter={adapter} /> : <Forbidden />} />
        <Route path="/" element={<Navigate replace to={session.user.role === 'borrower' ? `/borrower/${session.defaultApplicationId ?? selectedCase}` : '/applications'} />} />
        <Route path="/verify" element={<Navigate replace to={session.user.role === 'borrower' ? `/borrower/${selectedCase}` : '/applications'} />} />
        <Route path="*" element={<Empty title="Page not found">Open Applications to choose a case.</Empty>} />
      </Routes> : adapter.mode === 'live' ? <LiveSetup adapter={adapter} /> : <div className={styles.loading}>Loading workspace…</div>}
    </main>
  </WorkspaceShell>;
}

function Forbidden() { return <Empty title="This view is unavailable">Your current session does not have access. Return to your permitted application.</Empty>; }
function Portfolio({ adapter }: { adapter: FrontendAdapter }) {
  const [items, setItems] = useState<PortfolioItem[] | null>(null); const [error, setError] = useState<DomainError | null>(null);
  const [query, setQuery] = useState(''); const [stage, setStage] = useState('all'); const [findingFilter, setFindingFilter] = useState('all');
  useEffect(() => adapter.subscribePortfolio(value => { setItems(value); setError(null); }, e => { setItems(null); setError(e); }), [adapter]);
  const totals = items ? summarizePortfolio(items) : null;
  const filtered = items && workQueue(items).filter(i => i.application.businessName.toLowerCase().includes(query.toLowerCase()) && (stage === 'all' || i.application.stage === stage) && (findingFilter === 'all' || (findingFilter === 'open' ? i.openFindingCount > 0 : i.openFindingCount === 0)));
  return <><div className={styles.pageTitle}><div><h1>Applications</h1><p>Changed cases and open concerns appear first.</p></div><span className={styles.recordCount}>{items?.length ?? '—'} applications</span></div>
    {error && <Feedback error message={error.message} />}
    {!error && <PortfolioSummary items={items} />}
    <section className={`${styles.surface} ${styles.portfolio} ${motion.enter}`} aria-label="Application portfolio"><div className={styles.filters}><label className={styles.search}><Icon name="search" size={18} /><input aria-label="Search applications" placeholder="Search businesses" value={query} onChange={e => setQuery(e.target.value)} /></label><label>Stage<select aria-label="Filter by stage" value={stage} onChange={e => setStage(e.target.value)}><option value="all">All stages</option>{['submitted', 'reviewing', 'clarification_needed', 'ready_for_release', 'released_demo'].map(v => <option key={v} value={v}>{readable(v)}</option>)}</select></label><label>Concerns<select aria-label="Filter by concerns" value={findingFilter} onChange={e => setFindingFilter(e.target.value)}><option value="all">All applications</option><option value="open">Open concerns</option><option value="clear">No open concerns</option></select></label></div>
      <div className={styles.tableScroll} tabIndex={0} role="region" aria-label="Scrollable applications"><table><thead><tr><th>Business</th><th>Requested amount</th><th>Stage</th><th>Open concerns</th><th>Last investigation</th><th><span className={styles.srOnly}>Open case</span></th></tr></thead><tbody>{filtered?.map(({ application: a, openFindingCount, lastInvestigationStatus, next }) => <tr key={a.id}><td><Link className={styles.businessLink} to={`/cases/${a.id}`}>{a.businessName}</Link><small className={styles.queueAction}>{next.label}</small></td><td className={styles.numeric}><span>{money(a.amountCents, a.currency)}</span><span className={styles.amountTrack} aria-hidden="true"><span className={`${styles.amountFill} ${motion.grow}`} style={{ width: `${(a.amountCents / (totals?.currencies.find(total => total.currency === a.currency)?.maxCents || 1)) * 100}%` }} /></span></td><td><Badge value={a.stage} /></td><td>{openFindingCount ? <span className={`${styles.concernPill} ${styles.concernOpen}`}><span aria-hidden="true" />{openFindingCount} open</span> : <span className={`${styles.concernPill} ${styles.concernClear}`}><Icon name="check" size={12} />Clear<span className={styles.srOnly}> · No open concerns</span></span>}</td><td>{lastInvestigationStatus ? <Badge value={lastInvestigationStatus} /> : <span className={styles.muted}>Not run</span>}</td><td><Link className={styles.iconLink} aria-label={`Open ${a.businessName}`} to={`/cases/${a.id}`}><Icon name="arrow" size={18} /></Link></td></tr>)}</tbody></table></div>
      {!items && !error && <div className={styles.loading}>Loading applications…</div>}{filtered?.length === 0 && <Empty title="No matching applications">Try another business name or clear the filters.</Empty>}
    </section></>;
}

function CaseWorkspace({ adapter, role }: { adapter: FrontendAdapter; role: string }) {
  const { applicationId = '' } = useParams(); const [params, setParams] = useSearchParams(); const requestedTab = params.get('tab'); const tab = requestedTab && ['evidence', 'clarification', 'review', 'activity', 'summary'].includes(requestedTab) ? requestedTab : 'evidence';
  const [view, setView] = useState<StaffCaseView | null>(null); const [error, setError] = useState<DomainError | null>(null); const [selected, setSelected] = useState<string | null>(null);
  const action = useAction();
  useEffect(() => { setView(null); setError(null); setSelected(null); return adapter.subscribeCase(applicationId, v => { setView(v); setError(null); }, e => { setView(null); setError(e); }); }, [adapter, applicationId]);
  if (error) return <><Link to="/applications">Back to applications</Link><Feedback error message={error.message} /></>;
  if (!view) return <div className={styles.loading}>Loading case and evidence…</div>;
  const app = view.application; const finding = view.findings.find(f => f.id === selected) ?? view.findings.find(f => f.status !== 'resolved') ?? view.findings[0] ?? null;
  const latestComparison = [...view.investigations].reverse().find(j => j.status === 'succeeded' && j.comparison);
  const lastJob = view.investigations.at(-1); const released = !!view.release;
  const next = nextAction({
    application: app, openFindingCount: view.findings.filter(f => f.status !== 'resolved').length,
    lastInvestigationStatus: lastJob?.status ?? null, reasons: view.readiness.reasons.map(r => r.code),
    requestStates: view.clarificationRequests.map(r => r.state),
  });
  const officerNeeded = role !== 'officer' && (next.tab === 'investigate' || next.request === 'draft');
  const investigate = () => void action.run(() => adapter.requestInvestigation({ applicationId, executionMode: adapter.mode, correlationId: correlationId() }), 'Investigation requested. Follow its actual progress in Activity & audit.');
  const goNext = () => {
    if (next.tab === 'investigate') {
      investigate();
      return;
    }
    const request = view.clarificationRequests.find(r => r.state === next.request);
    if (next.tab === 'evidence') setSelected(view.findings.find(f => f.status !== 'resolved')?.id ?? null);
    setParams(request ? { tab: next.tab, finding: request.findingId } : { tab: next.tab });
    document.getElementById('case-tab-' + next.tab)?.focus();
  };
  const findingInfo = finding ? presentCaseFinding(finding) : null;
  return <>
    <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link to="/applications">Applications</Link><span>/</span><span>{app.businessName}</span></nav>
    <div className={styles.pageTitle}><div><h1>{app.businessName}</h1><div className={styles.caseMeta}><span>{app.id}</span><span>{money(app.amountCents, app.currency)} requested</span><Badge value={app.stage} /></div></div><button className={styles.primary} disabled={role !== 'officer' || released || app.stage === 'draft' || action.pending || (lastJob?.status === 'running' || lastJob?.status === 'queued')} onClick={investigate}><Icon name="search" size={18} />{action.pending ? 'Investigating…' : lastJob ? 'Run investigation again' : 'Investigate case'}</button></div>
    {action.element}
    <div className={styles.readinessStrip}><Icon name={released ? 'check' : 'shield'} /><div><strong>{released ? 'Simulated release recorded' : view.readiness.eligibleByPolicy ? 'Checks are current' : 'Release is blocked'}</strong><span>{released ? 'This case is locked against further input changes.' : view.readiness.reasons.some(r => r.code === 'INVESTIGATION_STALE') ? 'Inputs changed. Investigate again and reverify affected checks.' : `${view.findings.filter(f => f.status !== 'resolved').length} open concerns · ${Object.values(view.readiness.checks).filter(c => c.status !== 'current').length} checks need attention`}</span></div>{officerNeeded ? <strong>Officer needed · {next.label}</strong> :
        <button className={styles.textButton} disabled={next.tab === 'investigate' && action.pending} onClick={goNext}>Next · {next.label}<Icon name="arrow" size={16} /></button>}</div>
    <div className={styles.tabs} role="tablist" aria-label="Case sections">{[['evidence', 'Findings & evidence'], ['clarification', 'Clarifications'], ['review', 'Review & release'], ['activity', 'Activity & audit'], ['summary', 'Case details']].map(([key, label]) => <button key={key} role="tab" id={`case-tab-${key}`} aria-controls="case-panel" tabIndex={tab === key ? 0 : -1} onKeyDown={event => { const tabs = Array.from(event.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>('[role=tab]')); const current = tabs.indexOf(event.currentTarget); const next = event.key === 'ArrowRight' ? (current + 1) % tabs.length : event.key === 'ArrowLeft' ? (current + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1; if (next >= 0) { event.preventDefault(); tabs[next]?.focus(); tabs[next]?.click(); } }} aria-selected={tab === key} onClick={() => setParams({ tab: key! })}>{label}{key === 'clarification' && view.clarificationRequests.some(r => r.state === 'answered') && <span className={styles.tabDot} aria-label="Borrower response received" />}</button>)}</div>
    <div key={tab} className={motion.enter} role="tabpanel" id="case-panel" aria-labelledby={`case-tab-${tab}`}>
      {tab === 'evidence' && <Originals adapter={adapter} documents={view.documents.filter(d =>
        d.applicationId === app.id && view.currentDocumentIds?.includes(d.id))} />}
      {tab === 'evidence' && latestComparison && <ComparisonScope job={latestComparison} />}
      {tab === 'evidence' && <div className={styles.investigationGrid}><aside className={styles.findings}><div className={styles.sectionHeading}><h2>Findings</h2><span>{view.findings.length}</span></div>{view.findings.length === 0 ? <Empty title="No supported concerns found">Missing evidence can still require review. Check the investigation activity before proceeding.</Empty> : view.findings.map(f => <button key={f.id} className={`${styles.findingButton} ${finding?.id === f.id ? styles.findingSelected : ''}`} onClick={() => setSelected(f.id)}><div><Badge value={f.status === 'resolved' ? 'resolved' : f.severity}>{f.status === 'resolved' ? 'Resolved' : f.severity === 'high' ? 'High priority' : 'Review'}</Badge><span>{new Set(view.evidence.filter(e => f.evidenceIds.includes(e.id)).map(e => e.documentId)).size} documents</span></div><strong>{presentCaseFinding(f).title}</strong><small>{f.facts?.normalizedIdentifier ?? 'Review source evidence'}</small><span className={styles.findingFooter}><Badge value={f.status} />{view.findingCurrentness?.[f.id] === false && <span>Stale finding</span>}<Icon name="arrow" size={16} /></span></button>)}<div className={styles.investigationNote}><Icon name="shield" size={17} /><p>A concern needs a closer look.<br />It does not prove fraud.</p></div></aside>
        <section className={styles.evidenceWorkspace} aria-label="Application comparison">{finding && findingInfo ? <>{view.findingCurrentness?.[finding.id] === false && <Feedback error message="Historical finding. These citations describe an earlier comparison." />}<div className={styles.evidenceTitle}><div><h2>{finding.findingType === 'group_review_required' ? 'Connected applications' : finding.facts?.normalizedIdentifier ? `Equipment ${finding.facts.normalizedIdentifier}` : 'Check the documents'}</h2><p>{findingInfo.summary}</p></div><Badge value={finding.status === 'resolved' ? 'resolved' : finding.evidenceState}>{finding.status === 'resolved' ? 'Resolved' : evidenceStateLabel(finding.evidenceState)}</Badge></div>{finding.status === 'resolved' && <Feedback message="This concern has been resolved. These are the documents that were reviewed." />}{finding.evidenceIds.some(id => !view.evidence.some(e => e.id === id)) && <Feedback error message="Some supporting document details are unavailable. Run the investigation again or ask your loan team for the missing document." />}{view.findingCurrentness?.[finding.id] === false && <Feedback message="Application details have changed since this concern was found. Run the investigation again before deciding." />}<h3 className={styles.comparisonHeading}>What each application says</h3><div className={styles.evidenceGrid}>{citedDocumentVersions(finding, view.evidence, view.application.id).map(e => <EvidencePanel key={`${e.documentId}:${e.documentVersion}`} adapter={adapter} view={view} finding={finding} documentId={e.documentId} documentVersion={e.documentVersion} />)}</div>
          <div className={styles.explanation}><h3>What this means</h3><p>{findingInfo.why}</p>
            {view.findingCurrentness?.[finding.id] && <FindingExplanation
              report={view.investigations.find(job => job.id === finding.investigationJobId)?.provider}
              findingKey={finding.deduplicationKey} evidenceIds={finding.evidenceIds} />}
            <h3>What to do next</h3><p>{findingInfo.nextStep}</p></div><div className={styles.findingActions}><button className={styles.primary} disabled={released || role !== 'officer' || finding.status === 'resolved'} onClick={() => setParams({ tab: 'clarification', finding: finding.id })}>Request clarification<Icon name="arrow" size={16} /></button><button onClick={() => setParams({ tab: 'clarification', finding: finding.id })}>Record a decision</button></div>
        </> : <Empty title="Evidence will appear here">Run an investigation and select a finding to inspect its source documents.</Empty>}</section></div>}
      {tab === 'clarification' && <Clarifications key={applicationId + ':' + params.get('finding')} adapter={adapter} view={view} role={role} initialFinding={params.get('finding')} />}
      {tab === 'review' && <Reviews key={applicationId} adapter={adapter} view={view} role={role} />}
      {tab === 'activity' && <Activity view={view} live={adapter.mode === 'live'} />}
      {tab === 'summary' && <CaseDetails view={view} />}
    </div>
    <div className={styles.caseFooter}><span>Application revision {app.applicationRevision}</span><span>Collateral {app.collateralRevision} · Payment {app.paymentRevision}</span><span>{lastJob ? `${readable(lastJob.executionMode)} execution · ${readable(lastJob.status)}` : 'Investigation not yet run'}</span></div>
  </>;
}

function EvidencePanel({ adapter, view, finding, documentId, documentVersion }: { adapter: FrontendAdapter; view: StaffCaseView; finding: PresentedFinding; documentId: string; documentVersion: number }) {
  const doc = view.documents.find(d => d.id === documentId); const evidence = view.evidence.filter(e => e.documentId === documentId && e.documentVersion === documentVersion && finding.evidenceIds.includes(e.id));
  const dialogId = useId(); const [source, setSource] = useState<string | null>(null); const [error, setError] = useState(''); const [opening, setOpening] = useState(false); const dialog = useRef<HTMLDialogElement>(null);
  if (!doc) return <Feedback error message="A supporting document is missing. Run the investigation again or ask your loan team for help." />;
  const name = doc.applicationId === view.application.id ? view.application.businessName : view.relatedApplications?.find(a => a.id === doc.applicationId)?.businessName ?? 'Other application';
  const download = doc.version === documentVersion && supportsOriginal(doc) ? adapter.downloadOriginal : undefined;
  const openSource = async () => { if (opening) return; setOpening(true); setError(''); try { if (download) return await saveOriginal(download, doc); const raw = await adapter.source(doc.id, documentVersion); setSource(raw); dialog.current?.showModal(); } catch (e) { setError(e instanceof Error ? e.message : 'The document could not be opened. Please try again.'); } finally { setOpening(false); } };
  return <article className={styles.evidencePanel}><div className={styles.evidencePanelHeader}><span>{doc.applicationId === view.application.id ? 'This application' : 'Other application'}</span><Badge value="document">Version {documentVersion}</Badge></div><h3>{name}</h3><div className={styles.filename}><Icon name="document" size={16} />{doc.displayFilename}</div><dl className={styles.reportedDetails}>{evidence.map(e => { const detail = presentCaseEvidence(e, view.evidence, finding.facts?.normalizedIdentifier); return <div key={e.id}><dt>{detail.label}</dt><dd>{detail.value}{e.pageNumber && <small>Page {e.pageNumber} · Version {e.documentVersion}</small>}</dd></div>; })}</dl><details className={styles.exactSource}><summary>View original wording</summary><p>Original wording and location in the submitted document.</p><div className={styles.excerpts}>{evidence.map(e => <div key={e.id} className={styles.excerpt}><span>Version {e.documentVersion}{e.pageNumber ? ` · Page ${e.pageNumber}` : ''}</span><pre><mark>{e.excerpt}</mark></pre><small>{presentCaseEvidence(e, view.evidence, finding.facts?.normalizedIdentifier).note && <>{presentCaseEvidence(e, view.evidence, finding.facts?.normalizedIdentifier).note}<br /></>}{e.locator ?? 'No location recorded'}</small></div>)}</div></details><button className={styles.sourceButton} disabled={opening} onClick={() => void openSource()}>{opening ? 'Opening document…' : download ? 'Download document' : 'Open full document'}<Icon name="arrow" size={16} /></button>{error && <Feedback error message={error} />}
    <dialog ref={dialog} aria-labelledby={dialogId} className={styles.sourceDialog} onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}><div className={styles.dialogHeading}><div><h2 id={dialogId}>{doc.displayFilename}</h2><p>Version {documentVersion}{doc.version === documentVersion && <> · SHA-256 {doc.sha256.slice(0, 12)}…</>}</p></div><button aria-label="Close source document" onClick={() => dialog.current?.close()}><Icon name="close" /></button></div><pre>{source}</pre><p className={styles.muted}>Original document text for this version.</p></dialog>
  </article>;
}

function supportsOriginal(doc: DocumentMetadata) {
  return /\.(pdf|json|csv)$/i.test(doc.displayFilename);
}

async function saveOriginal(download: NonNullable<FrontendAdapter['downloadOriginal']>, doc: DocumentMetadata) {
  const blob = await download(doc.id, doc.version, doc.sha256);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = doc.displayFilename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Originals({ adapter, documents }: { adapter: FrontendAdapter; documents: DocumentMetadata[] }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const download = adapter.downloadOriginal;
  const available = documents.filter(supportsOriginal);
  if (!download || !available.length) return null;
  async function save(doc: DocumentMetadata) {
    if (!download) return;
    setBusy(true); setError('');
    try {
      await saveOriginal(download, doc);
    } catch { setError('Original unavailable. Check your access and the current document version.'); }
    finally { setBusy(false); }
  }
  return <section className={styles.surface} aria-label="Original documents">
    <h2>Original documents</h2>
    {available.map(doc => <div key={doc.id}>
      <button type="button" className={styles.textButton} disabled={busy} onClick={() => void save(doc)}>
        Download original · {doc.type.replaceAll('_', ' ')} · v{doc.version}
      </button>
      <small> · {doc.sha256.slice(0, 12)}…</small>
    </div>)}
    {error && <Feedback error message={error} />}
  </section>;
}

function SourceDocumentButton({ adapter, document }: { adapter: FrontendAdapter; document: DocumentMetadata }) {
  const dialog = useRef<HTMLDialogElement>(null); const titleId = useId(); const [source, setSource] = useState(''); const [error, setError] = useState(''); const [loading, setLoading] = useState(false);
  const download = supportsOriginal(document) ? adapter.downloadOriginal : undefined;
  const open = async () => { setLoading(true); setError(''); try { if (download) return await saveOriginal(download, document); const text = await adapter.source(document.id, document.version); setSource(text); dialog.current?.showModal(); } catch (e) { setError(e instanceof Error ? e.message : 'Source unavailable.'); } finally { setLoading(false); } };
  return <><button type="button" className={styles.textButton} aria-label={`${download ? 'Download' : 'Open'} ${document.displayFilename} source`} disabled={loading} onClick={() => void open()}>{loading ? 'Loading source…' : download ? 'Download source' : 'Open source'}<Icon name="arrow" size={16} /></button>{error && <Feedback error message={error} />}<dialog ref={dialog} aria-labelledby={titleId} className={styles.sourceDialog}><div className={styles.dialogHeading}><div><h2 id={titleId}>{document.displayFilename}</h2><p>Version {document.version} · SHA-256 {document.sha256.slice(0, 12)}…</p></div><button aria-label="Close source document" onClick={() => dialog.current?.close()}><Icon name="close" /></button></div><pre>{source}</pre></dialog></>;
}

function Clarifications({ adapter, view, role, initialFinding }: { adapter: FrontendAdapter; view: StaffCaseView; role: string; initialFinding: string | null }) {
  const [findingId, setFindingId] = useState(initialFinding ?? view.findings[0]?.id ?? '');
  const activeRequest = view.clarificationRequests.find(r => r.findingId === findingId && r.state !== 'closed');
  const draftContent = (id: string) => {
    const concern = view.findings.find(f => f.id === id);
    if (concern?.findingType === 'group_review_required') return { message: adapter.mode === 'live' ? 'Please provide a current financial statement and confirm the reporting period it covers.' : 'Please confirm the amount requested in this application and provide a current supporting financial statement.', type: 'financial_statement' };
    if (concern?.findingType === 'collateral_conflict' || concern?.findingType === 'collateral_ownership_unknown') return { message: adapter.mode === 'live' ? 'Please confirm the equipment you intend to pledge and provide an updated schedule or proof of ownership.' : `Please provide current ownership documentation${concern.facts?.normalizedIdentifier ? ` for equipment ${concern.facts.normalizedIdentifier}` : ' for the equipment in your application'} and an updated collateral schedule.`, type: 'collateral_schedule' };
    return { message: 'Please clarify the information in your application and provide supporting documentation if available.', type: 'supporting_document' };
  };
  const [message, setMessage] = useState(activeRequest?.borrowerSafeMessage ?? draftContent(findingId).message);
  const [documentType, setDocumentType] = useState(activeRequest?.requestedDocumentType ?? draftContent(findingId).type);
  const [preview, setPreview] = useState<ClarificationRequest | null>(null); const [rationale, setRationale] = useState('');
  const action = useAction(); const finding = view.findings.find(f => f.id === findingId);
  const draft = activeRequest?.state === 'draft' ? activeRequest : null;
  const locked = !!view.release;
  const requestLocked = locked || view.findingCurrentness?.[findingId] === false;
  const ownResponses = view.responses.filter(r => view.clarificationRequests.some(request => request.id === r.requestId && request.findingId === findingId));
  const savePreview = async (e: FormEvent) => {
    e.preventDefault(); setPreview(null);
    if (draft) {
      if (!adapter.updateClarificationDraft) { setPreview(draft); return; }
      const result = await action.run(() => adapter.updateClarificationDraft!({ requestId: draft.id, borrowerSafeMessage: message, requestedDocumentType: documentType, correlationId: correlationId() }), 'Draft saved. Check the exact borrower preview before sending.');
      if (result) setPreview({ ...draft, borrowerSafeMessage: message.trim(), requestedDocumentType: documentType });
    } else {
      const result = await action.run(() => adapter.createClarificationDraft({ applicationId: view.application.id, findingId, borrowerSafeMessage: message, requestedDocumentType: documentType, correlationId: correlationId() }), 'Draft saved. Check the exact borrower preview before sending.');
      if (result) setPreview({ id: result.requestId, applicationId: view.application.id, findingId, borrowerSafeMessage: message.trim(), requestedDocumentType: documentType, state: 'draft', draftedBy: '', sentBy: null, createdAt: new Date().toISOString() });
    }
  };
  return <div className={styles.twoColumns}><section className={styles.surface}><div className={styles.sectionHeading}><h2>Clarification</h2><span>Officer controlled</span></div><div className={styles.panelBody}>
    <label>Concern<select value={findingId} onChange={e => { const selected = e.target.value; const request = view.clarificationRequests.find(r => r.findingId === selected && r.state !== 'closed'); setFindingId(selected); setMessage(request?.borrowerSafeMessage ?? draftContent(selected).message); setDocumentType(request?.requestedDocumentType ?? draftContent(selected).type); setPreview(null); }}>{view.findings.map(f => <option key={f.id} value={f.id}>{f.title}</option>)}</select></label>
    {finding ? <><p className={styles.muted}>Borrower messages contain only this application's facts. Related applicants and internal notes stay private.</p>{adapter.mode === 'live' && !adapter.updateClarificationDraft && <p className={styles.muted}>This connection uses a standard request template. Request editing is unavailable.</p>}
      {draft && <p>Unsent draft. An officer must review the preview and send it.</p>}
      {view.findingCurrentness?.[findingId] === false && <p>Run a new investigation before sending a request.</p>}
      {(!activeRequest || activeRequest.state === 'draft') && finding.status !== 'resolved' ? <form onSubmit={e => void savePreview(e)}><label>Message to borrower<textarea required maxLength={3000} rows={5} value={message} disabled={role !== 'officer' || requestLocked || (adapter.mode === 'live' && !adapter.updateClarificationDraft)} onChange={e => { setMessage(e.target.value); setPreview(null); }} /></label><label>Requested document<select aria-label="Requested document" value={documentType} disabled={role !== 'officer' || requestLocked || (adapter.mode === 'live' && !adapter.updateClarificationDraft)} onChange={e => { setDocumentType(e.target.value); setPreview(null); }}><option value="collateral_schedule">Current collateral schedule</option><option value="ownership_document">Ownership document</option><option value="financial_statement">Current financial statement</option><option value="supporting_document">Supporting document</option></select></label><button type="submit" disabled={action.pending || role !== 'officer' || requestLocked} className={styles.primary}>Save & preview request</button></form> : activeRequest && <div className={styles.requestText}><Badge value={activeRequest.state} /><p>{activeRequest.borrowerSafeMessage}</p><small>Requested: {readable(activeRequest.requestedDocumentType ?? 'supporting_document')}</small></div>}
      {preview && <section className={styles.preview} aria-label="Borrower preview"><h3>Borrower preview</h3><p>{preview.borrowerSafeMessage}</p><small>Requested: {readable(preview.requestedDocumentType ?? 'supporting_document')}</small><button disabled={role !== 'officer' || action.pending || requestLocked} className={styles.primary} onClick={() => void action.run(() => adapter.sendClarification({ requestId: preview.id, borrowerSafeMessage: preview.borrowerSafeMessage, correlationId: correlationId() }), 'Request sent. Switch to the borrower to respond.').then(result => { if (result) setPreview(null); })}>Send this request<Icon name="arrow" size={16} /></button></section>}
      {ownResponses.map(response => <div key={response.id} className={styles.response}><Badge value="answered">Borrower responded</Badge><p>{response.message}</p><small>{time(response.createdAt)} · {response.documentIds.length} supporting documents</small>{response.documentIds.map(documentId => { const document = view.documents.find(d => d.id === documentId); return document ? <div className={styles.historyRow} key={documentId}><div><strong>{document.displayFilename}</strong><small>Version {document.version}</small><SourceDocumentButton adapter={adapter} document={document} /></div><Badge value={document.extractionStatus} /></div> : <Feedback key={documentId} error message="A response document is not available in this projection. Refresh before resolving the concern." />; })}<p className={styles.muted}>Review the new evidence and rerun the investigation. Receipt does not resolve the concern.</p></div>)}
    </> : <Empty title="No finding selected">Run an investigation to create a supported clarification request.</Empty>}{action.element}</div></section>
    <section className={styles.surface}><div className={styles.sectionHeading}><h2>Human decision</h2>{finding && <Badge value={finding.status} />}</div><div className={styles.panelBody}><p>Review the sources and borrower response before recording your decision. A rationale is required.</p><form onSubmit={e => e.preventDefault()}><label>Decision rationale<textarea rows={5} maxLength={1600} required value={rationale} onChange={e => setRationale(e.target.value)} disabled={locked} placeholder="Explain what the evidence supports and why you reached this decision." /></label><div className={styles.buttonRow}>{(finding?.status === 'resolved' ? ['reopen'] as const : ['resolved', 'escalate'] as const).map(decision => <button key={decision} className={decision === 'resolved' ? styles.primary : ''} disabled={!finding || !rationale.trim() || action.pending || locked} onClick={() => { if (finding) void action.run(() => adapter.decideFinding({ findingId: finding.id, decision, rationale, correlationId: correlationId() }), 'Human decision recorded in the audit history.').then(result => { if (result) setRationale(''); }); }}>{decision === 'resolved' ? 'Resolve concern' : decision === 'reopen' ? 'Reopen concern' : 'Escalate concern'}</button>)}</div></form><h3 className={styles.historyTitle}>Request history</h3>{view.clarificationRequests.length ? view.clarificationRequests.map(r => <div className={styles.historyRow} key={r.id}><div><strong>{readable(r.requestedDocumentType ?? 'supporting_document')}</strong><small>{time(r.createdAt)}</small></div><Badge value={r.state} /></div>) : <p className={styles.muted}>No clarification requests yet.</p>}</div></section>
  </div>;
}

function Reviews({ adapter, view, role }: { adapter: FrontendAdapter; view: StaffCaseView; role: string }) {
  const [checkType, setCheckType] = useState<CheckType>('collateral_review'); const [rationale, setRationale] = useState(''); const [reviewStatus, setReviewStatus] = useState<'passed' | 'needs_review'>('passed'); const [selectedEvidence, setSelectedEvidence] = useState<string[]>([]);
  const [beneficiary, setBeneficiary] = useState(view.paymentSummary?.beneficiaryName ?? view.application.businessName); const [token, setToken] = useState(adapter.mode === 'live' ? 'demo_0001' : 'SYNTH-ACCOUNT-0001');
  const [paymentEvidenceId, setPaymentEvidenceId] = useState(view.paymentSummary?.evidenceIds[0] ?? '');
  const paymentSources = view.evidence.filter(e => e.applicationId === view.application.id && e.fieldName === 'syntheticAccountToken' && (!view.currentDocumentIds || view.currentDocumentIds.includes(e.documentId)));
  const paymentEvidence = paymentSources.find(e => e.id === paymentEvidenceId);
  const paymentSourceMatches = adapter.mode === 'fixture' || paymentEvidence?.extractedValue === token;
  const action = useAction(); const locked = !!view.release; const allowed = role === 'reviewer' && !locked;
  const ownEvidence = view.evidence.filter(e => e.applicationId === view.application.id);
  const keyName = `loanwick.release-attempt.${view.application.id}`;
  const release = () => {
    let key = sessionStorage.getItem(keyName); if (!key) { key = correlationId(); sessionStorage.setItem(keyName, key); }
    return adapter.simulateRelease({ applicationId: view.application.id, idempotencyKey: key, correlationId: correlationId() });
  };
  return <div className={styles.twoColumns}><section className={styles.surface}><div className={styles.sectionHeading}><h2>Required checks</h2><span>Revision bound</span></div><div className={styles.panelBody}>{!allowed && !locked && <p className={styles.muted}>An authenticated reviewer records checks and performs the simulated release.</p>}
    <div className={styles.checkList}>{CHECK_TYPES.map(type => { const state = view.readiness.checks[type]; return <button key={type} className={checkType === type ? styles.checkSelected : ''} onClick={() => { setCheckType(type); setSelectedEvidence(type === 'payment_verification' ? view.paymentSummary?.evidenceIds ?? [] : []); }}><Icon name={state.status === 'current' ? 'check' : 'clock'} /><div><strong>{checkNames[type]}</strong><small>Current revision {state.currentRevision} · Reviewed {state.observedRevision ?? '—'}</small></div><Badge value={state.status} /></button>; })}</div>
    <form onSubmit={e => { e.preventDefault(); void action.run(() => adapter.recordReview({ applicationId: view.application.id, checkType, observedRelevantRevision: view.readiness.checks[checkType].currentRevision, status: reviewStatus, rationale, evidenceIds: selectedEvidence, correlationId: correlationId() }), 'Review recorded against the observed revision.').then(result => { if (result) setRationale(''); }); }}>
      <h3>{checkNames[checkType]}</h3><label>Decision<select value={reviewStatus} onChange={e => setReviewStatus(e.target.value as 'passed' | 'needs_review')} disabled={!allowed}><option value="passed">Pass this check</option><option value="needs_review">Needs further review</option></select></label>
      <fieldset disabled={!allowed}><legend>Supporting evidence</legend><div className={styles.evidenceChoices}>{ownEvidence.map(e => <label key={e.id}><input type="checkbox" checked={selectedEvidence.includes(e.id)} onChange={event => setSelectedEvidence(event.target.checked ? [...selectedEvidence, e.id] : selectedEvidence.filter(id => id !== e.id))} /><span>{e.fieldName ? readable(e.fieldName) : 'Source excerpt'}<small>{view.documents.find(d => d.id === e.documentId)?.displayFilename} · {e.locator}</small></span></label>)}</div></fieldset>
      <label>Review rationale<textarea required rows={3} maxLength={1600} value={rationale} disabled={!allowed} onChange={e => setRationale(e.target.value)} /></label><button type="submit" className={styles.primary} disabled={!allowed || action.pending || !rationale.trim() || !selectedEvidence.length}>Record review</button>
    </form></div></section>
    <div className={styles.columnStack}><section className={styles.surface}><div className={styles.sectionHeading}><h2>Payment instructions</h2><Badge value="document">Version {view.paymentSummary?.version ?? 'not selected'}</Badge></div><div className={styles.panelBody}>{view.paymentSummary ? <div><p><strong>{view.paymentSummary.beneficiaryName}</strong><br />{view.paymentSummary.maskedDisplay}</p>{Array.from(new Set(view.paymentSummary.evidenceIds.map(id => view.evidence.find(e => e.id === id)?.documentId).filter(Boolean))).map(documentId => { const document = view.documents.find(d => d.id === documentId); return document ? <SourceDocumentButton key={document.id} adapter={adapter} document={document} /> : null; })}</div> : <p>No payment instruction is selected. Add a synthetic instruction with supporting evidence before verification.</p>}<details><summary>{view.paymentSummary ? 'Change synthetic payment instructions' : 'Add synthetic payment instructions'}</summary><form onSubmit={e => { e.preventDefault(); void action.run(() => adapter.changePaymentInstructions({ applicationId: view.application.id, observedPaymentRevision: view.application.paymentRevision, syntheticAccountToken: token, beneficiaryName: beneficiary, evidenceIds: paymentEvidenceId ? [paymentEvidenceId] : [], correlationId: correlationId() }), 'Payment changed. Rerun the investigation, then reverify payment and document consistency.'); }}>{adapter.mode === 'live' && <><label>Supporting payment source<select aria-label="Supporting payment source" value={paymentEvidenceId} disabled={!allowed} onChange={e => { setPaymentEvidenceId(e.target.value); const source = paymentSources.find(item => item.id === e.target.value); if (source?.extractedValue) setToken(source.extractedValue); }}><option value="">Select a current payment source</option>{paymentSources.map(e => <option key={e.id} value={e.id}>{view.documents.find(d => d.id === e.documentId)?.displayFilename} · version {e.documentVersion}</option>)}</select></label>{paymentEvidence && <pre>{paymentEvidence.excerpt}</pre>}</>}<label>Beneficiary<input required maxLength={160} value={beneficiary} disabled={!allowed} onChange={e => setBeneficiary(e.target.value)} /></label><label>Synthetic account token<input required value={token} disabled={!allowed} onChange={e => setToken(e.target.value)} /></label><p className={styles.muted}>Changing payment details invalidates payment and document reviews.</p>{!paymentSourceMatches && <p className={styles.muted}>Select a current payment document whose account token matches the new instructions.</p>}<button disabled={!allowed || action.pending || !paymentSourceMatches} type="submit">Save synthetic payment</button></form></details></div></section>
    <section className={styles.surface}><div className={styles.sectionHeading}><h2>Simulated release</h2><Icon name="shield" /></div><div className={styles.panelBody}>{view.release ? <><Feedback message="SIMULATED RELEASE - NO MONEY MOVED" /><dl className={styles.facts}><div><dt>Release ID</dt><dd className={styles.breakWord}>{view.release.id}</dd></div><div><dt>Amount</dt><dd>{money(view.release.syntheticAmountCents, view.application.currency)}</dd></div><div><dt>Recorded</dt><dd>{time(view.release.releasedAt)}</dd></div></dl></> : <><p>All required checks and the investigation must be current. The server rechecks readiness before recording a release.</p>{view.readiness.reasons.length > 0 && <ul className={styles.blockers}>{view.readiness.reasons.map((reason, i) => <li key={`${reason.code}-${i}`}><Icon name="clock" size={16} /><span>{reason.checkType ? `${checkNames[reason.checkType]}: ${readable(reason.code)}` : reasonNames[reason.code] ?? readable(reason.code)}</span></li>)}</ul>}<button className={styles.primary} disabled={!allowed || !view.readiness.canRelease || action.pending} onClick={() => void action.run(release, 'SIMULATED RELEASE - NO MONEY MOVED')}><Icon name="shield" size={18} />Simulate release</button><small className={styles.releaseDisclaimer}>Synthetic funds only. No money will move.</small></>}{action.element}</div></section></div>
  </div>;
}

function BorrowerApplicationPicker({ adapter, applicationId }: { adapter: FrontendAdapter; applicationId: string }) {
  const [applications, setApplications] = useState<BorrowerApplicationSummary[]>([]); const [error, setError] = useState<DomainError | null>(null); const navigate = useNavigate();
  useEffect(() => adapter.subscribeBorrowerApplications?.(items => { setApplications(items); setError(null); }, value => { setApplications([]); setError(value); }), [adapter]);
  if (error) return <Feedback error message={error.message} />;
  if (!applications.length || (applications.length === 1 && applications[0]?.id === applicationId)) return null;
  return <label className={styles.borrowerPicker}>Your applications<select value={applications.some(a => a.id === applicationId) ? applicationId : ''} onChange={e => navigate(`/borrower/${e.target.value}`)}><option value="" disabled>Choose your application</option>{applications.map(a => <option key={a.id} value={a.id}>{a.pendingRequestCount ? `${a.pendingRequestCount} to answer · ` : ''}{a.businessName} · {money(a.amountCents, a.currency)}</option>)}</select></label>;
}
function BorrowerWorkspace({ adapter }: { adapter: FrontendAdapter }) {
  const { applicationId = '' } = useParams(); const [view, setView] = useState<BorrowerCaseView | null>(null); const [error, setError] = useState<DomainError | null>(null);
  const drafts = useRef<Record<string, string>>({}); const picker = <BorrowerApplicationPicker adapter={adapter} applicationId={applicationId} />;
  useEffect(() => { setView(null); return adapter.subscribeBorrowerCase(applicationId, v => { setView(v); setError(null); }, e => { setView(null); setError(e); }); }, [adapter, applicationId]);
  if (error) return <div className={`${styles.borrowerPage} ${motion.enter}`}>{picker}<Feedback error message={error.message} /></div>; if (!view) return <div className={`${styles.borrowerPage} ${motion.enter}`}>{picker}<div className={styles.loading}>Loading your application…</div></div>;
  return <div className={`${styles.borrowerPage} ${motion.enter}`}>{picker}<div className={styles.pageTitle}><div><h1>Your application</h1><p>{view.application.businessName} · {money(view.application.amountCents, view.application.currency)}</p></div><Badge value={view.application.stage} /></div><p className={styles.borrowerIntro}>Review requests from your loan team and provide the information they need. Your response will be reviewed by a person.</p><Originals adapter={adapter} documents={view.documents ?? []} />{view.requests.length === 0 ? <section className={styles.surface}><Empty title="No requests right now">Your loan team will contact you here if they need clarification.</Empty></section> : view.requests.map(request => <BorrowerRequestForm key={request.id} adapter={adapter} request={request} view={view} draft={drafts.current[request.id] ?? ''} onDraftChange={message => { drafts.current[request.id] = message; }} />)}<section className={styles.surface}><div className={styles.sectionHeading}><h2>Your documents</h2><Icon name="document" /></div><div className={styles.panelBody}>{view.documents?.length ? view.documents.map(d => <div className={styles.historyRow} key={d.id}><div><strong>{d.displayFilename}</strong><small>Version {d.version}</small></div><Badge value={d.extractionStatus} /></div>) : <p className={styles.muted}>No supporting documents have been submitted.</p>}</div></section></div>;
}
function BorrowerRequestForm({ adapter, request, view, draft, onDraftChange }: { adapter: FrontendAdapter; request: BorrowerCaseView['requests'][number]; view: BorrowerCaseView; draft: string; onDraftChange: (message: string) => void }) {
  const [message, setMessage] = useState(draft); const [documentId, setDocumentId] = useState<string | null>(view.documents?.find(d => d.requestId === request.id)?.id ?? null); const [attaching, setAttaching] = useState(false); const [attachError, setAttachError] = useState(''); const action = useAction();
  const response = view.responses.find(r => r.requestId === request.id);
  const effectiveDocumentId = documentId ?? view.documents?.find(d => d.requestId === request.id)?.id ?? null;
  const needsReconciliation = adapter.uploadNeedsReconciliation?.(request.id) ?? false;
  return <section className={styles.surface}><div className={styles.sectionHeading}><h2>Request from your loan team</h2><Badge value={request.state} /></div><div className={styles.panelBody}><p className={styles.borrowerMessage}>{request.borrowerSafeMessage}</p><p className={styles.muted}>Requested: {readable(request.requestedDocumentType ?? 'supporting_document')} · {time(request.createdAt)}</p>{request.state === 'sent' ? <form onSubmit={e => { e.preventDefault(); void action.run(() => adapter.submitBorrowerResponse({ requestId: request.id, message, documentIds: effectiveDocumentId ? [effectiveDocumentId] : [], correlationId: correlationId() }), 'Response received. Your loan team will review it. This does not automatically resolve the concern.'); }}><label>Your response<textarea required maxLength={3000} rows={5} value={message} onChange={e => { setMessage(e.target.value); onDraftChange(e.target.value); }} placeholder="Explain the information in your application and what has changed." /></label>{adapter.attachSyntheticCorrection && adapter.canAttachSyntheticCorrection?.(request.id) ? <div className={styles.syntheticAttachment}><Icon name="document" /><div><strong>{effectiveDocumentId ? 'Corrected schedule selected' : 'Synthetic supporting document'}</strong><p>This demo selects a corrected collateral schedule. No file upload or live extraction occurs.</p><button type="button" disabled={!!effectiveDocumentId || attaching} onClick={() => { setAttaching(true); void adapter.attachSyntheticCorrection!(request.id).then(setDocumentId).catch((e: unknown) => setAttachError(e instanceof Error ? e.message : 'Document selection failed.')).finally(() => setAttaching(false)); }}>{attaching ? 'Selecting…' : effectiveDocumentId ? 'Selected' : 'Use synthetic corrected schedule'}</button></div></div> : adapter.uploadDocument ? <div><label>Supporting document (JSON or CSV, up to 10 MiB)<input type="file" accept=".json,.csv" disabled={attaching || !!effectiveDocumentId || needsReconciliation} onChange={event => { const file = event.target.files?.[0]; if (!file) return; setAttaching(true); setAttachError(''); void adapter.uploadDocument!(request.id, file).then(setDocumentId).catch((e: unknown) => setAttachError(e instanceof Error ? e.message : 'Document intake could not be confirmed.')).finally(() => setAttaching(false)); }} /></label>{needsReconciliation && !effectiveDocumentId && <button type="button" disabled={attaching} onClick={() => { setAttaching(true); setAttachError(''); void adapter.reconcileUpload!(request.id).then(value => { setDocumentId(value); setAttachError(''); }).catch((e: unknown) => setAttachError(e instanceof Error ? e.message : 'The prior upload is still unconfirmed.')).finally(() => setAttaching(false)); }}>Reconcile previous upload</button>}<p className={styles.muted} role="status">{attaching ? 'Sending the document and waiting for confirmed attachment…' : effectiveDocumentId ? 'Document received. Check its extraction status in Your documents before sending your response.' : 'Your document is attached only after the service and database confirm receipt.'}</p></div> : <p className={styles.muted}>{adapter.mode === 'fixture' ? 'No synthetic supporting document is configured for this request. You can send a written response.' : 'Document intake is unavailable for this connection. You can submit a written response.'}</p>}{attachError && <Feedback error message={attachError} />}<button className={styles.primary} type="submit" disabled={action.pending || attaching || !message.trim()}>Send response<Icon name="arrow" size={16} /></button></form> : response ? <div className={styles.response}><strong>Your response was received</strong><p>{response.message}</p><small>{time(response.createdAt)}</small><p className={styles.muted}>The loan team will review your information and contact you if needed.</p></div> : <p className={styles.muted}>This request is closed.</p>}{action.element}</div></section>;
}

function Activity({ view, live }: { view: StaffCaseView; live: boolean }) {
  const events = caseTimeline(view, live);
  return <div className={styles.twoColumns}><section className={styles.surface}><div className={styles.sectionHeading}><h2>Investigation activity</h2><Icon name="clock" /></div><div className={styles.panelBody}>{view.investigations.length === 0 ? <Empty title="No investigation activity yet">Run an investigation to see its actual execution mode and tool results.</Empty> : [...view.investigations].reverse().map(job => <div className={styles.job} key={job.id}><div className={styles.historyRow}><strong>{job.modelId ?? 'Deterministic checks'}</strong><Badge value={job.status} /></div><small>{readable(job.executionMode)} execution · {job.startedAt && time(job.startedAt)}</small><ComparisonScope job={job} />{job.errorCode && <Feedback error message={readable(job.errorCode)} />}{view.toolEvents.filter(e => e.investigationJobId === job.id).sort((a, b) => a.sequence - b.sequence).map(e => <div key={e.id} className={styles.tool}><Icon name={e.status === 'failed' ? 'alert' : e.status === 'running' ? 'clock' : 'check'} size={17} /><div><strong>{e.toolName}</strong><p>{e.safeOutputSummary}</p><small>{e.durationMs} ms · {readable(e.status)}</small></div></div>)}</div>)}</div></section><section className={styles.surface}><div className={styles.sectionHeading}><h2>Audit history</h2><Icon name="document" /></div><div className={styles.panelBody}>{view.auditEvents.length === 0 ? <p className={styles.muted}>Human actions and state changes will appear here.</p> : <ol className={styles.auditList} aria-label="Case timeline">
    {events.map(({ event, detail }) => <li key={event.id}>
      <strong>{readable(event.action)}</strong>
      {detail && <p>{detail}</p>}
      <small><time dateTime={event.createdAt}>{time(event.createdAt)}</time> · {event.actorId}</small>
      {detail !== event.safeDetails && <details><summary>Audit details</summary><p>{event.safeDetails}</p></details>}
    </li>)}
  </ol>}</div></section></div>;
}
function CaseDetails({ view }: { view: StaffCaseView }) { return <div className={styles.twoColumns}><section className={styles.surface}><div className={styles.sectionHeading}><h2>Application & collateral</h2></div><div className={styles.panelBody}><dl className={styles.facts}><div><dt>Business</dt><dd>{view.application.businessName}</dd></div><div><dt>Requested</dt><dd>{money(view.application.amountCents, view.application.currency)}</dd></div><div><dt>Stage</dt><dd>{readable(view.application.stage)}</dd></div></dl>{view.collateral.map(c => <div className={styles.historyRow} key={c.id}><div><strong>{c.identifier ?? 'Identifier unknown'}</strong><small>{c.description}</small></div><Badge value={c.active ? 'active' : 'inactive'} /></div>)}</div></section><section className={styles.surface}><div className={styles.sectionHeading}><h2>Related applications</h2></div><div className={styles.panelBody}>{view.relatedApplications?.length ? view.relatedApplications.map(a => <div key={a.id} className={styles.relatedRow}><Link to={`/cases/${a.id}`}>{a.businessName}</Link><span>{money(a.amountCents, a.currency)}</span><p>{view.relationships.find(r => r.leftApplicationId === a.id || r.rightApplicationId === a.id)?.reason ?? 'Referenced by the finding’s evidence. This does not establish that the businesses are the same entity.'}</p></div>) : <p className={styles.muted}>No related applications are present in this authorized projection.</p>}</div></section></div>; }

function LiveSetup({ adapter }: { adapter: FrontendAdapter }) {
  const [uri, setUri] = useState(import.meta.env.VITE_SPACETIMEDB_URI ?? 'ws://127.0.0.1:4310'); const [database, setDatabase] = useState(import.meta.env.VITE_SPACETIMEDB_DATABASE ?? 'loanwick'); const [token, setToken] = useState('');
  return <section className={`${styles.surface} ${styles.connectPanel}`}><div className={styles.sectionHeading}><h1>Connect your session</h1><Icon name="shield" /></div><form className={styles.panelBody} onSubmit={e => { e.preventDefault(); (adapter as FrontendAdapter & { connect?: (uri: string, database: string, token: string) => void }).connect?.(uri, database, token); }}><p>Use the endpoint and individual session token supplied by the database setup. Your role comes from the server.</p><label>Database endpoint<input required value={uri} onChange={e => setUri(e.target.value)} /></label><label>Database name<input required value={database} onChange={e => setDatabase(e.target.value)} /></label><label>Individual session token<input required type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} /></label><button className={styles.primary} type="submit">Connect authorized session</button><small className={styles.muted}>Tokens stay in memory. Never paste the complete multi-user session file.</small></form></section>;
}
