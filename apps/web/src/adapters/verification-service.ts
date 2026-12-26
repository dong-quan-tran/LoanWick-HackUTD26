import { normalizeIdentifier } from '@loanwick/analysis';
import { z } from 'zod';
import { ProviderReportSchema, ApplicationSchema, CentsSchema, DocumentMetadataSchema, EvidenceSchema, FindingSchema, IdSchema, ToolEventSchema } from '@loanwick/contracts';

const RelatedApplicationSchema = ApplicationSchema.pick({ id: true, businessName: true, amountCents: true, currency: true });
const findingShape = FindingSchema.shape;
export const VerifiedUploadSchema = z.object({
  provider: ProviderReportSchema.optional(),
  assistantSummary: z.string().nullable(), explanationError: z.string().min(1).optional(),
  coverage: z.object({
    status: z.enum(['missing', 'unsupported', 'empty', 'partial', 'complete']),
    compared: z.number().int().nonnegative(), total: z.number().int().nonnegative(), skipped: z.number().int().nonnegative(),
  }),
  applicationId: IdSchema, filename: z.string().min(1).max(200), executionMode: z.enum(['live', 'fixture']), model: z.string().min(1).max(200),
  reviewFields: z.array(z.string().min(1).max(80)).max(20).optional(),
  extracted: z.object({ businessName: z.string().nullable(), amountCents: CentsSchema.nullable(), currency: z.string().nullable(), identifier: z.string().nullable(), exclusiveOwnershipClaim: z.boolean().nullable() }),
  comparedWith: z.array(z.object({ id: IdSchema, businessName: z.string() })).max(1_000), tools: z.array(z.object({ name: ToolEventSchema.shape.toolName, status: ToolEventSchema.shape.status })).max(100),
  findings: z.array(z.object({
    id: findingShape.deduplicationKey, findingType: findingShape.findingType, severity: findingShape.severity, title: findingShape.title, explanation: findingShape.explanation,
    uncertainty: findingShape.uncertainty, suggestedNextStep: findingShape.suggestedNextStep, applicationIds: findingShape.applicationIds, evidenceIds: findingShape.evidenceIds, facts: findingShape.facts,
  })).max(100),
  case: z.object({
    application: z.object({ id: IdSchema, businessName: ApplicationSchema.shape.businessName }), relatedApplications: z.array(RelatedApplicationSchema).max(1_000),
    evidence: z.array(EvidenceSchema).max(1_000), documents: z.array(DocumentMetadataSchema.pick({ id: true, applicationId: true, displayFilename: true, version: true }).extend({ sha256: DocumentMetadataSchema.shape.sha256.optional() })).max(1_000),
  }),
});

const resultSchema = z.discriminatedUnion('source', [
  VerifiedUploadSchema.extend({ source: z.literal('uploaded-contract'), reviewFields: z.array(z.string().min(1).max(80)).max(20), sha256: z.string().regex(/^[a-f0-9]{64}$/) }),
  VerifiedUploadSchema.omit({ filename: true, extracted: true, comparedWith: true }).extend({ source: z.literal('server-demo') }),
]);

export type VerificationResult = z.infer<typeof resultSchema>;

export function hasLiveExplanation(result: Pick<VerificationResult, 'executionMode' | 'explanationError' | 'assistantSummary'>): boolean {
  return result.executionMode === 'live' && !result.explanationError && Boolean(result.assistantSummary?.trim());
}

// The API key remains on the server. The request sends the selected contract itself,
// never the local fixture snapshot or an officer's database session token.
export async function requestVerification(upload?: { file: File; sha256: string }, signal?: AbortSignal): Promise<VerificationResult> {
  const file = upload?.file;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 150_000);
  try {
    const response = await fetch('/api/investigate', {
      method: 'POST',
      ...(file ? { body: file, headers: { 'content-type': /\.docx$/i.test(file.name) ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf', 'x-filename': encodeURIComponent(file.name) } } : {}),
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    });
    if (response.status === 429) throw new Error('The verification service is busy. Please try again shortly.');
    let body: unknown;
    try { body = await response.json(); }
    catch { throw new Error('The verification service returned an invalid response. No AI result was confirmed.'); }
    if (!response.ok) {
      const message = typeof body === 'object' && body !== null && 'message' in body && typeof body.message === 'string'
        ? body.message.slice(0, 500) : `The verification service did not finish (HTTP ${response.status}).`;
      throw new Error(message);
    }
    // Invalid optional prose must not discard the validated document or its findings.
    if (body && typeof body === 'object' && 'provider' in body && !ProviderReportSchema.safeParse(body.provider).success) {
      body = { ...body, provider: undefined, assistantSummary: null, explanationError: 'INVALID_MODEL_OUTPUT' };
    }
    const parsed = resultSchema.safeParse(body);
    if (!parsed.success) throw new Error('The verification service returned incomplete results. No AI result was confirmed.');
    const result = parsed.data;
    if (result.case.application.id !== result.applicationId ||
        (result.source === 'uploaded-contract'
          ? !upload || result.sha256 !== upload.sha256 || result.applicationId !== `upload-${upload.sha256.slice(0, 12)}`
          : !!upload)) {
      throw new Error('The verification result does not match the requested document.');
    }
    if (result.source === 'uploaded-contract') {
      const own = result.case.documents.find(doc => doc.applicationId === result.applicationId);
      const sources = result.case.evidence.filter(item => item.applicationId === result.applicationId);
      if (!own || own.sha256 !== result.sha256 || !sources.length ||
          sources.some(item => item.documentId !== own.id || item.documentVersion !== own.version) ||
          Object.entries(result.extracted).some(([key, value]) => value !== null &&
            !sources.some(item => item.fieldName === key && item.extractedValue === String(value)))) {
        throw new Error('Document citations do not match the selected contract. Retry verification.');
      }
    }
    const { status, compared, total, skipped } = result.coverage;
    if (compared > total || (result.source === 'uploaded-contract' && total !== result.comparedWith.length) ||
        (status === 'complete' && (skipped || !compared)) ||
        (status === 'partial' && (!skipped || !compared)) ||
        (compared && !['complete', 'partial'].includes(status)) ||
        (result.source === 'uploaded-contract' && compared && normalizeIdentifier(result.extracted.identifier).state !== 'valid')) {
      throw new Error('The verification service returned inconsistent comparison details.');
    }
    const report = result.provider;
    if (report?.outcome === 'succeeded' && (report.explanations.length !== result.findings.length ||
        !result.findings.every(f => report.explanations.some(e => e.findingKey === f.id &&
          e.evidenceIds.every(id => f.evidenceIds.includes(id) && result.case.evidence.some(item => item.id === id)))))) {
      return { ...result, provider: undefined, assistantSummary: null, explanationError: 'INVALID_MODEL_OUTPUT' };
    }
    return result;
  } catch (error) {
    if (controller.signal.aborted) throw new Error(signal?.aborted ? 'Verification cancelled.' : 'The verification service timed out. No AI result was confirmed.');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
