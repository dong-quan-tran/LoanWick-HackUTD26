# LoanWick evaluation

Measured locally on 2026-12-25 with Node 24 on Linux. The base expectations, analysis variants and extraction cases are each version 1. The eight synthetic applications use contract version 0.1.0.

## Findings and evidence

| Measure | Result |
| --- | --- |
| Correct findings among reported findings (precision) | 4 / 4 |
| Correct findings among expected findings (recall) | 4 / 4 |
| Unexpected findings | 0 / 4 reported |
| Missed findings | 0 / 4 expected |
| Correct citations among emitted citations | 20 / 20 |
| Expected citations recovered | 20 / 20 |
| Verified source references | 51 / 51 across eight documents |
| Skipped collateral claims | 1 / 8 |
| Skipped directional comparisons | 14 / 56 |

A finding must match the type and involved application IDs for the case being evaluated. The two sides of a collateral conflict and the two members of a confirmed group produce four case findings for two distinct concerns. Each citation must match an expected evidence ID on that finding. A wrong amount or citation fails the run even when the finding matches. A rate with a zero denominator is null.

Each application has seven possible peers. One application lacks an equipment identifier, so it skips all seven comparisons. Each of the other seven skips that peer. The report marks these cases missing or partial. A case without a finding can still have incomplete coverage.

## Independent variations

All seven [analysis variants](../fixtures/expected-results/variants-v1.json) matched their labels. Three produced findings for a reused ID, ambiguous ownership and group exposure one cent over the threshold. Two produced no finding for different leading zeroes and exposure exactly at the threshold. Two blocked calculation because of mixed currencies or missing amount evidence. These isolated changes to extracted values do not change the base counts.

## File extraction

With Word and OCR enabled, all five cases matched expectations. Text PDF, Word and scan returned the expected identifier and extraction method. A PDF without an identifier returned none. A locked PDF was unsupported as expected. With both optional readers disabled, three cases ran and the report named the two skips. A skipped case contributes nothing to the evaluated count.

## Reproduce

From the repository root, run the following with Node 24 and npm. For full reader coverage, install Python 3, Poppler and Tesseract with English data.

```sh
npm ci
npm run evaluate
LOANWICK_DOCX=1 LOANWICK_OCR=1 npm run evaluate:extraction
```

The [evaluation workflow](../.github/workflows/evaluation.yml) runs worker checks and saves separate analysis and extraction JSON reports in the `synthetic-evaluation` artifact. The built web app runs against a local fixture worker with optional readers off and on. Some responses are deliberately altered in browser tests to exercise failure handling. The existing [database checks](DATABASE-TESTS.md) use a disposable server and separate synthetic sessions.

This small, hand-labeled set checks for regressions. It cannot estimate real-world fraud detection, general OCR quality or live model accuracy. No external model, production database or deployed proxy was tested.

## Maintaining the fixtures

Keep [base expectations](../fixtures/expected-results/demo.json) independent of the implementation. Give each application a distinct ID. Include a synthetic source label, document version and SHA-256 digest, exact excerpts, JSON locators, extracted values and explicit positive or negative expectations. Update related metadata together and regenerate sample views deliberately with `npm run fixtures:views`.

The evaluator checks the snapshot, identities, source records and stale payment review on `app-office-a` (observed revision 1, current revision 2). The four negative or incomplete cases have no expected findings. Invalid references or mismatches fail the command. The source set includes hostile document text. Live model behavior needs separate verification.
