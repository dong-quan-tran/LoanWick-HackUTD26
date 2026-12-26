# LoanWick · DealPilot development roadmap

[Progress tracker](#progress-tracker) · [Session handoff](#session-handoff) · [Verification](#verification) · [Change log](#change-log)

**Goal** — Give a commercial loan officer a defensible answer to three questions. Which collateral or borrower relationships deserve review? Which document passages support each finding? What information is still missing?

This is the development plan for [Johnny's fork](https://github.com/dong-quan-tran/LoanWick-HackUTD26). Preserve the [HackUTD team credits](../README.md#developer) and [original submission](https://devpost.com/software/loan-wick). The Goldman Sachs track win describes the hackathon project. The milestones below are proposed work for this fork.

## Progress tracker

**Updated 2026-12-26 · 8 of 8 milestones complete**

| ID | Deliverable | Depends on | Status | Evidence or next action |
| --- | --- | --- | --- | --- |
| LW-00 | Audit and local baseline | — | Done | [Baseline](#baseline) at b7501f7 |
| LW-01 | Accurate results and explicit demo mode | LW-00 | Done | [PR #2](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/2) · Merged at 2825bde |
| LW-02 | Document intake and source citations | LW-01 | Done | [PR #3](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/3) · Merged at 8034c44 |
| LW-03 | Persistent portfolio comparisons | LW-01, LW-02 | Done | [PR #4](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/4) · Merged at f44c423 |
| LW-04 | Access controls and document lifecycle | LW-02, LW-03 | Done | [PR #5](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/5) · Merged at 6c26936 |
| LW-05 | Evidence-backed AI explanations | LW-01, LW-03, LW-04 | Done | [PR #6](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/6) · Merged at d2d0f11 |
| LW-06 | Officer, borrower and reviewer workflow | LW-03, LW-04, LW-05 | Done | [PR #7](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/7) · Merged at 91f2219 |
| LW-07 | Evaluation and CI coverage | LW-01 through LW-06 | Done | [PR #8](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/8) · Merged at b9546f8 |
| LW-08 | Reproducible release and demo | LW-07 | Done | [PR #9](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/9) · Merged at 52159fc · [Rehearsal record](DEMO.md#release-record) |

Use **Planned → Ready → In progress → In review → Done**. Use **Blocked** with a specific dependency and the next unblocking action. Mark a milestone Done when its acceptance criteria pass and the change has landed on the fork's main branch. Link the merged PR or commit in the table. LW-00 is preparation and excluded from the total.

## Session handoff

**2026-12-26 · All eight milestones complete.** [PR #9](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/9) merged into `main` at `52159fc` with the [three-file demo](DEMO.md), screenshots, reset regression, health probe and rollback instructions. A clean checkout of candidate `dd5c4db` passed all three scenarios. Stopping the worker produced the redacted `worker-health` failure. The fallback at `76dd840` and the restored candidate both passed. The rehearsal used isolated loopback staging. No remote staging environment, production deployment or live provider was exercised.

**Verification** — 322 local test runs passed. This includes 100 shared, 59 web, 76 worker, 24 disposable database, 25 fixture browser, 18 service browser in each of two reader modes and two connected database tests. Both web builds, type checks, seed evaluation and extraction checks passed. For service tests, stop the local preview and worker first. Use `LOANWICK_CAPTURE_DEMO=1` only when intentionally refreshing screenshots.

**Resume here**

The merged tree matches the reviewed PR head `b775fac`. All four hosted workflows passed. The pre-merge rerun verified the web build, all three demo outcomes, worker outage detection and both browser regressions. No roadmap tasks remain. For a new release, repeat the [rehearsal](DEMO.md#health-and-recovery) against the chosen commit. Hosted deployment remains separate.

**Copy into a new chat**

> Resume LoanWick in dong-quan-tran/LoanWick-HackUTD26. Read docs/LOANWICK_ROADMAP.md on main and check open PRs for a newer version. Read the latest session handoff. If an unfinished task exists, continue it, run relevant tests and update the tracker and handoff. Keep changes on my fork.

## Baseline

The [web app](../apps/web/src/ContractVerification.tsx), [worker API](../apps/worker/src/api.ts), [shared analysis](../packages/analysis/src/index.ts) and [database module](../spacetimedb/README.md) already exist. Some older handoffs describe earlier builds. Verify behavior against current code and tests.

| Local check at b7501f7 | Result |
| --- | --- |
| Shared, web and worker tests | 95 + 48 + 53 passed |
| Chromium browser tests | 23 passed using a separately installed Chromium |
| Type checks, deterministic evaluation, seed consistency and web build | Passed |
| Live NVIDIA, connected database and deployed site | Unverified in this audit |

The worker processed three synthetic text PDFs from [1-demo-pdf-data](https://github.com/dong-quan-tran/LoanWick-HackUTD26/tree/1-demo-pdf-data/fixtures/demo-pdfs) in fixture mode. Each run loaded eight seeded loans. LW-01 established that three have comparable equipment IDs. These files were on a separate branch at audit time.

| PDF | Observed | Required officer-facing result |
| --- | --- | --- |
| 01-duplicate-collateral.pdf | FL-004821, one finding | Show the conflicting claim and both source excerpts |
| 02-unique-collateral.pdf | DEMO-PS-783260, zero findings | No conflict among the three comparable loans |
| 03-missing-serial.pdf | Null identifier, zero findings | Incomplete comparison and a request for the ID |

Before LW-01 the UI could give the same reassuring message for the last two cases. Local development could also run a staged sample investigation after file selection. In a production fixture build, the UI posts the file to `/api/investigate`. The connected database adapter uses a separate flow. Test each path explicitly.

## Milestones

### LW-01 · Verification accuracy

- [x] **LW-01a** Carry comparison coverage from analysis through the API to the screen. Track missing, unsupported and skipped identifiers independently of findings. Cover all three PDFs above, a mixed case with both a conflict and a skipped item, and an empty comparison set.
- [x] **LW-01b** Separate “Run sample” from “Verify contract”. When upload processing is unavailable, explain why and offer an explicit sample action. Never silently substitute fixture results for a selected file.
- [x] **LW-01c** Show dataset, comparison count, all findings and actual AI outcome. Keep deterministic findings visible when an explanation fails. Test timeouts, HTTP 429, malformed responses and stale responses after reset.
- [x] **LW-01d** Review [20f1bdd](https://github.com/dong-quan-tran/LoanWick-HackUTD26/commit/20f1bdd6e969c85cd0b5b1447ff6c01e84927554) for reusable UI and service tests. A trial merge conflicted in ContractVerification.tsx. Preserve newer duplicate-submission behavior and the connected flow. Update the README's mode descriptions.

**Acceptance** — A missing ID, a completed comparison with no match and a confirmed conflict produce distinct results. Every uploaded-file result can be traced to the selected file. The UI never claims successful AI review solely because a model name was configured.

### LW-02 · Document intake and citations

- [x] Validate type, content, size and readability before processing. Document text PDF support first, then add DOCX and scanned PDF OCR behind separate capability checks.
- [x] Keep source hash, page or paragraph, excerpt and extraction method for each field. Route ambiguous serials, amounts and ownership claims to human confirmation.
- [x] Test blank, encrypted, corrupt, mismatched and low-quality files alongside valid examples. Show actionable errors for unsupported inputs.

**Acceptance** — An officer can locate each reported value in the original synthetic document. Unreadable fields remain unknown and cannot silently become a completed check.

### LW-03 · Persistent portfolio comparisons

- [x] Connect authorized upload, document record, worker claim, investigation snapshot and stored findings. Keep seeded portfolios clearly labeled and separate.
- [x] Compare against the authorized portfolio, exclude self-matches and record the comparison scope and snapshot version. Handle retries without duplicating applications.
- [x] Invalidate stale results when documents, relationships or portfolio membership change. Preserve the previous run for audit.

**Acceptance** — Upload two synthetic cases sharing an asset, reload in a second authorized session and recover the conflict with evidence. Correct one case and verify that the old result is marked stale before rerunning.

### LW-04 · Access controls and document lifecycle

- [x] Enforce officer, borrower, reviewer and worker access on the server throughout development. Test cross-case denial, revoked access, expired grants and role changes.
- [x] Restrict original-file retrieval, log authorized access and define retention and deletion behavior. Keep credentials and private file locations out of browser bundles, logs and test artifacts.
- [x] Restrict borrower messages and projections to approved own-case context. Test that another business's name, identifiers and excerpts stay private.

**Acceptance** — Automated role tests verify allowed and denied reads, downloads and actions. A revoked session cannot retrieve a previously accessible document.

### LW-05 · Evidence-backed AI explanations

- [x] Bind explanations to validated findings and source IDs. Reject unsupported citations and treat uploaded instructions as document content.
- [x] Record provider outcome, model used and run time. Bound retries and timeouts. Separate deterministic results from optional generated prose.
- [x] Draft clarification questions for officer approval. Keep sending, relationship confirmation and review decisions under human control.

**Acceptance** — Provider outages, invalid citations and conflicting document instructions leave the underlying checks unchanged. Verify connected mode separately with approved synthetic inputs.

### LW-06 · Case review experience

- [x] Preserve the Applications home and verification desk described in PRODUCT.md. Prioritize incomplete checks, unresolved conflicts and stale cases in the work queue.
- [x] Show side-by-side evidence, comparison scope and the next action. Track officer requests, borrower responses, reviewer decisions and reasons in a timeline.
- [x] Exercise keyboard navigation, screen-reader labels, reduced motion and narrow mobile layouts across all three roles.

**Acceptance** — A reviewer can reconstruct a case from upload through clarification, correction and recheck. A borrower sees only their own approved request. Any release remains simulated.

### LW-07 · Evaluation and continuous integration

- [x] Expand the eight seeded applications with independent expected results for reused identifiers, ownership ambiguity, group exposure, mixed currencies and incomplete evidence.
- [x] Report true and false matches, missed conflicts, skipped checks and citation accuracy with denominators. Keep extraction failures separate from analysis failures.
- [x] Add worker checks and production-response browser tests to CI. Keep credential-free checks reproducible. Label connected tests separately and record skipped checks.

**Acceptance** — Every regression has a repeatable fixture. CI detects incorrect clean results, missing evidence and role leaks. Publish measured results and limitations with the fixture version.

### LW-08 · Release and demo

- [x] Document clean setup, configuration names, architecture, supported formats, known limits and troubleshooting. Preserve attribution and separate the competition snapshot from subsequent development.
- [x] Prepare a resettable synthetic demo covering conflict, no match and incomplete evidence. Add a short walkthrough and screenshots.
- [x] Rehearse staging deployment, health checks, redacted failure monitoring and rollback. Record the release commit and verified service versions.

**Acceptance** — A fresh checkout can reproduce the demo from the README. An operator can identify a failed worker, restore the previous build and rerun the smoke checks.

## Verification

Use Node.js 22.12+ and npm from the repository root. The audit used Node 24. Run focused tests while iterating and record the exact commands used before handoff.

```sh
npm ci
npm run check
npm run evaluate:extraction
npm run typecheck --workspace @loanwick/worker
npm test --workspace @loanwick/worker
npm run build:web
npx playwright install chromium
npm run test:e2e
npm run test:e2e:service
npm run build:live --workspace @loanwick/web
```

Run the worker and browser suites separately from `npm run check`. For the full extraction and service checks, set `LOANWICK_DOCX=1` and `LOANWICK_OCR=1` with [reader dependencies](EVALUATION.md#reproduce) installed. Repeat the service suite with both settings disabled.

For database changes, follow [DATABASE-TESTS.md](DATABASE-TESTS.md) for the required CLI and disposable server setup. Run `npm ci --prefix spacetimedb`, `npm run test:database:local` and the applicable connected browser suite. Keep provider credentials server-side. Record fixture, mocked, local database and connected provider results separately.

## Product boundaries

Use synthetic data for development and public demos. A match is a review concern, and a missing match only describes the records and identifiers actually checked. Shared names or addresses alone cannot establish borrower identity. Keep the synthetic exposure policy labeled. No automatic lending decisions, fraud verdicts or money movement. Any real-data pilot requires a separate review of access, privacy, retention and operating requirements.

## Change log

- **2026-12-23** — Established the audit baseline, documented three PDF outcomes and selected LW-01a as the first implementation task.
- **2026-12-23** — Implemented LW-01a–d and opened [PR #2](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/2). Awaiting review and merge.
- **2026-12-23** — Confirmed the LW-01 merge and started LW-02 with PDF intake checks and synthetic regression cases.
- **2026-12-23** — Added LW-02 source passages and independent DOCX and OCR support. Conflicting values require a corrected submission. Browser tests cover both settings.
- **2026-12-23** — Merged LW-02 and tested a real HTTPS upload, reviewer reload and correction against disposable SpacetimeDB for LW-03.
- **2026-12-23** — Connected the local HTTPS worker and officer confirmation screen for initial collateral schedules. Added a second-session reviewer test.
- **2026-12-23** — Verified schedule replacement, stale results and portfolio history in Chromium for PR #4.
- **2026-12-23** — Merged LW-03 and started LW-04 with permanent upload grant revocation on account deactivation.
- **2026-12-24** — Completed LW-04 implementation in [PR #5](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/5). Verified original downloads, revocation in an existing session, borrower isolation and retention cleanup.
- **2026-12-25** — Merged LW-04 and started LW-05 with exact evidence ID checks for case summaries.
- **2026-12-25** — Verified LW-05 citation checks, provider failure handling and officer approval with synthetic cases.
- **2026-12-25** — Merged LW-05 and started the LW-06 staff timeline.
- **2026-12-25** — Added queue priorities, next actions and three-role mobile and connected browser coverage for LW-06.
- **2026-12-25** — Reviewed and merged LW-06 at `91f2219` after 297 local tests passed. Started LW-07 evaluation work.
- **2026-12-25** — Added seven independently labeled LW-07 analysis variants and regression tests for omitted expectations and blocked checks mislabeled clean.
- **2026-12-25** — Completed LW-07 evaluation metrics, independent extraction reporting and worker and service CI checks. Published [version 1 results](EVALUATION.md).
- **2026-12-26** — Merged LW-07 in [PR #8](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/8) and began LW-08 by testing setup and reset on a fresh checkout.
- **2026-12-26** — Added the sample walkthrough and a browser regression for canceling, confirming and reloading the synthetic reset.
- **2026-12-26** — Rehearsed the three synthetic outcomes, worker outage and local rollback for [PR #9](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/9). Recorded screenshots, service versions and the recovery procedure.
- **2026-12-26** — Merged [PR #9](https://github.com/dong-quan-tran/LoanWick-HackUTD26/pull/9) at `52159fc` and completed LW-08.
