import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { extractContract } from '../apps/worker/src/extraction/intake.ts';
import { DOCX } from '../apps/worker/src/extraction/optional.ts';
import { makeTextPdf } from '../apps/worker/src/extraction/pdf-text.ts';

const sample = name => readFileSync(new URL('../apps/worker/tests/' + name, import.meta.url));
const pdf = 'application/pdf';
const identified = method => ({ status: 'extracted', identifiers: [['FL-999999', method]] });
const inputs = [
  ['text', pdf, makeTextPdf(['Equipment serial number: FL-999999']), identified('pdf_text')],
  ['no-identifier', pdf, makeTextPdf(['Business name: Synthetic Demo']), { status: 'extracted', identifiers: [] }],
  ['locked', pdf, sample('locked.pdf'), { status: 'unsupported', identifiers: [] }],
  ['word', DOCX, sample('schedule.docx'), identified('docx'), 'LOANWICK_DOCX'],
  ['scan', pdf, sample('scan.pdf'), identified('pdf_ocr'), 'LOANWICK_OCR'],
];

const cases = [];
for (const [name, type, bytes, expected, flag] of inputs) {
  if (flag && process.env[flag] !== '1') {
    cases.push({ name, skipped: flag + ' disabled' });
    continue;
  }
  const result = await extractContract(type, bytes);
  const actual = {
    status: result.extractionStatus,
    identifiers: result.evidence.filter(e => e.fieldName === 'identifier').map(e => [e.fieldValue, e.extractionMethod]),
  };
  cases.push({ name, expected, actual, passed: isDeepStrictEqual(actual, expected) });
}
const failed = cases.filter(c => c.passed === false).length;
const skipped = cases.filter(c => c.skipped).length;
console.log(JSON.stringify({ fixtureVersion: 1, scope: 'Synthetic extraction only', total: cases.length,
  evaluated: cases.length - skipped, skipped, failed, passed: failed === 0, cases }, null, 2));
if (failed) process.exitCode = 1;
