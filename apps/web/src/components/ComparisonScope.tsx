import { ProviderStatus } from './FindingExplanation';
import type { StaffInvestigationJob } from '@loanwick/contracts/domain';

export function ComparisonScope({ job }: { job: StaffInvestigationJob }) {
  const scope = job.comparison;
  if (job.status !== 'succeeded' || !scope) return null;
  const status = !scope.current ? 'Stale comparison' : !scope.targetComparable || !scope.compared || scope.skipped
    ? 'Incomplete comparison' : 'Current comparison';
  return <section aria-label="Portfolio comparison" style={{ overflowWrap: 'anywhere', marginBlock: '1rem', lineHeight: 1.6 }}>
    <strong>{status}</strong> · {job.executionMode === 'fixture' ? 'Deterministic check' : 'Connected check'}
    <p>Compared {scope.compared} of {scope.total} other applications. Matching equipment IDs on {scope.matched} application{scope.matched === 1 ? '' : 's'}.</p>
    {!scope.current && <p>Portfolio or case details changed. Run a new investigation before relying on these results.</p>}
    {!scope.targetComparable && <p>This case has no confirmed, readable equipment ID.</p>}
    {scope.skipped > 0 && <p>Equipment records without a supported ID: {scope.skipped}.</p>}
    {job.provider && <ProviderStatus report={job.provider} />}
    <small>Snapshot {scope.version}</small>
  </section>;
}
