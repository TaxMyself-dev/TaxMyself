## Purpose

Administrative cache clearing authorizes the real actor, not the effective
client identity selected through delegation or administrator view-as.

Review routing uses nullable `reviewDisposition` (`deferred`/`annual`) and
`reviewDispositionDocumentId` on slim, independent of recognition. Automatic
classification upserts never overwrite them; explicit manual/rule classification
of the focus payment clears them. Pending review/archive, matching and approval
exclude routed rows. Cashflow still contains them. Apply
`docs/features/review-disposition.sql` before running this code (dev applied).

`slim_transactions.hasPhysicalDocument` is a user evidence declaration, default
false. Bank refresh, classification upserts and cache rebuilding must not reset
it. The declaration survives cache eviction; review rows require a matching cache row.
Apply `docs/features/physical-document-declaration.sql` before running the new
entity metadata; its additive statements are also appended to cutover.sql.

MySQL upserts: QueryBuilder.values() accepts entity properties, while orUpdate()
requires physical column names. Map slim/cache update keys through repository
metadata; subCategoryId maps to sub_category_id and matchedDocumentId to
matched_document_id on slim. Do not add duplicate camelCase DB columns to work
around an upsert error. Regression generates real MySQL SQL without a connection.

Direct-card notice eligibility comes from owned CREDIT_CARD sources with
isDirect=true via cashflow-preferences (also returns lastLoginAt and permanent
notice-dismissal state). Owner-only PATCH direct-card-notice persists only
user.directCardNoticeDismissed=true; it never changes the cashflow preference.
Owns bank/card transaction ingestion, classification (rule-based and manual), and the slim/cache dual-table model that powers flow analysis, expense confirmation, and report-period locking.

## Key entities/files
(`Transactions`) — legacy monolithic transaction table, being phased out (see `TODO_FINTAX_REMOVE_LEGACY_TRANSACTIONS` markers across the codebase).
- `slim-transaction.entity.ts` (`SlimTransaction`) — the classification-relevant subset: category/sub-category, tax%/vat%, `vatReportingDate`, `isLocked` (hard lock once a report is submitted), `matchedDocumentId` (link to an OCR'd document), plus durable `isRejected`/`hasPhysicalDocument` decisions; no merchant/date/amount/currency snapshots; keyed uniquely on `(userId, externalTransactionId)`.
- `full-transaction-cache.entity.ts` (`FullTransactionCache`) — denormalized read model mirroring slim plus display fields (merchant, amount, currency, `ilsAmount`/`fxRateToIls` for FX conversion).
- `classified-transactions.entity.ts` (`ClassifiedTransactions`) — smart classification rules keyed by merchant with optional comment/sum-range/date-range conditions and deterministic scoring/tie-break precedence.
- `bill.entity.ts` / `source.entity.ts` — `Bill` (a bank/card account, owned by a `User`) has many `Source`s (individual feeds/sync sources). `Source.isDirect` (nullable bool, cards only): true = Direct/Debit card — Feezback returns no balances for it and its card-feed transactions are intentionally NOT imported (they arrive via the bank feed); written only from a successful cards+balances fetch, never guessed.
- Per-source sync status (`user_source_sync_state.status`, varchar): `not_synced` / `success` / `failed` / `skipped_direct`. `skipped_direct` is terminal-by-design for Direct cards — excluded from login/auto retry selection, preserved across consent revocation (`clearConsentOnSources`) and admin cache clears (`markSyncEmpty`).
- Nightly cache cleanup (`runDailyCacheCleanup`) skips demo users, detected with `isDemoEmail()` from `demo-data/profiles` (a pure function over the static profile registry — no module dependency). Demo transactions are seeded, not synced, so deleting their cache and flipping `user_sync_state` to `empty` would permanently break the account: there is no Feezback consent behind it for a login sync to refill.
- `user-sync-state.entity.ts`, `user-source-sync-state.entity.ts`, `user-transaction-cache-state.entity.ts`, `user-sync-state.service.ts` — per-user/per-source Open Banking sync progress and cache-freshness tracking.
- `transaction-processing.service.ts` — `TransactionProcessingService`: ingestion pipeline (`process`), `classifyManually`/`classifyWithRule`, cache invalidation, flow analysis, rule CRUD (`listRulesForUser`/`updateRuleForUser`/`deleteRuleForUser`), scheduled cache cleanup (`handleDailyCacheCleanup`).
- `transactions.service.ts` — `TransactionsService`: bill/source management and confirmation to expenses (`saveTransactionsToExpenses`). The Excel-import and legacy income endpoints were removed with the monolithic `transactions` entity. Open-banking rows use `full_transactions_cache` and `slim_transactions`.
- `transactions.controller.ts` — REST endpoints under `/transactions`.

## Main flows
- Sync: `triggerSync`/`getSyncStatus`/`retrySource`/`postConsentSync` — Open Banking pull pipeline (via Feezback) feeding `process()` → slim + cache tables. The retired Finsite ingestion path and its endpoint have been removed.
- Manual full-sync and per-source retry reject `syntheticOpenBanking` demo profiles before any Feezback call; those profiles are restored only from their versioned fixture.
- Provider deduplication runs at the `process()` boundary before persistence. It requires the same permanent source (paymentIdentifier fallback), ASPSP original ID, comparison day, signed amount, currency and exact merchant label. Card comparison day is valueDate, supplied in transient providerDedupDate; missing/invalid valueDate disables this filter for cards. Bank comparison day is valueDate with transactionDate fallback. Legacy normalized callers use transactionDate when the transient field is absent. Missing provenance/merchant/currency or invalid amount/date never triggers suppression. Prefer the V1-compatible variant without entryReference only within a matching group. Explicit installment slots must also match. Skip historical composite classification overlays for installments; installment date selection is described below.
- Classification: `classifyTransaction`/`classifyManually`/`classifyWithRule`/`quickClassifyTransaction` — assigns category/vat%/tax%, optionally creating or applying a `ClassifiedTransactions` rule.
- Quick classification requires explicit confirmation and checks prior labels before replacement. Quick picks are one-time classifications. Keep the ordered locks and deadlock retry. Subsequent changes use the standard classification flow and require confirmation.
- Confirm to Expense: `saveTransToExpenses`/`saveTransactionsToExpenses` — promotes confirmed slim rows into `Expense` records via `ExpensesService`, stamping `vatReportingDate`.
- Flow analysis: `getFlowAnalysis`/`getFlowAnalysisMerchants` — aggregated cash-flow view over cache rows.
- Reporting-period lock: `isLocked` (set by report-workflow / reports "mark submitted") blocks further reclassification via the guard in `TransactionProcessingService`.

- Confirm-to-expense is an `EXPENSES_APPROVE` operation. It stamps approved
  expense rows with VAT/annual periods and the real approving actor; a
  represented owner's direct confirmation request is rejected.

## Empty-cache recovery invariants

### Card installment date mapping

Feezback explicit installments (text or JSON label, valid indices and total > 1)
arrive with transactionDate set to their valid valueDate. The cache stores this
effective date; display, monthly query predicates and new Expense.date at approval
use it consistently. Ordinary cards retain purchase-date precedence. This does
not recalculate old approved expenses/journals or existing VAT-period stamps.

- Nightly cleanup resets the full sync outcome together with
  `fullProcessStatus='empty'`: result, row count, timestamps, failure reason
  and skip reason must not describe data that was just removed.
- `POST /transactions/admin/sync-if-empty/:firebaseId` is an admin-only
  view-as preparation hook. It starts a login-style sync only for missing or
  `empty` state, reuses an in-flight sync, and never refreshes a completed
  cache merely because an admin opened the client.

## Related topics

Authorization invariant: classification and quick classification retain
`EXPENSES_APPROVE` for delegated accountants, but a represented owner may
classify unconfirmed transactions in their own session. Owner-created rules
skip confirmed transactions during backfill. Reclassification of confirmed
transactions, transaction edits, rule mutation endpoints, and
confirm-to-expense require `EXPENSES_APPROVE`; the latter remains the explicit
accountant approval step. Read responses carry `canManageExpenses` so the UI
can distinguish approval authority from classification access; the backend
remains authoritative.
Depends on: shared (`FxRateService` for `ilsAmount`, `SharedService`), expenses (`ExpensesService`), users, business, delegation, documents (`ExtractedDocument` for `matchedDocumentId`), feezback (Open Banking sync source), billing, bookkeeping. Depended on by: reports, report-workflow, documents.

## Disconnected payment sources
DELETE /transactions/sources/:sourceRecordId uses FirebaseAuthGuard and effective user ownership. A transaction locks the owned source and its sync state, refuses any nonempty consentId with SOURCE_HAS_ACTIVE_CONSENT (409), detaches historical cache references, deletes sync metadata, then deletes only that source. Bills, slim transactions, cache history, expenses and provider consents are retained. No schema changes or provider API calls. Settings sources include records without a sync state.

## Consent rotation during an in-flight pull

For existing sync rows, updateSourceResults writes outcome fields only. Discovery
owns consent/resource rotation. Results with older identifiers are ignored; an
atomic identifier predicate prevents a pull finishing after termination or
reconnection from resurrecting old consent metadata. Permanent sources, bill
associations, classifications, rules, slim rows and approved expenses are retained.
Reconnection and empty-cache rebuild regression tests cover stable source IDs,
identity/currency separation, one-time classifications and confirmed states.

## Verified provider disconnection cache removal

Feezback's disconnection service now deletes only temporary cache rows after authoritative verification. Partial termination targets owned permanent Source IDs, excluding any source covered by another nonterminal permission; uncertain/ambiguous scopes are retained. Full verified absence of all permissions clears the user's entire temporary cache (including legacy rows with no Source ID), cache freshness and full-sync transient outcome fields. Slim classifications/confirmation, Expenses, rules, Sources and bill associations remain intact for reconnect.

Feezback persistence and cache-state promotions share the per-user queue and pessimistic User row lock with cleanup. They recheck the current connected flag and stable source consent pointers before ingestion, preventing late pulls from restoring disconnected cache. Generic transaction classification/rebuild behavior and nightly cleanup are unchanged.

## Banking reliability (2026-11-01)

Sync status is varchar(32), including skipped_direct. Per-source writes are isolated and aggregate failures are reported. Consent writes use observation timestamps plus conditional identifier/freshness predicates; older refreshes cannot rotate newer pointers. Owned source/consent links are the sole stored mapping. Two scalar operational fields record attempt time and support code/ID under a User-first lock; no permission list/names are copied. Existing consent-start/success timestamps use millisecond precision to scope errors correctly. Screen reads do not call the provider. Existing cached transactions remain readable while synchronization is running or failed; tenant and subscription guards remain unchanged. A cache-exists login preserves the preceding quality/error result. Prepared schema SQL is docs/features/feezback-sync-reliability.sql; never execute the full historic cutover file for this release.

A successful single-source/cache-ready promotion preserves an existing aggregate failed/partial result, row count and support ID; only full-sync reconciliation certifies complete success. markSyncInterrupted conditionally updates a running job to no_access after connection loss under the existing User lock. It does not change empty lifecycle state already cleared by disconnect cleanup, cache contents or permission flags.

## Current-pull summaries and verified permission cleanup

Permission refresh and permission/data-ready webhooks reconcile through UserSyncStateService.reconcileSourceConsents after complete provider proof. User/Source/consent locks and observation fences protect newer reconnections. Only temporary full_transactions_cache, cache freshness and per-source operational pointer/outcome fields are cleared. Sources/Bills, slim classifications, Expenses, rules, legacy accounting and technical history remain intact. Null-source orphan cache is cleared only after both identities prove full absence with no unresolved coverage. FullRunId/resultRunId identify job membership rather than copying permissions. Legacy nullable tags do not authorize a current-run success; cache reuse returns no current-run outcomes. One failed source outcome transaction does not roll back unrelated source successes.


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

Classification rules retain their existing billId + merchant + optional-condition
scope across all sources associated with that bill. No sourceRecordId column or
source predicate is added to classified_transactions; durable source provenance
on slim_transactions is used only for the bank-only cashflow exclusion policy.

## Stable source outcome identity (2026-11-04)

After provider discovery has attached an owned permanent sourceRecordId, full-sync, single-source and admin date-range outcomes retain that ID through persistence. Full-sync summaries join fetch metadata by provider resource within the current identity; bank buckets are resource-scoped. An explicit permanent ID takes precedence over formatted names/currency, while tenant ownership, source type, identity role and consent/resource/run fencing remain enforced. New sync rows use the permanent Source.sourceName as their label. Discovery and legacy ID-less callers retain canonical-name lookup; no source rename, currency conversion, schema change, data backfill or production operation is introduced. Regression tests cover XXX, ILS and foreign currencies, duplicate number suffixes, stale labels, identity separation and invalid IDs.

## Agent pending classification boundary

`classifyPendingForAgent` locks the User, owned cache row and slim row in one
DataSource transaction, runs the action's stale/permission preflight, and calls
the existing `classifyManually` on transaction-scoped repositories with
`classificationOnly=true`. A preflight or domain failure aborts the transaction;
an already-applied result writes nothing. Normal UI classification is unchanged.

## Agent classification mode (2026-11-18)

classifyPendingForAgent retains one transaction and owner/cache/slim locks. The
agent passes the signed/default or stored approval-selected isSingleUpdate mode:
one-time uses classifyManually; permanent uses classifyWithRule with explicit
confirmOverride, classificationOnly=true and the focus business as backfill scope.
Only this agent path adds business/unconfirmed/unlocked cache predicates; normal
manual rule scope is unchanged. Rule lookup uses SQL IS NULL for absent conditions,
so a default rule cannot accidentally replace a more constrained rule. Failure
rolls rule/slim/cache writes back together; no expense confirmation is performed.

## Business account rule matching (KT-132)

For new outgoing rows on an owned business Bill, prefer a matching rule last
edited by the user within the current business (including an inherited null
destination). Preserve the previous specificity winner when it routes to
another business by manual choice. A foreign SYSTEM winner stays pending for
automation to request clarification. Skip SYSTEM private overrides and private catalog targets
so automation can assess the expense. Recognition percentages do not establish
privacy. Keep the historical slim overlay first. Under the payment lock, reject
automation after a manual decision, rejection, routing or lock.

## Automatic classification and provenance (2026-11-19)

The optional automation argument on classifyPendingForAgent/classifyWithRule
permits permanent mode only, never overrides an existing rule, skips the legacy
bulk backfill, and may reuse a verified matching rule without updating its
timestamp. The bounded automation worker handles every remaining history row.
Normal manual/chat mode and its backfill scope remain unchanged.
Rules retain original/latest USER/SYSTEM provenance; slim/cache retain the
decision source, with NULL for unknown history. Cache rebuilds propagate it.
When automation is enabled, nightly cleanup preserves opted-in users' pending
outgoing cache so an unfinished history scan is not erased. Disconnect cleanup
is unchanged. Apply the standalone auto-classification schema before this revision.

## Banking manual activity attribution

Manual trigger-sync and retry-source use FeezbackUserActivityInterceptor to
retain the initiating owner's IP for Feezback data GETs. Independent jobs and
admin sync-if-empty do not create this context. See
[Feezback activity](../../../docs/features/feezback-user-activity.md).


## Durable transaction rejection (2026-11-27)

`slim_transactions.isRejected` is a user decision, default false, independent of catalog-derived `isRecognized`. Classification and sync never reset it. Review, pending archive and matching exclude rejected rows; approval rechecks under lock. Reject/restore are owner/business-scoped, EXPENSES_APPROVE + OPEN_BANKING operations. Rejection detaches a matched document without deleting or rejecting it. The bank ledger retains the payment and exposes an explicit restore action. No financial snapshot fallback exists: missing cache is normal and silently omitted. Expense/document financial records remain unchanged. Apply only `docs/features/transaction-rejection-and-cache-only.sql`, not cumulative cutover.sql.

## Banking flow diagnostics

`[BankingFlow]` logs contain UTC time, safe owner hash/server state or browser page trace, readiness decisions and dialog transitions. No new telemetry endpoint, payload logging, schema or lifecycle change. See docs/tasks/active/feezback-flow-diagnostics.md for capture steps.


Confirmed-onboarding automation (2026-12-08) may explicitly call classifyPendingForAgent with isSingleUpdate=true and automatic.oneTime=true. It uses classifyManually's same classification-only/period/catalog/protected-expense guards but stamps both slim and cache classificationSource=SYSTEM and ONE_TIME, without creating a merchant rule or backfilling neighbors. Ordinary manual calls retain the default USER source and legacy three-argument call; other automatic callers retain permanent-only enforcement. Consent/profile/source revalidation plus agent_auto_items outcome are inside the preflight transaction and roll back with classification writes. Never let client DTOs choose origin/automatic flags.

### Home beta preparation mode

The income, expense and report-preparation reads use HomeExpenseCapability.
When homePreparationOnly is set, canManageExpenses returns false. See
[guard scope](../guards/AGENTS.md#home-beta-approval-restrictions).

### Home beta rule scope

classifyForHome runs on the caller's transaction. Permanent mode retains the
existing merchant + bill rule identity. Only the home path passes a protected
history filter and removes the ordinary one-year backfill limit. The filter
excludes other businesses, one-off decisions, rejected and routed rows, approved
expenses and locked payments. Leave ordinary and automatic rule scopes unchanged.


### Home beta classification

ClassifiedTransactions.privateOverride stores an explicit private decision separately from isRecognized. A private rule keeps the category and zeros recognition on the current payment, eligible prior rows and future matches. Default false retains legacy semantics. Scope the history query to the source business, not the destination. Recompute the report period for a move to another business. The same merchant and bill are required for a recurring rule.

### Evidence matching after sync
Pass the saved cache batch to matchPendingDocuments. The evidence_input_versions table holds
owner-scoped digests only. Preserve it across nightly and administrator cache eviction.
Transient row ids, classification overlays and fetch timestamps must never trigger correction.
