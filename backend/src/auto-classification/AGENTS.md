## Business account defaults (KT-132)

Use the verified Source and Bill for the current owner and business on every
attempt, including replies. Preserve explicit choices and matching USER rules.
A contrary SYSTEM rule on a business account is skipped for new purchases.
Keep it in the locked freshness check and classify any replacement once,
without rewriting the rule. A category question may remain even when the
purpose defaults to business. Keep monthly settlements technical, preserve
annual routing and never approve accounting records through this default.

# Automatic classification

Owner setup readiness now uses the five structured business answers and their
conditional details, not future personal tax-planning fields. Unassigned sources
block activation. Explicit account purpose is context, never a tax-recognition
decision inferred from an account name. Preserve under-lock source/purpose
revalidation. See ../../../docs/features/owner-onboarding-setup.md.

See ../../../docs/features/assistant-auto-classification.md for the approved
behavior, schema gates, API/UI and load limits.

- Owner-only first start via onboarding/start. Never infer it from chat, a delegate scope or
  the banking return URL. Unknown/skipped onboarding fields block the business.
- Reuse TransactionProcessingService's accounting and rule matching. Background
  legacy rule calls use permanent mode with no unbounded backfill. Explicit
  dismissal replies use oneTime mode in both individual and batch processing.
- clarification-reply.ts recognizes standalone dismissals (לא רלוונטי,
  לא מעניין, לא קשור לעסק). Resolve the unique active approved שונות entry
  in the owner's catalog and save a private override without merchant rules.
  Uncertainty (לא יודע, לא זוכר) or an unavailable dismissal target leaves
  the question open. Other answers follow normal classification.
- Do not hold DB locks across model calls. Revalidate state under the existing
  owner/cache/slim transaction boundary; an outcome must roll back with writes.
- The MySQL advisory lock uses a dedicated connection until release. Never
  replace it with a process-local-only mutex in multi-instance deployments.
- Keep strict model schemas, exact purpose evidence, uncertainty refusal,
  category/private consistency and bounded full input. No confidence threshold
  alone authorizes a write.
- Keep notifications owner-scoped and read state separate from resolution.
- Require the owner's AI subscription module before reads/model calls and
  recheck it before writes. ADMIN does not bypass AI. Keep the independent
  OPEN_BANKING module, connection, onboarding and first-start requirements.
- Schema scripts do not run on boot. Tests accept only disposable local MySQL.
- Merchant/date evidence for classification history comes from an owner-scoped
  join to full_transactions_cache. Slim stores classification and review decisions,
  not financial display snapshots; rejected transactions are excluded from history.

## Confirmed onboarding batch flow (2026-12-08)
A signed ready understanding, explicitly confirmed by the owner, is stored in existing profile facts with APPROVED_BUSINESS_PREFIX. Form edits replace that approval with an unknown marker; never infer approval from navigation or raw answers. Schedule registration never records a first start; worker still checks AI/OPEN_BANKING, actual verified source, field/reporting readiness and approval before inference/writes. No schema/env changes. Existing legacy users keep the old rule worker; owners with an approval marker use the shared batch model, including questions from existing agent_auto_items.
The existing dedicated-connection MySQL advisory lock and scheduler remain the production execution boundary. processApprovedBatch is an internal worker seam; diagnostic callers must hold that same advisory lock. Each admitted window reads up to300 pending rows, excluding protected/classified/waiting rows, and uses a rolling pool of at most three max18 calls. Refill after each completed group rather than waiting for a54-row wave. New groups stop at the existing120-second admission deadline; drain in-flight work, and leave non-admitted rows pending. Later ticks reach remaining work; no unbounded backfill or rule creation. Fresh first-start/version/banking/profile checks accompany group input checks, with no authorization TTL cache. Tracking item inserts are batched within this bounded window; guarded financial writes remain per-row after complete-group validation, overlapping other inference. Existing matching rules keep the old guarded path. The internal automation read is owner/AI scoped and independent of DEV-only preview HTTP routes.
Valid selected IDs are re-resolved through AgentClassificationService.prepare and TransactionProcessingService.classifyPendingForAgent, under the established owner/cache/slim transaction boundary. Recheck first-start/version, modules, banking/source/account purpose, full cache fingerprint, profile version, catalog and rules before write. Reject manual/confirmed/locked/reported state changes; failures roll back item outcome and classification atomically. Valid onboarding decisions create permanent SYSTEM rules scoped to owner, exact merchant and bill. Existing conditions and precedence are preserved. Claims span inference through rule commit, and late arrivals re-read the committed rule. Debit evidence bypasses group reuse and rule creation. Classification and accounting law still come from the real catalog. Provider validation failures, ambiguous purpose or category, and unavailable catalog options go to the existing clarification inbox. Retry only on explicit answer or new approved profile (old unresolved items before that approval, no classified rows).

GET onboarding/result returns current SYSTEM-classified, non-rejected, nonprivate, approved mapped RECOGNIZED PNL rows only; annual/technical/nonrecognized/private items and questions are omitted. It reports pending work, not inferred VAT totals. Actual VAT needs document evidence; never promise legal approval from a bank label. POST onboarding/authorize validates current owner/business/approved profile and registers the schedule idempotently, no callback-only auto consent. Model usage, rows and errors stay owner-scoped. No actual demo resets or write-bypass HTTP modes.

POST onboarding/reset-demo is explicit, owner+AI guarded, restricted to keepintax-dev and the exact two verified synthetic owner/email/role/business matches. It uses the worker advisory lock and one transaction, refuses protected rows or permanent rules, pauses standing consent, clears only those demo classifications/cache mirrors/items, preserving profile/connections/accounts. No production/general-owner reset.

Readiness additionally loads the five supplemental onboarding facts by owner/business, with FOR UPDATE under a write boundary, and incorporates them into the profile fingerprint. Missing/cleared/invalid answers block activation and ongoing batches even if an older profile was approved; no default no inference for legacy users.

## Owner setup access

Onboarding automation requires the real account owner and their own AI entitlement. Demo-only operation checks still apply. See ../agent-onboarding/README.md for the current policy.

## Previous onboarding rollout — 2026-12-09

Onboarding now requires the real owner's existing AI entitlement AND an ADMIN
role or registered demo identity. The server reads persisted role/email and uses
isDemoEmail's exact registry; client flags and demo-looking email patterns grant
no API access. Represented-client/delegated/admin-impersonated contexts are refused.
The setup host, reminders, AI/settings/preview links and both new/legacy routes
use MyAgentService.onboardingContext. Missing/stale-owner profiles fail closed.
Setup/profile APIs, onboarding chat access and onboarding-only automation handlers
share OnboardingAiGuard. Ordinary chat/profile-memory tools and general automation
retain their existing AI policy. No schema or existing automation-state change.
This supersedes the earlier all-AI-owners onboarding rollout.

## DEV timing experiment
With DEV_ONBOARDING_TIMING enabled in DEV only, approved classification waits for its bounded pull, filters dates before preview pagination, rechecks dates at write time and scopes result/pending counts. No UID allowlist or privilege bypass. Numeric local measurement metadata is not accounting truth. See ../../../docs/features/dev-onboarding-timing.md.


Initial dispatch candidate: start wakes the exact owner immediately; retain the
global dedicated-connection advisory lock and busy guard. Approved batches drain
without interval gaps, at most20 admitted batches/120 seconds per approved business.
Do not remove per-batch first-start/version/AI/source checks or per-write atomicity.
Scope the onboarding pull and its result summary to the current Jerusalem month
and two preceding months. Normal automation and clarification replies cover all
eligible imported dates. Keep the separate DEV experiment bounds. After Feezback
persists unmatched rows, wake the owner through the same dispatcher as replies.
Keep polling for missed imports and association changes. Model group size stays 18.

## Preparation rule reads (2026-12-13)
Approved windows now use loadWindowRules: at most300 rows, deduplicated exact
account/merchant scope keys, chunks of24. SQL UNION ALL membership branches keep
the old owner/bill/merchant equality (including MySQL collation) and per-scope1001
sentinel; do not replace with a global truncated limit or JS text normalization.
Hydrate unique IDs through the same owner-scoped repository to preserve entity
dates/decimals/booleans and membership order. Empty memberships need no hydration;
missing/cross-owner hydrated entities fail closed. Only preparation is reused.
Keep rules() and its fresh pessimistic-write reads, original automaticRule matcher,
rule fingerprints and revalidation inside persistence unchanged. No cross-run cache.

## Progressive complete-group persistence (2026-12-13)
Approved windows now hand validated complete max18 groups to a separate serial
write queue while max3 provider slots continue refilling. Deduplicate handoffs by
transaction ID, never await DB persistence inside a provider slot. Queue bounded
by the300-row window. Await all publications before owner/advisory release, also
on errors. A later failure cannot roll back earlier committed transactions.
Every selected/clarification outcome uses classifyPendingForAgent's
existing owner/cache/slim/expense transaction boundary; first-start/version/AI/profile,
source/account purpose, full cache fingerprint, catalog/rules and pending/retry
item state freshly checked under locks. Stale external edits never overwritten.
Selected IDs are re-resolved from the authoritative catalog as before. No DTO is
returned for nonselected outcomes, so those writes never create classifications.
Progressive callbacks are internal only, not public transport/streaming flags.

## Audit history

Apply `backend/scripts/migrations/2026-12-16_agent_auto_audit.sql` to each
target database before deploying this revision. The application does not create
the table on startup. A missing audit table prevents audited classification
writes, including on DEV. The destination is an InnoDB journal keyed by owner
and run ID. Restrict access to the same operators and database accounts that
can access transaction classification data.

An explicit onboarding dispatch records a request before readiness checks and
records rejection or queue admission. The queue entry and preference change
commit together. A classified transaction and its audit outcome commit in the
same transaction. Approved-model outcomes also register
clarification states. Run and request events continue to use the existing
structured stdout and local DEV file sinks. Failed result reads record their
HTTP status and duration, including auth failures, without query strings or
payloads. A request interrupted by a restart can have a request or queue entry
without a final entry. Logs from before the journal cannot be matched reliably
to an account by their UUID alone.

## Webinar onboarding (2026-12-24)

For Tamar's three historical club payments, resolve the display label by verified
owner, business, payment ID and exact alias. Only relabel a grouped question when
every item is identified. Preserve source names, draft text, group versions,
IDs and saved responses. The same alias applies to dashboard and setup results.

The webinar bank fee resolves עמלות ודמי כרטיס under בנק, אשראי ותנועות
because the same subcategory name also exists under עסק. Missing or ambiguous
matches still require review. Amit's sound editor resolves to ספקים.

The two reserved webinar UIDs never use legacy classification, activity mapping,
live preview or bulk inference. They require the shared verifiedDemoOwner gate,
a confirmed understanding, standing consent, assigned sources, AI and banking
entitlements. A disabled demo or stale generation must fail closed. Synthetic
purchases are identified by fixture key, external ID, merchant, payment source,
currency and amount. Use the three **completed** months before the reset's
webinarMonth. Leave the ordinary owner calendar and provider flow unchanged.

Only the decision is simulated. Resolve one current authorized catalog entry,
revalidate at write time, persist via the normal one-time SYSTEM transaction and
do not infer a recurring rule from fixture rows. Unknown or ambiguous answers,
missing catalog entries and Amit's scripted manual purchase go to manual review.
Tamar's nine questions use fixture wording on her mixed bank account, so
her optional Max card adds no clarification items. Explicit standalone
webinar dismissals such as לא מעניין or לא רלוונטי use the authorized שונות
entry with private purpose and a one-time private override. Keep ambiguous
replies unresolved and leave other purchases by the merchant unchanged.
Keep document links, manual choices, confirmation/lock checks and read state.
The worker retires manually classified questions on the next scan. A bell
answer wakes the worker after commit. Classification-only reset remains a DEV
diagnostic. Full webinar reset is owned by the admin demo module.

Explicit webinar starts queue the importing server's worker even if it is
already busy. Reserve three minutes before background recovery so another
server with a different fixture revision does not classify a partial import.
Requested webinar jobs wait up to 120 seconds for the shared advisory lock.
