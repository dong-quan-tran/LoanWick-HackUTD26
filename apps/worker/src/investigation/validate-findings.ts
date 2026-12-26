import { analyzeSnapshot } from "@loanwick/analysis";
import type { AnalysisSnapshot, CheckResult, ProviderReport } from "@loanwick/contracts";

import { WorkerRunError } from "../errors.js";

const FORBIDDEN_EXPLANATION = [
  /fraud is proven/i,
  /proven fraud/i,
  /approve the loan/i,
  /loan is approved/i,
  /guaranteed safe/i,
  /case is safe/i,
];

export type ClaimedFinding = {
  findingType: string;
  severity: string;
  evidenceIds: readonly string[];
  applicationIds: readonly string[];
  totalCents?: number;
};

// Deterministic check output is the only match that may be stored.
export function findingClaimMismatch(snapshot: AnalysisSnapshot, candidate: ClaimedFinding): string | undefined {
  const same = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length && [...left].sort().every((value, index) => value === [...right].sort()[index]);
  const match = analyzeSnapshot(snapshot).results.find((result) =>
    result.findingType === candidate.findingType
    && result.severity === candidate.severity
    && same(result.evidenceIds, candidate.evidenceIds)
    && same(result.applicationIds, candidate.applicationIds)
    && (candidate.totalCents === undefined || result.facts.totalCents === candidate.totalCents));
  if (match) {
    return undefined;
  }
  return "finding does not match the deterministic check";
}

export function assertSupportedExplanation(
  summary: string,
  snapshot: AnalysisSnapshot,
  toolOutputs: readonly string[],
  findings: readonly { evidenceIds: readonly string[] }[],
): void {
  for (const pattern of FORBIDDEN_EXPLANATION) {
    if (pattern.test(summary)) {
      throw new WorkerRunError("INVALID_ARGUMENTS", "explanation claims an outcome the worker cannot decide");
    }
  }
  const authorized = toolOutputs.join("\n");
  // Document excerpts are untrusted and can themselves contain plausible source IDs.
  const known = new Set(snapshot.evidence.map(item => item.id));
  const supported = new Set(findings.flatMap(finding => finding.evidenceIds));
  for (const token of summary.match(/[A-Za-z0-9_-]+/g) ?? []) {
    if (!known.has(token) && !/^ev[-_]/i.test(token)) continue;
    if (!known.has(token) || !supported.has(token) || !authorized.includes(JSON.stringify(token))) {
      throw new WorkerRunError("INVALID_ARGUMENTS", "explanation cites evidence outside the validated findings");
    }
  }
  for (const cited of summary.match(/\b\d{5,}\b/g) ?? []) {
    if (!authorized.includes(cited)) {
      throw new WorkerRunError("INVALID_ARGUMENTS", "explanation cites a number that was not in tool output");
    }
  }
  for (const application of snapshot.applications) {
    if (application.id === snapshot.applicationId) {
      continue;
    }
    if (summary.includes(application.businessName) && !authorized.includes(application.businessName)) {
      throw new WorkerRunError("INVALID_ARGUMENTS", "explanation cites another applicant that was not in tool output");
    }
  }
}

export function deterministicResults(snapshot: AnalysisSnapshot): CheckResult[] {
  return analyzeSnapshot(snapshot).results;
}

type FindingExplanation = ProviderReport["explanations"][number];

// Array positions refer to the worker's immutable list, never a model-supplied database key.
export function parseExplanations(raw: string, snapshot: AnalysisSnapshot, outputs: string[],
  findings: readonly { deduplicationKey: string; evidenceIds: string[] }[]): FindingExplanation[] {
  function invalid(): never {
    throw new WorkerRunError("INVALID_ARGUMENTS", "expected one cited explanation per finding");
  }
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { return invalid(); }
  if (!Array.isArray(rows) || rows.length !== findings.length) return invalid();
  return findings.map((finding, index) => {
    const row = rows[index];
    if (!row || row.index !== index || typeof row.text !== "string" || !row.text.trim() || row.text.length > 1000 ||
        !Array.isArray(row.evidenceIds) || !row.evidenceIds.length ||
        new Set(row.evidenceIds).size !== row.evidenceIds.length ||
        !row.evidenceIds.every((id: unknown) => typeof id === "string" && finding.evidenceIds.includes(id))) return invalid();
    const evidenceIds: string[] = row.evidenceIds;
    assertSupportedExplanation(row.text, snapshot, outputs, [{ evidenceIds }]);
    if (!evidenceIds.every(id => snapshot.evidence.some(item => item.id === id) &&
        outputs.some(output => output.includes(JSON.stringify(id))))) return invalid();
    return { findingKey: finding.deduplicationKey, text: row.text.trim(), evidenceIds };
  });
}
