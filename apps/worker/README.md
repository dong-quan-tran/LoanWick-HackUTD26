# LoanWick worker

The worker claims an investigation, runs the deterministic collateral and group checks, records bounded tool events, and stores findings from `toDatabaseFindings`. The model may explain those results. It does not invent a fraud match, send a borrower question, or approve a loan. An officer sends drafts.

JSON, CSV, and text-PDF intake lives in this package. The public site is unchanged and does not receive `NVIDIA_API_KEY`. Do not put that key in `VITE_*` or the website bundle.

## Document intake

Use synthetic data only. The built verification screen accepts files up to 10 MB. Text PDFs work by default. The worker also accepts JSON and CSV through its extraction API. Authorized uploads must also fit their grant. An empty request to the demo API runs a sample.

A PDF needs the PDF header, a matching media type and selectable text with at least one recognized field. A password prompt requires an unlocked copy. Export damaged documents again. For scans, supply a searchable copy or enable OCR. A browser file check alone cannot establish readability.

A readable field can supply evidence even if the serial is missing. Check the page and excerpt before relying on it. Recognition of a label does not establish the accuracy of its value. The demo API returns HTTP 422 when extraction fails or is unsupported. Authorized intake can retain unsuccessful uploads with their status and no evidence.

The following settings apply to the built demo worker. Both default to off. Set them in the worker process and restart it. Deploy the web app and worker together because upload responses must include source hashes and review fields.

| Setting | Dependencies | Coverage |
| --- | --- | --- |
| `LOANWICK_DOCX=1` | Python 3 on PATH and the bundled docx.py helper | UTF-8 Word body paragraphs including table cells, numbered from one. No headers, images or tracked-change resolution. |
| `LOANWICK_OCR=1` | Poppler pdftoppm and Tesseract with English data on PATH | Up to five pages without selectable text per PDF. OCR is a transcription for human review. It cannot clear an application. |

A PDF page with some selectable text can still contain unreadable images. Compare the cited passages against the original. PDF line numbers refer to extracted text order. The worker recognizes the demo labels and ownership sentences, not arbitrary legal language. Each upload represents a single application. Different serials require review even when the contract may intentionally list several assets.

The worker keeps the original passages when values conflict. It withholds disputed fields, skips the model explanation and still reports deterministic findings for supported values. The officer must obtain a corrected copy and resubmit. There is no manual override. Grant-based intake remains separate and does not accept DOCX.

Run the optional checks from the repository root with the dependencies above installed.

```sh
LOANWICK_DOCX=1 LOANWICK_OCR=1 npm test -w @loanwick/worker
LOANWICK_DOCX=1 LOANWICK_OCR=1 npm run test:e2e:service
```

## Modes

`AGENT_MODE=fixture` (the default) never calls NVIDIA. Fixture jobs complete with `modelId` omitted.

`AGENT_MODE=live` stays live when the provider fails. It does not switch to the fixture provider. A live job is completed only with the configured `NVIDIA_MODEL`. A live job refused by a fixture worker is failed as `MODEL_UNAVAILABLE`.

`connectedDatabase` is true only for `runQueuedCloudJob`, which requires `SPACETIMEDB_TOKEN`. Tests use an in-memory claim session and do not call the shared database.

## Environment

Names only. Values stay in `apps/worker/.env`, which is not committed and must not be printed.

- `AGENT_MODE` `fixture` or `live`
- `AGENT_MAX_STEPS` from 1 to 8
- `AGENT_TIMEOUT_MS` from 1000 to 120000
- `WORKER_UPLOAD_DIR` development-only private directory
- `SPACETIMEDB_URI`, `SPACETIMEDB_DATABASE`, `SPACETIMEDB_TOKEN` for a real claim
- `NVIDIA_BASE_URL`, `NVIDIA_API_KEY`, `NVIDIA_MODEL` for live mode
- Optional `NVIDIA_MAX_TOKENS`, `NVIDIA_TEMPERATURE`, `NVIDIA_TOP_P`, `NVIDIA_REASONING_BUDGET`

Copy `.env.example`. A live clock smoke still uses `npm run smoke`.

## Commands

From the repository root:

```text
npm run typecheck --workspace @loanwick/worker
npm test --workspace @loanwick/worker
npm run smoke --workspace @loanwick/worker
npm run investigate --workspace @loanwick/worker
```

`investigate` runs the local demo case unless `SPACETIMEDB_TOKEN` is set. A cloud claim subscribes to `my_user`, `worker_available_jobs`, `worker_snapshots`, and `worker_job_outcomes` before `claimInvestigation`. This machine has no worker-role token, so a live claim against `loanwick-hackutd26-dev` has not been run. `claimEpoch >= 3` is not claimed; the server fails that job as `LEASE_EXHAUSTED`.

## Finding explanations

The worker computes the findings first. After the collateral and group checks, a live provider returns a JSON array in finding order. Each entry contains a zero-based `index`, a `text` explanation of up to 1,000 characters and a nonempty `evidenceIds` list. The worker assigns each entry its deterministic finding key. A missing entry, duplicate source, unsupported citation or citation from another finding invalidates the optional report. Citation checks establish source membership. Staff still need to review the reasoning against the document.

The local HTTP service allows two attempts within 120 seconds, retrying only timeouts and provider errors. A connected job limits provider work to the shorter of the configured timeout and 90 seconds. The worker retains the deterministic findings on provider failure, timeout or rejected output. It still checks cancellation, lease ownership and source revisions before completion. Configuration and database errors remain separate.

The private report records the provider outcome, model and elapsed milliseconds. Staff receive the report through `staff_jobs`. Failure reports contain the configured model and no generated prose. The worker selects a standard clarification template for each accepted finding. An officer previews and sends the request. A stale finding requires a new investigation.

Run `npm test -w @loanwick/worker` for scripted provider coverage and `npm run test:database:local` for the connected tests on disposable databases. Those tests use synthetic data and do not contact NVIDIA.

## Job rules

The worker claims one queued job, keeps that claim epoch, and reads only that job's snapshot. Tool events use sequence 1, 2, 3, and so on, status `started`, `succeeded`, or `failed`, summaries of at most 280 characters with no newlines, and `durationMs` of at most 120000. Over-long durations fail the job instead of being clipped. Findings passed to `completeInvestigation` are recomputed with `toDatabaseFindings`. Fixture completion omits `modelId`. Stale inputs call `failInvestigation` and do not complete. The same completion payload may be tried up to three times after a transient transport error, and it is not retried after `STALE_RESULTS` or with refreshed revisions. A claim is not retried. Draft creation happens after accepted finding ids exist. Draft failure leaves the investigation succeeded. The worker does not call `sendClarification` or `decideFinding`.

## Grant-based intake

Supported uploads are JSON, CSV, and text PDFs, at most 10 MB. The grant's application, request, document type, and uploader are authoritative. A caller-supplied role or case id is not. A browser `Origin` that does not match the allowed origin is rejected. A request that sends a cookie must also send the matching CSRF token. Bytes are hashed with SHA-256 and stored under an internal `wk_` plus 32 hex characters. JSON evidence uses `$.field` locators. CSV evidence uses `row N column name`. PDF text comes from `unpdf` 2.1.0 `extractText(bytes, { mergePages: false })`, one string per page. Missing fields stay unknown. Malformed extraction is `failed` with no evidence. A PDF with no extractable text is `unsupported` by default. Review flags block attachment. No fixture document is substituted.

Worker-local storage is development-only. `cleanupUnattachedUploads` deletes unattached private files older than 24 hours from `WORKER_UPLOAD_DIR`. It does not delete canonical fixtures. If the application revision changes before attachment, attachment is refused.

The website at https://loanmebro.vip was not changed by this intake. Uploads are not accepted there until an officer grant and a worker token are wired to this extractor.

Text PDFs are parsed from their bytes. Expected-result sidecars are not model input and are not treated as findings.
