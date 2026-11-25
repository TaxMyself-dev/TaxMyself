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
