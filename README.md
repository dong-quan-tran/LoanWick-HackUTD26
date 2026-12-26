# LoanWick's DealPilot - HackUTD

> **Winner, Goldman Sachs Track — HackUTD 2026: ZeroDay**
>
> [View our project on Devpost](https://devpost.com/software/loan-wick)

DealPilot is a hackathon prototype for evidence-backed commercial-loan investigation and human clarification. All included applications and documents are synthetic. No money moves.

The [development roadmap](docs/LOANWICK_ROADMAP.md) tracks work on this fork. See the [database test scope](docs/DATABASE-TESTS.md) for connected workflow limits.

## Run the three-file demo

The award and [original submission](https://devpost.com/software/loan-wick) above describe the HackUTD team project. This fork adds the release rehearsal below. Keep all inputs synthetic.

Use Node 24 and npm. Run each command from the repository root. No account, API key or database is needed.

1. Run `npm ci` and `npm run build:web`.
2. Start `npm run demo:worker`. Leave it running.
3. In a second terminal start `npm run demo:preview`. It creates three PDFs under `demo-files/`.
4. In a third terminal run `npm run demo:smoke`. Expect three passing scenarios.
5. Open [Verify](http://127.0.0.1:5188/verify), choose `conflict.pdf` and click **Verify contract**. Repeat with `no-match.pdf` and `incomplete.pdf`. Use **Applications → Demo controls → Reset synthetic demo** in the same tab before repeating.

See the [screenshots, expected results and rollback steps](docs/DEMO.md). This loopback preview is for local rehearsal only. Stop both processes with Ctrl+C.

## Frontend

Run `npm ci` and `npm run dev:web`, then open http://127.0.0.1:5173/verify. Use synthetic data only.

| Mode | What happens |
| --- | --- |
| Local development | **Try a sample verification** runs the synthetic case. File selection checks format and size locally. It cannot verify a selected document. |
| Built demo | `npm run build:web` creates the UI. Serve it with a same-origin `/api/investigate` proxy to the [worker](apps/worker/README.md) started with `npm run api -w @loanwick/worker` (default port 8787). The worker accepts text PDFs up to 10 MB. DOCX and scanned PDFs require [separate worker settings](apps/worker/README.md#document-intake). The sample sends no file. |
| Connected database | `npm run dev:web:live` uses authorized sessions and a separate upload grant and investigation workflow. See the [frontend handoff](docs/FRONTEND.md) for prerequisites. |

Open **Source passages** to check the selected file’s SHA-256 digest, excerpts, locations and extraction methods. If terms disagree, confirm them with the borrower and submit a corrected copy. OCR results always need confirmation.

The built demo checks a synthetic portfolio. Three of eight loans have comparable equipment IDs. A missing ID, unsupported identifier, empty comparison or skipped record requires review. Incomplete uploads stay on the verification screen and are excluded from Applications. A completed comparison only covers eligible records. A live AI explanation appears only when the worker returns one successfully. Rule-based findings remain visible if the explanation fails.

### Rehearse and reset the sample

1. From a clean checkout with Node 24, run `npm ci` and `npm run dev:web`. Open [Verify](http://127.0.0.1:5173/verify) and choose **Try a sample verification**. No credentials or file upload are required.
2. After **Verification complete**, open [Applications](http://127.0.0.1:5173/applications) in the same tab. Check that one application has been investigated. Open Cedar Demo Excavation to compare the two ownership claims for equipment EX-0042.
3. Return to **Applications**. Expand **Demo controls** at the bottom and choose **Reset synthetic demo**. Cancel keeps the current run. Confirm restores the officer view, clears the filters and simulated failure, and returns the eight original applications with zero investigated. Reload to verify the reset persisted.

This resets local fixture data in the current tab. Connected database sessions have separate setup and cleanup.

## Local setup

Use Node.js 22.12+ (validated locally on 24.9.0) and npm. From the repository root:

```sh
npm ci
npm run check
```

PowerShell users can use `npm.cmd` if local execution policy blocks npm.ps1.

| Command | Behavior |
| --- | --- |
| npm run build | Build shared contracts, pure analysis, and the database adapter |
| npm run typecheck | Build packages and type-check tests/configuration |
| npm test | Build and run Vitest regression/fixture checks |
| npm run evaluate | Compare deterministic outputs with independent expected fixtures and verify source hashes/excerpts |
| npm run evaluate:extraction | Score synthetic file readers separately and list disabled readers in the [evaluation report](docs/EVALUATION.md) |
| npm run fixtures:views | Regenerate explicitly synthetic staff/borrower view samples |
| npm run dev:web | Start the fixture frontend at http://127.0.0.1:5173 |
| npm run dev:web:live | Start the frontend against a live database |
| npm run test:web | Run the web unit tests |
| npm run test:e2e | Run the fixture browser tests |
| npm run test:e2e:service | Build the demo and test PDF uploads in Chromium against a local fixture worker |
| npm test -w @loanwick/worker | Run worker tests after building the shared packages |
| npm run test:database:local | Start a disposable server, run both live suites, and stop the server |
| npm run fixtures:database | Regenerate the source-backed database seed |
| npm run test:database | Run the real analysis/database bridge against a ready loopback server |
| npm run check | Typecheck, shared tests, evaluation, database seed check, and web typecheck/tests |

Run build before importing the packages from Node. Package dist files are generated and ignored; do not edit or commit them. Dependency versions are pinned in package-lock.json. No credentials or SpacetimeDB installation are required for these shared checks.

## Shared package entry points

```ts
import { InvestigationSnapshotSchema, validateCheckResults } from '@loanwick/contracts';
import { checkCollateralConflicts, checkGroupThreshold } from '@loanwick/analysis';

const snapshot = InvestigationSnapshotSchema.parse(untrustedInput);
const results = validateCheckResults(snapshot, [
  ...checkCollateralConflicts(snapshot),
  ...checkGroupThreshold(snapshot),
]);
```

Use `@loanwick/contracts/domain` for SDK-independent types/constants without loading Zod. The analysis package uses that entry point and contains no Node, network, model, database, or clock access. Validate untrusted input at the worker/API boundary. Person 2 must separately prove compatibility with the actual SpacetimeDB runtime before importing shared helpers into its server module.

## Handoff and current status

- [Shared contracts and integration decisions](docs/CONTRACTS.md)
- [Person-specific implementation handoff](docs/INTEGRATION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Evaluation scope and results](docs/EVALUATION.md)
- [Demo sequence and outstanding integrations](docs/DEMO.md)
- [Limitations](docs/LIMITATIONS.md)
- [Original four-person assignments](docs/team-plans/00-START-HERE.md)

The frontend startup commands are documented above. Database setup is in [docs/DATABASE-TESTS.md](docs/DATABASE-TESTS.md) and [spacetimedb/README.md](spacetimedb/README.md). See [worker configuration](apps/worker/README.md) for fixture mode, live explanations and cloud claims. Database identity bootstrap, private file storage, and model-provider secrets belong to those components; do not put worker secrets into VITE_* variables. Fixture identities are labels only and do not grant a real role.

Shared checks run on pull requests and main pushes using Node 24 on Windows and Linux. Source JSON and database fixture text use LF line endings so document hashes stay stable across platforms. CI covers the shared packages, database checks, and web checks.

## Developer

[Johnny (Dong Quan) Tran](https://github.com/dong-quan-tran) | [dongquan.tran.johnny@gmail.com](mailto:dongquan.tran.johnny@gmail.com)

[Vu Quang Minh Le](https://github.com/minhle211) | [minh.levuq@gmail.com](mailto:minh.levuq@gmail.com)

[Quang Tuong (Jason) Pham](https://github.com/jasonpham2002) | [phamtuong20feb@gmail.com](mailto:phamtuong20feb@gmail.com)
