## Purpose

Administrative demo routes check the real actor identity. Delegation to an admin
account cannot authorize demo administration; pinned owner-only flows retain their
additional direct-owner restrictions.

Direct-demo initial seed/testReset also resolves every cache payment identifier to
the unique owned Source and persists missing sourceRecordId before creating card
twins. Bank provenance is required for cashflow exclusion; it must not be inferred
from merchant labels. Existing scenario rebuild already supplies these source IDs.

Direct-demo seed/reset starts with exclusion off to exercise the opt-in popup on
a real owner login. Only applyDirectCardFix passes enableDirectExclusion=true.
Admin demo-entry is view-as, so owner-only preferences remain read-only there.

Direct-card twins must omit the original cache row's generated primary key:
TypeORM insert mutates bank-row objects with id before applyProfileSourceState
clones them. buildLegacyDuplicateRows strips id while preserving stable external
IDs, amounts and dates, so fresh seed/reset and scenario rebuilds cannot reuse a
bank row's PRIMARY key. Regression fixture includes already-inserted bank IDs.
Seeds, resets, and self-service-resets realistic demo/sandbox user accounts (Firebase + full DB graph across most modules) from static, version-controlled "profile" templates, for admin demos and in-app "אפס נתוני בדיקה" testing.

## Key entities/files
- `demo-data.service.ts` — `DemoDataService`: `listProfiles`, `seedProfile` (creates Firebase users + User/Business/Bill/Source/FullTransactionCache/UserSyncState rows in a transaction, then Documents/Expenses via `DocumentsService`/`ExpensesService`, then optional Google Drive folder provisioning + sample PDF upload), `resetProfile` (full wipe of a profile's users, DB rows, and Firebase accounts), `testReset` (preserves Firebase identity/session; the explicitly capable designer sandbox rebuilds its complete DB graph, while legacy internal fixtures retain the narrower derived-data reset). Declared per-source sync rows resolve to exactly one saved `Source` and persist its required permanent id in `sourceRecordId`; missing or ambiguous fixture sources fail the transaction. Document/expense creation remains best-effort for ordinary profiles; a profile declaring `uniformFileScenario` is strict, waits for every attempted source row, seeds businesses and their expenses sequentially to avoid cross-business journal-counter deadlocks, fails on any partial fixture and cleans up the newly created profile.
- `demo-data.controller.ts` — `DemoDataController` at route `demo-data`, admin-gated except `test-reset`.
- `demo-profile.types.ts` — `DemoProfile`/`DemoClient`/`DemoUser`/`DemoBusiness`/`DemoBill`/`DemoTransactionTemplate`/`DemoDocumentTemplate`/`DemoExpenseTemplate`/`DemoSource`/`DemoStandaloneSource`/`DemoSourceSyncState` interfaces defining the static profile shape. `DemoBusiness.proprietorRole` may be explicit; otherwise seeding derives spouse ownership only from an exact spouse-ID business-number match and defaults to primary. Transactions declare exactly one date form: relative `daysAgo`, or fixed `transactionDate` (`YYYY-MM-DD`) when reset must preserve a historical calendar period. A document template may include real line/payment templates and a discount; `DemoProfile.uniformFileScenario` declares its deterministic business/cut and opts the fixture into strict seeding. `DemoSource.isDirect` (optional) → `Source.isDirect`; `DemoSource.connectionRole` (optional, default `primary`) → the permanent primary/spouse source identity; `DemoProfile.sourceSyncStates` (optional) → `user_source_sync_state` rows.
- `profiles/*.profile.ts` — active profile definitions, including `single-ob-ocr-test`, `expense-review-documents`, `ledger-test`, `direct-card-demo`, `designer-sandbox`, `partner-candidate-couple`, `shaam-allocation-test`, `billing-qa` and `assistant-qa`.
- `expense-review-scenarios.ts`, `ocr-review-demo.fixture.ts`, `profiles/expense-review-profile.factory.ts` - story-based 2026 expense-review demos. The synthetic-banking OCR identity is married Yossi Cohen (licensed electrician, office and parts storage) plus Yael Cohen (exempt art workshops). The licensed business has 93 pending documents and 85 classified bank transactions (61 linked), including a 2026-01-15 KSP laptop for ILS 5,900. The exempt business has 92 documents and 84 transactions (60 linked). Both have 4 missing evidence, 6 physical declarations, 12 private household shopping rows and 2 explicitly rejected misclassifications. Private/rejected payments remain in cashflow but not review (103 licensed / 102 exempt review rows). The documents-only identity is single Danny Levi, a licensed graphic designer with ONE business, 96 documents and no banking graph. Activities include monthly rent/internet/software, seasonal bimonthly electricity, office refreshments, profession-specific supplies, fuel, quarterly bookkeeping, and one-time furniture/computer/training/vehicle service. Each business includes two missing classifications, two extraction errors and two duplicate pairs; designer/workshop subscriptions exercise foreign currencies. Classification uses the existing SYSTEM catalog; private groceries have no accounting card and exempt VAT is zero. Real generated PDFs show the supplier, purpose, total and DEMO ONLY marker and remain private. No approved expenses or journals are seeded; neither user has self-reset permission.
- `backend/scripts/seed-expense-review-demos.ts` — explicit `--apply` / `--verify` dev-only CLI using a minimal Nest context without AppModule/schedulers/synchronize/boot seeding. Checks both identities and business ownership before writes. The only allowed removed business is the documents profile's former spouse business 900000035; it is removed when rebuilding that profile as a single. Verification checks family/spouse state and all three actual business previews against the scenario expectations. Apply rebuilds only these named demo DB graphs, retaining existing Firebase identities/passwords; it does not delete old Drive files. Fresh creation uses normal profile seeding. Verify reads the actual annual report preview for each business and downloads a source PDF, checking counts/modes/links. Re-applying resets tester approvals/edits for these two demo users. No schema change is required.
- `profiles/direct-card-demo.profile.ts` — permanent Direct/Debit-card demo: bank source + a `isDirect: true` card source, every transaction on the BANK feed (the card has zero of its own), and per-source sync state `success` / `skipped_direct`. Lets the Direct-card UI be verified without calling Feezback. Guarded by `direct-card-demo.profile.spec.ts`. Also declares `legacyDuplicateScenario`, which opts it into the two admin-only before/after actions below.
- `profiles/ledger-test.profile.ts` — ledger plus uniform-file fixture. For business `222222226` (synthetic number with a valid Israeli check digit), generate the cut `2026-02-01` through `2026-03-31`: January journals exercise B110 opening balances, and the cut includes invoices/credits/expenses plus one discounted invoice-receipt with a real D110 line and D120 bank-transfer payment. `testReset` deletes its journals and document counters before recreating the same source graph, preventing duplicate B100 rows. A pre-KT-060 instance with the former business number must be fully reset/recreated by an admin once; self-reset detects the mismatch before deleting anything and returns a clear conflict.
- `profiles/shaam-allocation-test.profile.ts` — dedicated SHAAM tsandbox profile for issuer `777777715`. It strictly seeds a current-date tax-invoice draft above the allocation threshold for customer `515000008`; the normal document screen restores the draft so the tester only needs to start the OAuth/allocation flow. A failed draft seed cleans up the new profile instead of leaving a misleading partial user. The real Tax Authority credentials are entered only on the official authorization page and are not part of the profile.
- `DemoLegacyDuplicateScenario` (in `demo-profile.types.ts`) — opt-in per profile. `applyLegacyDuplicateState()` puts the user in the pre-fix state (card `isDirect = NULL` + status `success`, cache rebuilt with bank rows **plus** a cloned card-feed twin per listed merchant → visible duplicates); `applyDirectCardFix()` puts it in the post-fix state (card `isDirect = true` + `skipped_direct`/count 0, cache rebuilt from the bank feed only → duplicates gone). Both rebuild the cache wholesale (delete `SlimTransaction` + `FullTransactionCache`, re-insert), which is what makes them idempotent and repeatable in either order. The rebuild is deliberate: the production fix only blocks FUTURE card imports and never deletes already-cached rows, so a real user only sheds duplicates on the next re-sync. Twins get a stable `<bankExternalId>-dup` id so re-runs rewrite rather than accumulate. Logic covered by `demo-data.service.direct-card-scenario.spec.ts`.
- `profiles/designer-sandbox.profile.ts` — isolated regular-user design sandbox with synthetic completed bank/card sources, varied cash-flow rows, explicit `allowSelfReset` and `syntheticOpenBanking` capabilities, and no delegated clients.
- `profiles/partner-candidate-couple.profile.ts` — isolated regular-user onboarding demo for a prospective partner: Shani's licensed business plus her spouse's exempt business, two synthetic bank accounts and three credit cards split across primary/spouse source identities, with fixed-date varied activity from January through October 2026. It has no delegation, elevated role, or self-reset capability; `syntheticOpenBanking` only prevents real provider calls.
- `profiles/index.ts` — `DEMO_PROFILES` registry plus demo/capability helpers. `isDemoEmail()` remains the general demo detector and nightly-cache exclusion; `canSelfResetDemoEmail()` alone gates the authenticated self-reset endpoint, and `usesSyntheticOpenBanking()` prevents provider sync for fixture-only sources.

## Main flows
- Realistic review demo update (2026-11-29): banking profiles additionally have
  six cache-only, unclassified payments per business (January/June/November),
  with no slim row, so `getTransactionsToClassify` shows them on the dashboard.
  Combined bank-cache count is 181; classified slim/review counts are unchanged.
  Licensed banking software includes six USD/EUR receipts; exempt banking and
  documents-only software include twelve. `review-sample-document.ts` is the
  single cent-based source for PDF/extracted net, taxable, exempt, VAT and gross
  amounts. Foreign receipts carry zero Israeli VAT; buyer recognition is separate
  from supplier VAT. Extraction-error rows keep all totals null while the PDF
  retains the true values for manual repair. Domestic advertising uses invoice-only
  documents; June groceries exercise mixed VAT. Duplicate uploads share a document
  number. All PDFs show synthetic markers, line items, totals and payment state.
  No live account is rebuilt automatically; the admin must explicitly reset/create.
- Review fixture regression tests also resolve every scenario against the real
  SYSTEM category and chart definitions, including licensed/exempt banking and
  documents-only profiles. `עסק/ספקים` requires recognized card 60010; old existing
  SYSTEM mappings are repaired explicitly with recognized-suppliers-catalog.sql,
  never by bypassing the fixture validation or rewriting catalog law during seed.
- `GET /demo-data/profiles` (admin) — list all profiles with existence status and delegated-client info.
- `POST /demo-data/profiles/:id/seed` (admin) — create Firebase users, DB rows (users, businesses, bills/sources, transaction cache, sync state), delegations for accountant profiles, real documents/expenses (posting journal entries), and optionally Drive folders + sample PDFs.
- `POST /demo-data/profiles/:id/reset` (admin) — delete a profile's Firebase users and all associated DB rows across most modules.
- `POST /demo-data/profiles/:id/legacy-duplicate-state` / `POST /demo-data/profiles/:id/apply-direct-card-fix` (admin) — flip a profile between the pre- and post-Direct-card-fix states; both seed the demo user first if missing, and 404 for any profile without a `legacyDuplicateScenario`. `listProfiles` reports eligibility as `supportsDirectCardScenario` so the admin UI renders the buttons only where they apply.
- `POST /demo-data/test-reset` (authenticated demo user only) — wipes Drive inbox/processed files and derived DB rows for the caller, including journal rows and document counters, then re-seeds transaction cache + declared Documents/Expenses + sample PDFs, keeping the user/session alive. Also re-asserts the profile's `Source.isDirect` flags, `user_source_sync_state` rows, and the user-level `user_sync_state` row (`completed`, never touching a `running` row) via the shared `applyProfileSourceState` helper, so a reset lands on the same state as a fresh seed.

## Related topics
- users (`UsersModule`, `UsersService` — trial subscription creation, admin/demo checks, `User`/`Child` entities)
- business (`Business` entity)
- transactions (`Bill`, `Source`, `FullTransactionCache`, `SlimTransaction`, `ClassifiedTransactions`, `UserSyncState`, `UserSourceSyncState`, `UserTransactionCacheState` entities)
- expenses (`ExpensesModule`/`ExpensesService.addExpense`, `Expense`, `Income`, `Supplier` entities)
- bookkeeping catalog (`Category`/`SubCategory`/`BookingAccount`/`AccountingSection` — reset wipes the demo user's CLIENT-scoped catalog rows since Phase 4.6; the old `UserCategory`/`UserSubCategory` wipes are gone, those tables are frozen)
- documents (`DocumentsModule`/`DocumentsService.createDoc`, `Documents`, `DocLines`, `DocPayments`, `SettingDocuments`, `ExtractedDocument` entities)
- bookkeeping (`BookingAccount` — renamed from `DefaultBookingAccount`, Phase 1.2 of the categories redesign — chart-of-accounts check, `JournalEntry`/`JournalLine` purge)
- delegation (`Delegation` entity — created for accountant/client demo relationships, purged on reset)
- clients (`Clients` entity, purged on reset)
- google-drive (`GoogleDriveModule`/`GoogleDriveService` — folder provisioning, sample file upload/delete)
- shared (`FxRateService`/`FxRate` — consistent FX rates between demo OB transactions and OCR'd documents)
- accountant-tasks (`AccountantTask` entity, purged on reset)
- report-workflow (`ReportWorkflow` entity, purged on reset)
- annual-report (`AnnualReport`/`AnnualReportFile`, purged on reset)


## Direct-card cashflow update (2026-11-04)

This section supersedes earlier bank-only / skipped_direct descriptions. Direct
cards now import through the ordinary card feed and retain readiness/consent/error
checks. New outcomes are success/failed, with legacy skipped outcomes retried.
The owner's persisted opt-in preference excludes only owned bank-source rows
classified to the immutable SYSTEM subcategory identified by
DIRECT_CARD_BANK_PAYMENT; no per-row visibility flag or name matching. One SQL
predicate serves cashflow lists/charts, pending archives/previews and approval
guards. Existing approved expenses/journals are preserved. Settings stores the
preference on the server; the cashflow list follows it without a show-excluded toggle.
Apply docs/features/direct-card-cashflow.sql manually before booting this version.
The script is also appended to cutover.sql and was applied only to keepintax-dev.
See docs/features/direct-card-cashflow.md for schema, demo, testing and limits.

## Billing QA profile (KT-105)

The regular development backend supports public/referral trial preparation
when the CardCom test terminal and dev callbacks are configured. Success and abandonment use normal catalog prices, clearing previous demo overrides.
Decline alone sets a VAT-inclusive demo-only personal price of 5,001 ILS for the
identified active plan (the provider documents failure strictly above 5,000 ILS).
No plan catalog price is changed. Starting an incident scenario does not call
CardCom. See `docs/operations/cardcom-qa.md` for setup and test procedure.

`profiles/billing-qa.profile.ts` defines the local synthetic user
`demo+billing-qa@taxmyself.local`. Initial seed creates an ACTIVE paid
subscription whose due date is four days old, a complete payer profile, and an
encrypted deliberately-invalid demo token. Admin-only scenario actions replace
its billing rows with `ACTIVE_OVERDUE`, `PAST_DUE`, or `DECLINED` state without
calling CardCom. The declined state includes synthetic provider code and
description for admin presentation testing. Direct owner login is required to
see access blocking because admin impersonation intentionally bypasses it.

`POST /demo-data/profiles/:id/billing-scenario/:state` is restricted to admins
and to profiles declaring `billingQaScenario`. Creating or switching the
fixture never submits a charge. Reset removes the fixture billing aggregate
before deleting its demo identity.

## Assistant QA demo (2026-11-15)

The assistant-qa profile is an additive, synthetic two-business dev fixture. Its guarded CLI and expected-answer checklist live in docs/operations/assistant-qa-demo.md. Use only keepintax-dev. The CLI stores generated credentials, ownership and retry state under ignored .local/assistant-qa; never reset another profile or reuse an unrelated identity. Additional customers, classified transactions, source PDF links, pending/private expenses and issued documents are populated by scripts/seed-assistant-qa.ts, not the generic seedProfile path. No self-reset capability is granted. Source documents transferred to pending/private Expense rows retain their back-pointers without creating accounting journals.

Assistant QA cache consistency: the dedicated seed must project its final slim classifications/confirmation into FullTransactionCache, including on completed additive reruns. assistant-qa-cache.ts owns this fixture-only projection; seed verification rejects mismatches. The guarded repair-assistant-qa-cache.ts repairs only this named local demo's cache, with synchronize=false and no app boot, documents, approvals or accounting changes.

`backend/scripts/add-demo-january-computer.ts --apply` adds only the January laptop to the existing banking demo in dev, preserving tester edits. It uploads a private synthetic PDF and uses the current catalog without overriding account law. Re-runs do not recreate an existing document.

## Tamar and Amit webinar accounts

Webinar connections offer only the primary Gmail mailbox for each owner.
Existing secondary and Outlook records are excluded from the connected list.
Reconnecting reuses the mailbox ID. All fixture documents use this one inbox.

The choices API exposes includedWithAccount on Tamar's 9421 card. The demo
provider includes it with 99420001 in the explicit selection. Both remain
separate source records with separate purpose choices. Max offers 9423.

The three-month fixture includes one monthly bank fee per owner and a monthly
sound editor for Amit. Each new charge has a matching synthetic document.
Amit has 132 transactions, eight questions and 40 documents. Tamar has 186
transactions, nine questions and 52 documents. After the scripted answers
and links, each has three uncovered business payments in the final month.
One unmatched invoice per owner has no payment. A fresh rehearsal
imports all rows. Do not replace an existing rehearsal without an explicit reset.

The merchant names in webinar.json are simulated statement descriptions.
Keep them aligned with document suppliers, webinar-audit.fixture.ts and any
merchant-specific rules in webinar-decisions.ts and webinar-summary.ts.
Name changes apply to fresh imports. For previously imported transactions the
synthetic classifier also accepts the exact former name for that fixture ID.

The webinar fixture stores agorot on 96 of Amit's purchases and income rows
and 132 of Tamar's. Keep constant subscriptions stable, all candidate amounts
equal to the linked charge, and rent in whole shekels. Customer-facing business
names and webinar descriptions omit the rehearsal suffix. Identity checks
still use the original synthetic IDs and email addresses.

Tamar's licensed fixture supplies the same gross-inclusive breakdown to the
PDF and the extracted document. Use the shifted document year for the rate,
zero VAT for the bank fee, and leave unknown years unestimated. Tamar has nine answerable
questions on mixed bank account 99420002. With both Hapoalim accounts and
card 9421 the split is 39 business, 9 private and 9 waiting. Adding Max
9423 keeps the same nine questions. Its two Kravitz purchases are automatic
with only one candidate receipt, so the second still lacks a document.
Bank import pages lock the source assignment while reading its bill and
inserting cache rows so a concurrent reassignment cannot leave a stale bill.

Admin profile labels and registered user names are `תמר כהן` (licensed) and
`עמית ברמן` (exempt), without onboarding or business-type text in the labels.
Reset reapplies both first and last names; existing stored users are not renamed
by listing the profiles or deploying the code.

Use Demo Data's existing create, enter and reset actions. There is no additional
webinar environment switch. Only matching configured and connected databases
`keepintax-dev` and `keepintax-prod` support onboarding. The existing
`demo_connection_attempt` table must already exist. Admin listing omits just
these two profiles when the table is missing. Do not run the legacy development
CLI in production or provision schema from the app.

`onboarding/access.ts` pins the two owner UIDs, registration numbers and emails.
The admin controller still requires a direct administrator. The login uses the
existing Firebase custom token path. A pre-existing shared identity must match
the UID and verified email, be enabled, have no extra claims and have no external
provider. Registration creates a complimentary, payment-free subscription in
the same transaction. Reset retains registration and clears only that owner's
synthetic data, chat and notifications, and advances the generation. A real
integration, payment setup, foreign source or active chat blocks reset.
Production resets are performed from the admin panel. Self-reset is DEV-only.

Dashboard ZIP exports use onboarding/webinar-zip.ts to verify the owner,
business and current generation against each selected imported document ID and
full file key. Render only those PDFs locally, without a Drive fallback.
Never grant synthetic access by email alone. The bank, Drive and mail egress
checks apply to pinned UIDs even if an ownership check fails. Preserve normal
AI and OPEN_BANKING module checks. Manual chat and automatic import are
separate operations. See the [operations notes](../../../docs/operations/onboarding-demo-users.md).
