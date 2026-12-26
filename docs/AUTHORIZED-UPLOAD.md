# LW-03 · From an authorized PDF to a saved finding

An upload adds a document to an existing application. The application ID comes from the officer’s authorized portfolio. The file does not create a new borrower or application. The built demo uses a different API and a synthetic portfolio.

## What the connected path saves

| Step | Code | State and checks |
| --- | --- | --- |
| Select a case | [Live adapter](../apps/web/src/adapters/live.ts), [browser upload](../apps/web/src/adapters/upload.ts) | The officer selects an existing application. The adapter checks for a prior upload by digest and pending receipts. It requests a short-lived grant for a collateral schedule. |
| Authorize and claim | [Upload reducers](../spacetimedb/src/evidence.ts), [HTTPS handler](../spacetimedb/transport/upload.ts) | The database binds the grant to the uploader, worker, application revision, optional request, type, size and expiry. The worker verifies possession of the secret and claims the grant before reading the file. |
| Stage bytes | [Storage callback](../spacetimedb/transport/upload-store.ts), [worker intake](../apps/worker/src/extraction/intake.ts) | The callback uses the pre-claim scope, reads the declared format and stages the original and metadata under a random private key. It checks the SHA-256 digest and prepares evidence. The browser sends no original filename, so the callback uses the generated document ID and extension. |
| Commit attachment | [attachDocument](../spacetimedb/src/evidence.ts) | The database rechecks authorization and revision at commit, saves document metadata and evidence, consumes the grant and advances revisions in one transaction. The original stays outside the database. The staff projection excludes the storage key. A failed commit can leave a staged file for cleanup. |
| Confirm collateral | [confirmSchedule](../spacetimedb/src/evidence.ts), [scope](../spacetimedb/src/scope.ts) | An officer must confirm a claim using current evidence and the expected collateral revision. A supported ownership conflict requires collateral schedule evidence. Attaching a supporting document alone creates no claim. |
| Compare and save | [Jobs](../spacetimedb/src/investigations.ts), [worker projections](../spacetimedb/src/views.ts), [analysis adapter](../packages/database-adapter/src/index.ts) | The officer requests a job. The worker claims it, reads the scoped snapshot and completes it with evidence IDs and the claim epoch. The database checks source revisions. Fresh staff subscriptions recover the finding, documents and excerpts. |
| Correct and rerun | [Source checks](../spacetimedb/src/scope.ts) | Replacing a schedule retires its old claims. A change in source membership or revisions makes the saved finding stale. A new job uses the corrected scope. |

## Reproduce the trace

Run `npm run test:database:local` with the [local database prerequisites](DATABASE-TESTS.md). The [integration test](../integration/database/analysis.test.ts) uses a loopback HTTPS server, disposable SpacetimeDB 2.14.0, real worker extraction, temporary private storage and synthetic PDFs.

1. Upload a supporting PDF to case 3. Check that the snapshot includes the document and evidence but has no new collateral claim.
2. Attach schedules for cases 3 and 4 listing LW-3100. Confirm both claims as the officer. Verify that a grant replay is denied, the saved hashes match the originals and the private files cannot be read for another case.
3. Run the shared collateral check on the claimed snapshot. In a new reviewer connection, recover one current conflict and four evidence records across the two documents.
4. Replace case 4’s schedule with version 2 listing LW-3200. Verify the reviewer sees the old finding as stale before rerunning. The new comparison has no matching source case and the old finding remains available.

## Run the local service

Use synthetic data and a disposable database. Install dependencies with `npm ci` and `npm ci --prefix spacetimedb`. Follow the [local database setup](../spacetimedb/README.md) to seed a demo and obtain its private sessions file. Supply a trusted local TLS certificate for 127.0.0.1. Keep the keys, session file and original files outside the web app.

From the repository root, run the intake worker in its own terminal. Replace the example paths with local paths.

```sh
export LOANWICK_UPLOAD_SESSIONS=/private/demo/sessions.json
export LOANWICK_UPLOAD_KEY=/private/tls/upload.key
export LOANWICK_UPLOAD_CERT=/private/tls/upload.crt
export LOANWICK_UPLOAD_DIR=/private/demo/uploads
export LOANWICK_WEB_ORIGIN=http://127.0.0.1:5174
npm --prefix spacetimedb run upload:local
```

The server listens on 127.0.0.1, using port 9443 unless LOANWICK_UPLOAD_PORT is set. Start the web app separately.

```sh
VITE_UPLOAD_ORIGIN=https://127.0.0.1:9443 VITE_UPLOAD_WORKER_ID=worker VITE_CONTRACT_UPLOAD_ENABLED=true npm run dev:web:live
```

Open /verify and sign in as an officer. Select an application with zero or one active collateral claim. Upload a text PDF with an equipment serial number and an explicit ownership statement. Check the excerpts and digest before confirming. The live investigation requires a separate investigation worker. Uploading a file alone does not start it.

## Browser coverage and limits

The disposable browser launcher provisions a loopback HTTPS endpoint using OpenSSL. Run `npm run test:e2e:database` with LOANWICK_WEB_DATABASE_SOURCE set to this checkout and the pinned CLI available. The browser test keeps live job failure separate from deterministic analysis. No external model is called.

## Replacements and portfolio history

The officer reviews the old and new identifiers before confirming a replacement. Confirmation checks the expected revision, previous claim and newer schedule evidence in one transaction. It retires the old document and claim, records the replacement and creates the new claim. Retrying confirmation of the same active document has no additional effect. Multiple active claims require manual review.

Each worker claim records a private snapshot keyed by job and claim epoch. The denominator includes every other application in the organization. The numerator counts active cases with equipment IDs backed by current evidence when the target also has a supported ID. Matching cases count once. A matching ID alone does not establish an ownership conflict. Staff see aggregate coverage and a snapshot version. Workers continue to receive only the related case details needed for analysis.

The browser test compares four of seven other applications. Correcting the matching schedule marks the previous result stale before a new snapshot shows zero matches. The database test then confirms equipment on another case, rejects completion against the earlier scope and verifies five of seven cases are comparable. Publish the matching module and client together. Rerun investigations that predate stored scopes.

## Original downloads

Publish the matching database module, generated client and HTTPS worker together. The worker subscribes to `worker_downloads`. Only current documents with an attached upload receipt and a retained local original can be retrieved. Officers and reviewers need access to the case in their organization. Borrowers can retrieve only their own uploads on their own cases.

The client requests a single-use grant lasting at most 60 seconds. It submits the secret to `POST /documents/original` in the `x-download-secret` header over HTTPS. Keep that header out of logs. The database stores only the digest of the secret. The assigned worker matches the private receipt and verifies the bytes against the document hash. Immediately before release, the database rechecks the reader, worker, case, version and expiry, consumes the grant and records `original_accessed`. This event records authorization to release bytes. It cannot establish whether a browser saved the file. The response uses `no-store` and the client verifies the bytes again.

Deactivation cancels outstanding grants. Reactivation requires a new request. Previously downloaded copies remain outside the service's control.

## Retention and cleanup

Use a separate private directory per database. The local worker checks on startup and hourly while running. These limits are demo defaults for synthetic files.

- **Revoked staging files** become eligible after 24 hours. Cleanup requires a matching key and application on a revoked grant with no attached document.
- **Attached originals** expire after 30 days. The database checks document creation time and the worker checks file modification time independently. Cleanup uses file age and removes the original and private metadata only for a matching attached receipt and application. Superseded versions lose download access immediately. Structured evidence, receipts and audit history remain.

Reconcile unknown or unmatched files manually. If the worker is offline, physical deletion waits until cleanup runs again. Database restart recovery and production deployment remain untested.
