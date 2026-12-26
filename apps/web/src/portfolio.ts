import { APPLICATION_STAGES } from '@loanwick/contracts/domain';
import type { PortfolioItem } from '@loanwick/contracts/domain';

export function summarizePortfolio(items: readonly PortfolioItem[]) {
  const amounts = new Map<string, { totalCents: number; maxCents: number }>();
  for (const { application } of items) {
    const current = amounts.get(application.currency) ?? { totalCents: 0, maxCents: 0 };
    current.totalCents += application.amountCents;
    current.maxCents = Math.max(current.maxCents, application.amountCents);
    amounts.set(application.currency, current);
  }
  return {
    count: items.length,
    investigated: items.filter(item => item.lastInvestigationStatus === 'succeeded').length,
    openConcerns: items.reduce((count, item) => count + item.openFindingCount, 0),
    flaggedApplications: items.filter(item => item.openFindingCount > 0).length,
    releaseReady: items.filter(item => item.application.stage === 'ready_for_release').length,
    released: items.filter(item => item.application.stage === 'released_demo').length,
    currencies: [...amounts].sort(([a], [b]) => a.localeCompare(b)).map(([currency, values]) => ({ currency, ...values })),
    stages: APPLICATION_STAGES.map(stage => ({ stage, count: items.filter(item => item.application.stage === stage).length })).filter(item => item.count > 0),
  };
}

export function formatPortfolioMoney(cents: number, currency: string, compact = false) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency,
    ...(compact ? { notation: 'compact' as const, maximumFractionDigits: 0 } : { maximumFractionDigits: cents % 100 ? 2 : 0 }),
  }).format(cents / 100);
}

// A queue recommendation never grants permission to act or release funds.
export function nextAction(item: PortfolioItem) {
  const { application, lastInvestigationStatus: status, openFindingCount, reasons = [], requestStates = [] } = item;
  if (application.stage === 'released_demo') return { rank: 9, label: 'View simulated release', tab: 'activity' };
  if (application.stage === 'draft') return { rank: 8, label: 'Await submission', tab: 'summary' };
  if (status === 'running' || status === 'queued') return { rank: 7, label: 'Track investigation', tab: 'activity' };
  if (reasons.includes('INVESTIGATION_STALE') || status === 'failed' || status === 'cancelled')
    return { rank: 0, label: status === 'failed' || status === 'cancelled' ? 'Retry investigation' : 'Recheck changed inputs', tab: 'investigate' };
  if (requestStates.includes('answered')) return { rank: 1, label: 'Review borrower response', tab: 'clarification', request: 'answered' };
  if (requestStates.includes('draft')) return { rank: 2, label: 'Review unsent request', tab: 'clarification', request: 'draft' };
  if (requestStates.includes('sent') && openFindingCount <= requestStates.filter(s => s === 'sent').length)
    return { rank: 6, label: 'Await borrower response', tab: 'clarification', request: 'sent' };
  if (openFindingCount) return { rank: 2, label: 'Review open concerns', tab: 'evidence' };
  if (!status || reasons.includes('INVESTIGATION_MISSING')) return { rank: 3, label: 'Start investigation', tab: 'investigate' };
  if (reasons.includes('STALE_REVIEW')) return { rank: 2, label: 'Repeat stale checks', tab: 'review' };
  if (!reasons.length && (item.reasons || application.stage === 'ready_for_release'))
    return { rank: 5, label: 'Review simulated release', tab: 'review' };
  return { rank: 4, label: 'Complete remaining checks', tab: 'review' };
}

export function workQueue(items: readonly PortfolioItem[]) {
  return items.map(item => ({ ...item, next: nextAction(item) }))
    .sort((a, b) => a.next.rank - b.next.rank || b.openFindingCount - a.openFindingCount ||
      a.application.businessName.localeCompare(b.application.businessName) || a.application.id.localeCompare(b.application.id));
}
