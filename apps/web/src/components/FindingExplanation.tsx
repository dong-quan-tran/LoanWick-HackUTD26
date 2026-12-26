import type { ProviderReport } from '@loanwick/contracts/domain';

export function FindingExplanation({ report, findingKey, evidenceIds }: {
  report: ProviderReport | undefined; findingKey: string; evidenceIds: string[];
}) {
  if (report?.outcome !== 'succeeded') return null;
  const note = report.explanations.find(item => item.findingKey === findingKey);
  if (!note?.evidenceIds.length || !note.evidenceIds.every(id => evidenceIds.includes(id))) return null;
  return <details style={{ overflowWrap: 'anywhere' }}>
    <summary>AI explanation · {report.model}</summary>
    <p>{note.text}</p>
    <small>Evidence IDs · {note.evidenceIds.join(', ')}</small>
  </details>;
}

export function ProviderStatus({ report }: { report: ProviderReport }) {
  const status = report.outcome === 'succeeded' ? 'AI response received' :
    report.outcome === 'MODEL_TIMEOUT' || report.outcome === 'TIMEOUT' ? 'AI timed out' :
    ['MODEL_UNAVAILABLE', 'PROVIDER_ERROR'].includes(report.outcome) ? 'AI unavailable' : 'AI response rejected';
  return <p>{status} · {report.model} · {report.durationMs} ms</p>;
}
