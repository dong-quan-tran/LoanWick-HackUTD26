# Synthetic demo and release rehearsal

Follow the [README setup](../README.md#run-the-three-file-demo) first. Use only generated documents. Always keep the preview on loopback. The fixture worker checks synthetic loans without external model requests. The demo cannot issue a lending decision or move funds.

## Three-minute walkthrough

Use [Verify](http://127.0.0.1:5188/verify). Select one generated PDF at a time, press **Verify contract** and wait for the result. Return to the same URL in the same tab for each new file.

### 1. Review a conflict

Choose `demo-files/conflict.pdf`. Expand the concern to compare the claims on FL-004821. Three applications claim exclusive ownership. Use **Source passages** to inspect the uploaded text. A conflict warrants investigation.

![One concern for equipment FL-004821 across three applications](demo/conflict.png)

### 2. Explain the scope of a no-match result

Choose `demo-files/no-match.pdf`. The worker finds no matching FL-999999 among the three comparable loans. The other five records are outside this comparison. The result cannot clear the entire portfolio.

![No equipment conflict among three of eight synthetic loans](demo/no-match.png)

### 3. Request missing evidence

Choose `demo-files/incomplete.pdf`. No equipment ID was provided. Ask for a corrected schedule. Zero loans were compared and the upload stays out of Applications.

![Missing equipment ID with zero comparisons](demo/incomplete.png)

### Reset

Open [Applications](http://127.0.0.1:5188/applications) in the same tab. The two complete uploads bring the eight initial applications to ten. Expand **Demo controls**, click **Reset synthetic demo** and confirm. The officer view returns to eight cases. Reload and check that the search and filters are clear. Cancel keeps the current run. A reset affects only this tab’s fixture state. It does not delete files or change a database.

## How it fits together

The built web client runs at `127.0.0.1:5188`. The [preview launcher](../scripts/demo/preview.mjs) serves `apps/web/dist`, regenerates the three named files and forwards `/api/health` and `/api/investigate` to the worker on `127.0.0.1:18787`. The [worker launcher](../scripts/demo/worker.mjs) sets `AGENT_MODE=fixture` and `WORKER_API_PORT=18787`. The worker extracts source passages, compares IDs against the synthetic portfolio and returns evidence to the browser. Completed submissions use tab-local state. The eight stored seed applications in the [analysis evaluation](EVALUATION.md) are a separate test set.

The standard demo uses searchable PDFs up to 10 MB. Optional `LOANWICK_DOCX=1` requires Python 3. Optional `LOANWICK_OCR=1` requires Poppler and Tesseract with English data. Scans need human confirmation. Locked files need an unlocked copy. See [reader limits](../apps/worker/README.md#document-intake), [architecture](ARCHITECTURE.md) and [connected setup](DATABASE-TESTS.md).

## Release record

On 2026-12-26 the local staging rehearsal used Linux, Node 24.24.0, npm 11.21.3, web package 0.1.0, Vite 8.3.6, tsx 4.23.15 and Playwright 1.65.0. The worker has no separate version field. Use the paired web and worker commit [dd5c4db](https://github.com/dong-quan-tran/LoanWick-HackUTD26/commit/dd5c4db475761f042c4f55f6d3f0787b8a1939c6) to reproduce the candidate. The fallback is [76dd840](https://github.com/dong-quan-tran/LoanWick-HackUTD26/commit/76dd840822b5883c7678b41790651a66001147b9). Separate database tests used disposable SpacetimeDB 2.14.0. No shared deployment, database migration, public release or live provider was exercised.

## Health and recovery

Run `node scripts/demo/smoke.mjs` from the candidate root after startup and after any restart. It checks the page, proxied health response, document digests, mode, comparison scope and findings. A pass exits zero. A failure exits nonzero and emits only a fixed stage label and status. Retain that line with the time and commit. Keep request bodies, identifiers, credentials and provider responses out of incident notes.

| Failed step or symptom | Operator action |
| --- | --- |
| `frontend` | Verify the build and preview terminal. Use port 5188. The development server on 5173 only runs the sample. |
| `worker-health` | Check the worker terminal and `http://127.0.0.1:18787/api/health`. Restart the worker. If direct health works, check the preview proxy and port. |
| `conflict`, `no-match` or `incomplete` | Stop concurrent uploads, restart the preview to regenerate the files, then retest. Roll back if the mismatch persists. |
| Duplicate upload | Reset the synthetic demo before replaying the same document. |

To reproduce the outage, stop only the worker, leave the preview running and run the probe. Expect `{"demo":"failed","step":"worker-health"}`. Restart the worker and wait for health before retrying.

### Roll back the application pair

1. Keep the candidate checkout. From its root run `git worktree add --detach ../rollback8 76dd840`. In that second directory run `npm ci` and `npm run build:web`. Keep both directories local.
2. Stop the candidate preview and worker. Start the fallback worker in the fallback directory with `AGENT_MODE=fixture WORKER_API_PORT=18787 node --import tsx apps/worker/src/api.ts` in a POSIX shell.
3. The fallback predates the launcher. From the fallback directory use `node --import tsx ../candidate8/scripts/demo/preview.mjs`, replacing `candidate8` with your candidate checkout folder. This keeps the rehearsal tools fixed while serving the old build from the current directory.
4. From the fallback directory run `node ../candidate8/scripts/demo/smoke.mjs` with the same folder substitution. Expect `{"demo":"passed","scenarios":3}`. Use a fresh tab for browser checks.
5. Stop both fallback processes. Start the candidate pair using the README commands and rerun the probe. The outage, fallback and restored candidate all produced their expected results during rehearsal.

Run `npm run test:e2e:service` with both terminals stopped and Playwright Chromium installed to automate the three uploads and reset. Set `LOANWICK_CAPTURE_DEMO=1` to refresh the screenshots.

## Separate connected workflow

The [database browser tests](../apps/web/e2e/database/workflow.spec.ts) use separate local sessions. The following sequence describes the wider review flow. The release control case is separate from the upload correction.

| Step | Identity/case | Expected observable result |
| --- | --- | --- |
| 1 | Seeded officer, app-excavator-a | Application opens through an authorized subscription |
| 2 | Officer investigates | Real job claimed by worker; live mode and actual tool events visible |
| 3 | Staff views conflict | EX-0042 is supported by identifier/ownership excerpts in both excavator cases |
| 4 | Officer previews/sends clarification | Borrower receives only own-case request; no Granite applicant details |
| 5 | app-excavator-a borrower in separate session | Corrected schedule/ownership response is stored and extracted |
| 6 | Officer | New evidence reviewed; original concern resolved with rationale, not automatically by upload |
| 7 | Reviewer | All required current checks passed |
| 8 | Reviewer changes synthetic payment instructions | paymentRevision and applicationRevision advance; payment/document reviews stale |
| 9 | Reviewer attempts release | Server rejects due to stale checks; show actual error/reasons |
| 10 | Reviewer reverifies affected checks | Exactly one immutable simulated release; retry does not duplicate it |

The baseline app-office-a fixture separately illustrates a payment version 2 with version 1 reviews. app-similar-a is the clean control; app-similar-b has missing identifier/ownership and hostile source text. group-a/group-b show confirmed USD 1.1 million requests under a strictly-greater-than USD 1 million synthetic review policy.

Identity labels in the manifest do not grant access. Use the [database runbook](DATABASE-TESTS.md) to provision disposable sessions.

## Failure handling

- If the provider is unavailable, keep the deterministic evidence visible and label the failed explanation. Select fixture mode explicitly for a backup demo. Do not silently fall back.
- For stale results, retain rejected run history and start a new job with current input scope.
- For unsupported files, show the extraction error and request a readable copy.
- After a lost connection, show disconnected/retry and reconcile actual stored operation result before repeating a mutation.
