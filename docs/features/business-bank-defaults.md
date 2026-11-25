# Business-owned bank transfer defaults

## Behavior

The nullable `business.transferDetails` JSON stores bank, branch, accountNumber
and beneficiary for the business, not the logged-in operator. All identifiers
are text, preserving leading zeros. Updates use existing owner-scoped
`PATCH /business/update` authorization, including its existing active-delegation
behavior; no guard or delegation policy changed. Omission leaves defaults alone;
explicit null clears them. Partial, blank or overlong members are rejected.

Selecting a business or supported document type fills its defaults. A restored
draft overrides them with its own snapshot, including null on older drafts.
Only transaction invoices and tax invoices support these instructions.

Clicking issue compares the document against cached business defaults. A first
complete account or changed account opens a three-way dialog: save permanently
and continue, continue for this document only, or return to editing. Both old
and new details are displayed with changed fields highlighted. Clearing all
four existing fields is an explicit removal choice; empty first-time forms do
not prompt. Branch/account comparison ignores whitespace/hyphens; names collapse
repeated whitespace but retain meaningful hyphens. Leading-zero changes matter.
Preview never saves defaults or opens this decision. An unchanged form proceeds
directly to the existing legal/allocation confirmation.

The permanent choice saves before continuing to the existing confirmation;
cancelling that later confirmation does not undo the explicit defaults update.
This is a separate settings mutation, not a transaction with document issuance.
On failure the dialog retains the input and offers retry or document-only;
duplicate saves are blocked and a changed business/document context cannot
continue issuance. Existing issued document snapshots/PDFs are untouched.

My Businesses adds Payment Details within each existing business card. Use the
existing Edit and Save/Cancel actions; there is no separate save button on the
document form. All four fields must be complete or blank. Mobile payment fields
and comparison panels stack; dialog content scrolls with all actions reachable.

## Rollout and limits

Elazar explicitly approved schema/SQL preparation in chat on 2026-11-25.
Before backend boot/deployment, an authorized operator must apply
`business-bank-defaults.sql` to the intended database. The idempotent additive
DDL is also appended to `../redesign/cutover.sql`. This task did not apply SQL,
connect to production, boot the backend, merge main, push or deploy.

Business defaults follow existing list/cache refresh behavior. Concurrent edits
in other sessions can overwrite defaults under the existing last-write-wins
business-update contract. The modal compares against the current tab's business
cache, not an optimistic-lock version. No new provider, accounting, payment-row,
tax calculation or document rendering contract was added.

## Verification on base c46490a7 plus this feature

- Backend: `npm test -- --runInBand --silent --runTestsByPath src/business/business-transfer-details.spec.ts src/business/business.service.spec.ts src/business/business.controller.spec.ts src/documents/transfer-details.spec.ts` — 4 suites, 38 tests passed, exit 0.
- Backend: `npm run build` — passed, exit 0. No database/app startup.
- Frontend: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.business-bank.spec.json --include=src/app/pages/doc-create/doc-create-transfer.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --include=src/app/pages/settings-new/business-bank-settings.spec.ts --progress=false` — 65 tests passed, exit 0.
- Frontend follow-up after adding cache failure/context tests: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.business-bank.spec.json --include=src/app/pages/settings-new/business-bank-settings.spec.ts --progress=false` — 6 passed, exit 0 (3 existing settings + 3 new cache cases). 68 unique frontend cases across the initial 65-case run and this affected-suite rerun; not a single 68-case run. Production source inputs stayed unchanged after both builds.
- Frontend: `npm run build -- --configuration production` — passed, exit 0, build hash 2969da705b47ee26. Warnings: initial/component style budgets (including changed styles), CommonJS dependencies, unused InboundEmailComponent. These are warnings, not a clean-warning build; no baseline warning run claimed.
- Responsive visual check: actual Angular/PrimeNG dialog and settings fragments with production templates/styles and synthetic data, using a temporary Karma fixture. Checked 1280x900, 390x844, 320x568 and 390x480; no horizontal overflow, comparison stacking verified, three action buttons reachable by scrolling, action heights >=47px. The short viewport simulates reduced available height, not a physical-device keyboard test. This is component-level rendering, not authenticated end-to-end testing. Screenshots/metrics and temporary harness archived outside Git in the chat workspace `output/business-bank-defaults`.
- Install: independent `npm ci --no-audit --no-fund` in frontend/backend passed. Host Node 24.13.0 produces frontend engine warning (package declares Node 20); installs/build/tests above succeeded. No dependency lockfile changed.
- No repository-wide tests, live database persistence, real-device check or manual main verification were executed. Focused behavior/service/settings coverage and both builds were selected for this backend + component/state change.

- Final static checks: `git diff --check` passed; chat-workspace `verify-business-bank-docs.py` checked relative Markdown links in changed docs. No repository-provided Markdown checker was found.

## Authorized DEV schema application — 2026-11-25

After the implementation commit, Elazar explicitly requested SQL execution.
Ran the chat-workspace command node apply-business-bank-dev.cjs (exit 0), which reads the approved SQL file, refuses every database except keepintax-dev before connecting, executes the four statements sequentially, and verifies information_schema.COLUMNS.
Result at 10:35 Israel time: business.transferDetails added; DATA_TYPE=json, IS_NULLABLE=YES. No existing business rows were updated. No production connection, backend boot, main integration or push. Private evidence: chat workspace output/business-bank-defaults/schema-apply.json. The earlier no-application statements above describe the initial implementation checkpoint; this follow-up supersedes them for DEV only.

## Bank selector and local preview/issuance repair — 2026-11-25

### Bank selection

Document transfer instructions and My Businesses payment details now use the
existing app-input-select and bankOptionsList from document creation. Labels
include bank name/code; new choices store the human-readable name expected by
existing PDF snapshots. Historical free text or numeric bank values remain a
visible saved option until explicitly replaced. No document data is rewritten.

Verified on 1d5ab0df plus this follow-up:
- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.business-bank.spec.json --include=src/app/pages/doc-create/doc-create-transfer.spec.ts --include=src/app/pages/settings-new/business-bank-settings.spec.ts --progress=false` — 43 passed, exit 0. Chrome launcher emitted cleanup warnings after test success.
- `npm run build -- --configuration production` — passed, exit 0. Budget/CommonJS/unused-component warnings remain; not a warning-free build.
- Temporary real Angular/PrimeNG fixture: 1 passed. Mobile 390px screenshot of the actual settings selector inspected; desktop/320px/short-height dialog regression checks retained. Harness warned about the existing shared input-select disabled binding with reactive forms. No shared input component changed. Screenshots and harness archived in chat output/business-bank-defaults, outside Git.

### Preview and issuance diagnosis

User confirmed the failed actions were preview and issuance, not explicit draft
saving. Ports 4200/3000 run from this feature worktree. Metadata-only DEV check
found business.transferDetails present but documents.transfer_details absent.
After explicit user approval, `node apply-business-bank-dev.cjs --documents`
in the chat workspace executed docs/features/document-bank-details.sql on
keepintax-dev and verified transfer_details is nullable JSON. No existing row
data was changed. The initial combined PowerShell command returned 1 because
its subsequent listener check found no PDF server; SQL application and its
post-verification completed successfully (document-schema-apply.json).

Separately, the configured PDF_SERVICE_URL points to loopback HTTP port 8082,
but no server listened there. This directly prevents preview PDF rendering.
Installed independent pdf-service dependencies (`npm ci --no-audit --no-fund`)
and compiled its existing template (`npm run build`), both exit 0. Host Node
24.13.0 emits the package Node 22 engine warning; the following actual render
succeeded on this host.

Started existing `node scripts/dev.cjs` hidden with working directory pdf-service,
bound to 127.0.0.1:8082. PID at repair: 16248. Logs are in the chat workspace
output/business-bank-defaults/pdf-dev.stdout.log and pdf-dev.stderr.log. Service
is intentionally left running for user testing; frontend/backend were not restarted.
For future local sessions the renderer must be started alongside backend/frontend.

Validated health HTTP 200 and an actual backend DocumentPdfClient call to the
configured loopback service: synthetic preview returned a valid %PDF- file,
19,504 bytes (pdf-service-dev-check.pdf in chat evidence). No real accounting
document, signing, email or production request was made. Authenticated end-to-end
issuance was not executed; user can retry the current form on 4200. Computer Use
could not inspect the browser because it could not establish the active URL.
The confirmed schema gap and inactive local renderer were diagnosed independently.

No main integration or push performed. Backend source was unchanged, so its
previous focused tests/build were reused; this follow-up changes frontend only.

## Download loading and bank label — 2026-11-25

### Download loading

The creation-success dialog now sets a separate loading signal for original and
certified-copy download. The existing application button shows its PrimeNG
spinner and is disabled while that file is being fetched; a polite status says
the file is downloading. The handler itself guards repeated calls. A finally
block resets loading on success or failure; errors show a retryable inline alert.
The two files have independent state. Loading finishes when FilesService has
retrieved the Blob and handed it to the browser download action; it cannot track
the browser's subsequent operating-system save operation. FilesService itself
is unchanged. No actual client file was downloaded during automated tests.

### Bank label

Historical bank values remain selectable by their original text, without the
extra Hebrew saved-value suffix. Known bank names and codes retain their normal
labels. Stored values and document snapshots are unchanged.

### Verification

Base: 6b3d25ad plus this follow-up. Component-behavior tier and directly affected
bank-option regression, without unrelated service or backend suites.

- `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.doc-download.spec.json --include=src/app/components/create-doc-success-dialog/create-doc-success-dialog.component.spec.ts --include=src/app/pages/doc-create/doc-create-transfer.spec.ts --progress=false` — 41 passed, exit 0 (4 download-component cases + 37 transfer cases). The real component template test verifies the PrimeNG loading icon appears/disappears, disabled state, live status, duplicate guard, independent downloads, failure/retry and missing-file handling. Replaced the existing stale component spec, which imported a non-exported class name; no failed snapshot was updated.
- `npm run build -- --configuration production` — passed, exit 0. Budget, CommonJS and unused-component warnings remain; not a warning-free build.
- `git diff --check` and final commit `git show --check` passed.
- No schema, backend, authorization, provider, accounting or production change.
  No main integration or push. No manual browser/download verification claimed.
