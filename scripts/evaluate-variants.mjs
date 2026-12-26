import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { AnalysisInputError, checkCollateralConflicts, checkGroupThreshold } from '@loanwick/analysis';
import { validateCheckResults } from '@loanwick/contracts';

// Synthetic changes to extracted inputs only. Never rewrite the source documents or seed.
function change(snapshot, id, field, value) {
  const source = snapshot.evidence.find(e => e.id === 'ev-' + id + '-' + field);
  const record = field === 'identifier'
    ? snapshot.collateral.find(c => c.id === 'asset-' + id)
    : snapshot.applications.find(a => a.id === 'app-' + id);
  record[field] = value;
  source.extractedValue = String(value);
  source.excerpt = JSON.stringify(field) + ': ' + JSON.stringify(value);
}

const collateral = {
  'reused-identifier': s => change(s, 'excavator-b', 'identifier', ' Ex-0042 '),
  'different-leading-zeroes': s => change(s, 'excavator-b', 'identifier', 'EX-042'),
  'missing-ownership': s => {
    s.collateral.find(c => c.id === 'asset-excavator-b').ownershipEvidenceIds = [];
  },
};
const group = {
  'at-threshold': s => change(s, 'group-b', 'amountCents', 30_000_000),
  'one-cent-over': s => change(s, 'group-b', 'amountCents', 30_000_001),
  'mixed-currencies': s => change(s, 'group-b', 'currency', 'EUR'),
  'missing-amount-source': s => {
    assert.ok(s.evidence.some(e => e.id === 'ev-group-b-amountCents'));
    s.evidence = s.evidence.filter(e => e.id !== 'ev-group-b-amountCents');
  },
};

function outcome(input, check) {
  let results;
  try {
    results = check(input);
  } catch (error) {
    if (error instanceof AnalysisInputError) return { blocked: error.code };
    throw error;
  }
  const findings = validateCheckResults(input, results);
  if (!findings.length) return { findingType: null };
  if (findings.length > 1) return { unexpectedFindingCount: findings.length };
  const [{ findingType, evidenceState, evidenceIds, facts }] = findings;
  return { findingType, evidenceState, evidenceIds: [...evidenceIds].sort(),
    ...('totalCents' in facts ? { totalCents: facts.totalCents } : {}) };
}

export function evaluateVariants(snapshot, expected) {
  const variants = { ...collateral, ...group };
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(variants).sort(), 'Missing or extra variant expectations');
  const cases = Object.entries(variants).map(([name, prepare]) => {
    const input = structuredClone(snapshot);
    const isGroup = Object.hasOwn(group, name);
    input.applicationId = isGroup ? 'app-group-a' : 'app-excavator-a';
    prepare(input);
    const actual = outcome(input, isGroup ? checkGroupThreshold : checkCollateralConflicts);
    return { name, actual, expected: expected[name], passed: isDeepStrictEqual(actual, expected[name]) };
  });
  return { version: 1, scope: 'Synthetic analysis inputs only', cases, passed: cases.every(c => c.passed) };
}
