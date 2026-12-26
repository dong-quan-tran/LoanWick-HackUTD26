import type { StaffCaseView } from '@loanwick/contracts/domain';
import { publicId } from './adapters/ids';
import { readable } from './adapters/types';

function field(text: string, name: string): string | undefined {
  try {
    const value = JSON.parse(text)?.[name];
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function caseTimeline(view: StaffCaseView, live: boolean) {
  const caseId = view.application.id;
  const byId = <T extends { id: string; applicationId: string }>(items: T[]) =>
    new Map(items.filter(item => item.applicationId === caseId).map(item => [item.id, item]));
  const requests = byId(view.clarificationRequests);
  const documents = byId(view.documents);
  const reviews = byId(view.reviews);
  const responses = new Map(view.responses.filter(r => r.applicationId === caseId).map(r => [r.requestId, r]));
  const id = (raw: string) => live ? publicId(raw) : raw;
  function describe(action: string, raw: string) {
    switch (action) {
      case 'clarification_sent': return requests.get(id(raw))?.borrowerSafeMessage;
      case 'clarification_answered': return responses.get(id(raw))?.message;
      case 'finding_escalated':
      case 'finding_resolved':
      case 'finding_open': return field(raw, 'rationale');
      case 'review_recorded': {
        const review = reviews.get(id(raw));
        if (review) return `${readable(review.checkType)} · ${readable(review.status)} · ${review.rationale}`;
        break;
      }
      case 'document_attached':
      case 'synthetic_correction_selected': {
        const doc = documents.get(id(raw));
        if (doc) return `${doc.displayFilename} · Version ${doc.version}`;
        break;
      }
      case 'schedule_replaced': {
        const previous = documents.get(id(field(raw, 'previous') ?? ''));
        const replacement = documents.get(id(field(raw, 'replacement') ?? ''));
        if (previous && replacement) return `Version ${previous.version} replaced by version ${replacement.version}`;
      }
    }
    return undefined;
  }
  return view.auditEvents.filter(event => event.applicationId === caseId)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(event => ({ event, detail: describe(event.action, event.safeDetails) ?? event.safeDetails }));
}
