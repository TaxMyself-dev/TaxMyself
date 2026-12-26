# Read-only transaction classification preview

## Experience

`/agent/classification-preview` is an AI-module protected experiment for business owners with AI access in keepintax-dev. Open it directly after normal owner login, or from business details in onboarding/settings via **פתיחת ניסוי הסיווג**. Admin/delegate view-as is deliberately refused.

The page displays saved business answers and active known business narrative alongside owned transaction rows and their existing classification. Each outgoing payment can be checked separately. A sequential batch checks only expenses without a result and can stop before subsequent requests; it stops on errors. Incoming transactions are displayed but not treated as expenses. Nothing imports or resets demo data.

Proposals are business, private, mixed, or clarification needed. Each has an explanation and expandable verbatim supporting quotations. A clarification can be answered for that one transaction and explicitly rechecked. The page has no apply/save-classification action. Results and answers live only in page memory, clear on refresh/owner change, and survive unrelated billing/profile refreshes for the same owner. A changed server fingerprint rejects stale results. The onboarding auto-popup does not cover this experiment; explicit profile editing remains available.

The prototype assesses purpose, not accounting categories, statutory recognition or VAT/tax percentages. It neither creates rules nor enables automatic classification. It does not change existing automation consent or stop independently running application jobs.

## Input and read-only boundary

- Controller: FirebaseAuthGuard and AgentAiGuard; service also enforces current-owner identity and rechecks own AI permission.
- Configured and actual database must identify keepintax-dev. Demo identity and ONBOARDING_DEMO_ENABLED are not required for preview. Owner/AI guards remain authoritative.
- Up to 20 latest rows owned by that caller are selected, ordered by date/id descending. Accounts bound to another business are excluded; selected-business, household and unassigned accounts remain available. Source-ID ownership and the actual Source → Bill relation determine account context. Names are never inferred as purpose. Unassigned/unknown-purpose sources return a local clarification without a paid call.
- Profile reads are explicit SELECTs: they do not use readMemory/profileState, which can lazily create/seed profiles. Structured fields must be known; business narrative must be active, non-null and answer_state known. No personal tax-planning profile is sent.
- The model receives the saved profile, selected transaction text, explicit account purpose and optional transaction-specific answer. The uncommitted AI understanding-summary preview is not implicitly trusted or persisted; canonical answers/story are the source. Existing classifications and test expectation labels are never model input.
- Evidence is checked against exact supplied-source substrings. Business proposals require both profile and purchase evidence; private and mixed proposals require transaction/answer evidence. Uncertainty requires a question; incomplete/refused/invalid/provider-error output is not a label. There are no confidence thresholds or automatic retries.
- Profile/version, source/account association and transaction content are fingerprinted and revalidated before send and after the provider call. No locks span network calls. One in-flight request per owner per process; shared quota remains the global provider constraint.
- Uses the existing configured model, createQuotaFetch interactive lane, store:false, configured output cap (bounded to 2000), and existing optional AiCosts measurement. Only ordinary quota/cost metadata may be written. There are no imports/calls to classification/rule/expense/journal mutation APIs, profile commits or reset/seed helpers.

## Local operation

Use the feature checkout's normal backend and frontend commands in separate terminals:

```powershell
# backend directory
npm run start:dev
# frontend directory
npm start
```

Use the ports printed by the ignored worktree startup configuration. Log directly into each existing demo owner in turn. Add or edit the optional business story through onboarding, save it explicitly, then return and refresh the trial. At verification time both demos had all six structured sources but no saved optional narrative; narrative forwarding is covered by the service test. Do not claim a live long-story evaluation from those inputs.

No schema change is needed. DB_DATABASE and the actual database must be keepintax-dev; ONBOARDING_DEMO_ENABLED is needed only for synthetic connectors. Normal model/quota/cost settings are required; no new secret/configuration key was introduced. Transactions must already exist; the experiment does not collect them. No app servers or deployments are started automatically by this task.

## Bounded diagnostic CLI

From backend:

```powershell
node scripts/diagnose-classification-preview.cjs --prepare
node scripts/diagnose-classification-preview.cjs --run --cases exempt:2,licensed:3
node scripts/diagnose-classification-preview.cjs --run --cases licensed:8 --answer-file ../.test-tmp/fuel-reply.txt
```

prepare makes no provider call; run accepts 1–3 fixed demo cases per invocation. An answer file is allowed only for one case, under the ignored .test-tmp directory, as a non-symlink .txt file up to 1500 characters. The CLI reads existing subscriptions and reuses SubscriptionAccessService's own-access policy; it does not bypass AI or bootstrap the app. Before/after fingerprints compare cache/slim classifications, rules, accounts, sources and canonical profiles/facts. Shared quota/cost accounting is expected and excluded from that application-state comparison. Private reports remain ignored.

## Observed diagnostic, 2026-12-05

Eight completed provider calls across both real DEV demo datasets (8 exempt rows, 12 licensed rows), including two transaction-specific replies. All application-state before/after comparisons were unchanged. Final read fingerprints and evidence were revalidated under the final contract without repeating paid requests. Total observed usage: 5014 input + 1563 output = 6577 tokens; no hidden provider retry.

| Case | Observation |
| --- | --- |
| Exempt editing software | Business, linked to language-editing activity and the specific software payment. |
| Licensed household groceries | Private, grounded in explicit household purpose despite a mixed account. |
| Shared communications | Clarification about business/personal use. |
| Fuel | Clarification about which journeys this payment served. |
| Ambiguous refreshments | Clarification about office/home destination. |
| Fuel + explicit private-trip answer | Private, no repeated question. |
| Generic software/tools in computer-service business | Clarification requesting software/use details. |
| Communications + explicit business and family lines in one payment | Mixed, no repeated question or invented allocation percentage. |

Open calibration item: the existing test-only fixture expectation for licensed:2 says business, while this purpose preview asked for clarification. The fixture labels were not changed or sent to the model. Whether “tools” in transaction text is sufficient evidence remains a review question; this is not counted as demonstrated 90% accuracy. This is a small semantic diagnostic, not a full 16-expense benchmark or legal recognition validation. No browser/Firebase login journey was run; transport/owner/lifecycle behavior was tested with isolated fakes and the real saved datasets were exercised at service/model level.

## Twenty-transaction demo expansion — 2026-12-05

At the user's explicit request, both demo datasets now contain 20 stable transaction IDs: 18 outgoing and the two original incoming payments. Test-only intended-purpose references divide the expenses 6 business / 6 private / 6 clarification cases per demo. Existing generic licensed software remains the previously flagged calibration case; labels are intended test references, not a claim that the model should ignore ambiguity. Private purchases deliberately also occur on business/mixed payment sources to test that account context does not dictate purpose.

The expansion appends 12 exempt and 8 licensed payments, preserving every existing transaction and its classification. Existing sources/accounts, profile/facts, slim rows and permanent rules are fingerprinted and unchanged. New cache rows have null category/subcategory/classification type/source and are neither confirmed nor recognized. No seed/reset, provider, journal or expense API is invoked. Stable original IDs, dates and 3/6 original document fixtures remain; no new mailbox documents were added.

Explicit DEV-only maintenance CLI (from backend):

```powershell
node scripts/expand-onboarding-demo-payments.cjs --plan
node scripts/expand-onboarding-demo-payments.cjs --apply
node scripts/expand-onboarding-demo-payments.cjs --verify
```

The helper verifies actual keepintax-dev, both persisted demo identities/capabilities/business ownership and unique existing sources. Both additions occur in one transaction; errors roll back both users. It inserts only missing fixture IDs, refuses unrelated/duplicate existing rows and never deletes or overwrites. It is not imported by the read-only preview. The diagnostic --cases range now supports 1–20, still bounded to 1–3 calls per invocation. Refresh the preview to load the expanded rows.

## Merchant-only fixture revision — 2026-12-07
The original demo merchant strings disclosed purchase intent (for example family/private/customer wording). They are not a valid realistic initial classification benchmark. Both fixtures now use supplier identities only (e.g. KSP, FOX, Shufersal, Microsoft, cafe names); amounts, dates, IDs and source bindings remain unchanged. Real company names are synthetic transaction labels, not actual purchases.

The separate test-only ONBOARDING_INTENDED_USES records scenario intent only. It is not a ground-truth initial model verdict: supplier-only evidence can legitimately require clarification even for a transaction whose hidden scenario intent is business/private. It is never imported into runtime input. Older diagnostic outcomes above refer to the previous, more explicit data and must not be treated as accuracy evidence for the new supplier-only fixtures.

DEV maintenance: from backend, use node scripts/refresh-onboarding-demo-merchants.cjs --plan / --apply / --verify. The script validates exact demo ownership/capability, actual keepintax-dev DB and 20 fixed row IDs, backs up only changed synthetic metadata privately, updates merchantName and pinned synthetic document supplier/description/content hash atomically, preserves all other row fields and protected application state, and performs no provider/AI/reset/seed calls. No schema change.

## Context and account prior policy — 2026-12-07
The experiment proposes the ordinary, most plausible purpose from business activity, merchant context and the explicit account usageType. Business/home gives a directional prior; mixed is neutral. Account names alone never determine purpose. A clear consumer/activity mismatch can outweigh a business account; an ordinary professional connection can outweigh home payment. Exact item/use proof is not required, but no purchase, personal intent, meeting or trip may be invented. Ask only for materially supported competing interpretations, contradictory explicit facts, missing essential business context or non-expense transfers. Mixed still requires actual dual-use evidence for this purchase. Existing exact-quote, owner/AI, DB, source-assignment and stale-input boundaries remain unchanged. The UI explains the prior. No new global settings or production auto-classification behavior.

Both current DEV demos now have business and household sources. Tamar has business bank 99410001/card 9411 and household card 9412. Country-club payment remains business-card funded; Adobe is household-card funded. Amit has business bank 99420001/card 9421, household bank 99420002/card 9422 and mixed card 9423. AnyDesk uses the household card. Each still has 20 transactions; supplier-only labels, amounts, dates, document links and classifications are preserved.

From backend: node scripts/configure-onboarding-demo-accounts.cjs --plan / --apply / --verify. Explicit fixed-identity, DEV-only atomic scenario maintenance, private backup, per-owner account/source/cache association and synthetic sync metadata, no providers/reset/classification/profile/expense writes. It is not run automatically at application startup or fixture import. Fresh onboarding still starts with unassigned sources; this helper models explicit owner account choices after collection. No schema change.

## Visible intermediate activity map — 2026-12-07
On the experiment page, **בניית מפת הפעילות** explicitly sends only the saved business profile/narrative and missing-profile keys to the existing model. No automatic model call on load/refresh. Three columns show grounded activities (stated vs inferred, exact supporting quotes), possible resources linked to those activities with conditions, and consequential unknowns. Optional resources do not establish actual purchases or tax recognition, and not every possibility becomes a required question. Empty unknowns is valid when no meaningful gap is found.

The map is a diagnostic display, separate from transaction-purpose decisions; it is not currently fed into classification. It is held only in page memory and cleared on owner/business/profile refresh. No profile/map/classification/rule persistence or source import. Existing classification consent is unchanged. The profile snapshot hash binds owner, business, version and active source contents; the service rechecks owner/AI and profile before sending and after generation. A changed profile or invalid/ungrounded model output yields no map. Empty saved profiles produce a focused missing-activity message without a provider call.

API: existing guarded GET now returns profileSnapshotId. POST /api/classification-preview/activity-map accepts only businessNumber and profileSnapshotId; client profile/map content is refused. Same DEV-only/AI/current-owner boundaries and in-flight owner lock as transaction preview. Provider request uses a separate strict map schema, store:false, no hidden retries, existing interactive quota/cost infrastructure and bounded output (min(4000, configured cap)). Exact quote references and activity-resource links are validated; this checks structure/provenance, not semantic infallibility. No schema/environment changes required.

Bounded real diagnostic: from backend, node scripts/diagnose-classification-preview.cjs --map --cases exempt,licensed. Legacy --prepare/--run forms remain. No startup/reset/seed or application writes. Tamar's map included software, computing, reference material and stationery despite no raw-material purchasing; Amit's included repair/network resources and specific workflow/employee-role gaps. A separate synthetic vague-consultant check asked for specialty rather than inventing one. These are three diagnostic samples, not a broad business-understanding accuracy claim.

## Layered work map refinement — 2026-12-07
The latest map separates offerings, work actions and positively grounded operating context. Actions must link to offerings; possible resources must link to actions and may reference relevant context. A workplace, employee count or vehicle ownership is context, not a work action by itself. Typical work steps may be inferred from the service quote; the quote need not literally name the inferred step. Positive materials and inferred equipment/support are complementary, not alternatives.

Unknowns now carry importance (essential/refinement) and limits (which understanding/connection is limited). Explanations are shorter and repeated ownership disclaimers are replaced by the shared possibility statement; conditions are reserved for material dependencies. Existing display was adapted with offering/context blocks, relationship labels and optional-refinement badges. No persisted maps means no data migration; regenerate old in-memory results after refreshing.

Three final diagnostic maps were reviewed: saved editorial and computer-repair demo profiles, plus a synthetic home-bakery profile (no new user/profile created). The latter includes ingredients/packaging alongside inferred oven/tools, with self-pickup kept separate from delivery work. Maps remain non-exhaustive hypotheses and are not fed into purpose classification yet; resource absence is not proof of private purpose. See docs/tasks/active/activity-map-layered-refinement.md for failed candidates, final checks and bounded usage.

## Activity map informs purpose proposals — 2026-12-07
This section supersedes the earlier diagnostic-only map separation above. Explicit transaction trial clicks now build or reuse a server-validated profile-only map and pass it as structured context alongside original sources/account purpose. No automatic call on page load. Map sources still exclude transactions/accounts. Possible resources are non-exhaustive; missing resources and optional map gaps never by themselves justify a private label or question. The original profile and explicit row answer override map inferences; exact evidence quotes still refer only to original supplied sources. No accounting/tax classification writes.

The server cache is bounded to 100 entries with 15-minute expiry and keyed by the owner/business/profile snapshot hash. Every trial still rechecks current owner, AI, DEV database and full transaction fingerprint before/after provider calls. Changed profiles rebuild; failed nonempty-profile map generation fails the trial without silently reverting. Unassigned sources/incoming rows remain blocked before provider calls. POST bodies never accept client maps. The transaction response includes the map and profileSnapshotId actually used; the page displays it. Explicit map rebuild clears existing proposals. Maps are not persisted in the database; refresh clears the page but may reuse a current server map.

Bounded paired diagnostic: `node scripts/diagnose-classification-preview.cjs --compare --cases exempt:5,licensed:13` (up to 12 outgoing demo cases). Each pair uses the same saved profile/transaction/account: unchanged profile-only baseline vs map plus map-use policy. This measures the combined change, not an isolated causal effect of map data. No expected answers or existing labels are model input. Private reports contain both complete decisions/usage and protected-state before/after fingerprints. No unattended retries or data reset. See docs/tasks/active/activity-map-purpose-integration.md for comparison results and limitations.

The initial final-policy 12-row paired sample yielded nine unchanged decisions, two plausibly better decisions (Regus and education clarification), and a bookstore regression. Three further bookstore pairs returned private in both variants every time, exposing a shared professional-reference relevance weakness. These are diagnostic findings, not ground-truth accuracy; the map integration does not yet demonstrate consistent overall improvement. Preserve this case for subsequent context/relevance work. All three completed paired reports confirmed protected application state unchanged.

## Structured supplier/resource/activity rationale — 2026-12-08
Mapped trial output now includes a required closed connection: supplier kind/knowledge, up to three possible resource links with map resource index and action IDs (or explicitly additional supports), activityFit ordinary/conditional, account influence and decisive information. activityFit concerns the resource's support for work, not proof of a purchased item. The initial duplicate aggregate relationship was removed after actual diagnostic output exposed ambiguous semantics. Quotes, references, length bounds and owner/AI/DEV/fingerprint checks remain. Structural validity does not guarantee correct merchant knowledge, intent or tax treatment.

The existing result card adds an expandable rationale, with action labels resolved from that result's map and a purchase-hypothesis disclaimer. No design overhaul. Mapless empty-profile cases and deterministic unassigned-source blocks retain their existing paths. Mapped proposals cannot silently omit the connection; malformed output fails without a proposed label or automatic retry. Diagnostic-only rejected raw output may be attached to an internal error and saved in ignored private reports, never returned by the HTTP service.

This stage changes the comparison baseline: --compare now compares prior mapped policy/schema to new structured mapped policy/schema using the SAME input/map for both, not profile-only to mapped. Legacy baseline has no request flag or frontend entry. Bounded repeats remain explicit diagnostic calls, not production retries. Exact cases, errors, usage, repetitions and limitations are in docs/tasks/active/structured-purpose-connection.md. No schema/profile/source/classification/rule persistence, production change, push or deployment.

Focused final paired diagnostic: four distinct saved demo transactions plus three repetitions each of the bookstore/college/fashion cases. Structured outcomes were business/clarify/private respectively in all three repeats, while legacy mapped outcomes were private in all three for each. Computing control remained business. Both variants were label-stable in this small sample; the improvement is policy/profile alignment, not proven statistical stability or general accuracy. College resource rationales still vary and need semantic review. All completed sample/repetition protected application-state fingerprints remained unchanged. See the task record for failed draft-contract evidence, infrastructure interruption, exact commands and reported usage.

## Controlled one-change diagnostics — 2026-12-08
`node scripts/diagnose-classification-preview.cjs --controlled --cases exempt,licensed` runs a fixed bounded experiment on copies of saved demo data. It does not save profile edits or change actual classifications. Per owner: one baseline profile map; three selected transactions each evaluated twice with identical input (A/A); then one single-source profile intervention with a rebuilt derived map, and one row-only answer with the original map. Each intervention evaluates the affected row plus an unrelated control. Profile/transaction/account snapshots and source ownership/AI/DEV checks are revalidated throughout; protected application tables are fingerprinted before/after.

The helper verifies exactly one profile source changes and no original input mutates. For answer scenarios, only the target gets an answer; the control input must be byte-identical to baseline. Baseline label variation makes control findings inconclusive rather than successful. Expected labels remain evaluator-only and never enter model input. Full input/decision checkpoints are saved only under ignored .test-tmp; normal quota/cost metadata is still recorded. No automatic retries, provider seeding, model/prompt edits or frontend/runtime changes. The procedure tests diagnostic sensitivity and isolation, not real UI profile persistence/cache invalidation or all transaction categories. Exact outcomes and limitations: docs/tasks/active/controlled-purpose-interventions.md.

Completed controlled sample: changing Tamar's activity to computing shifted the household computing proposal private -> business while leisure stayed private; a professional-course answer shifted the college clarify -> business without changing leisure. Amit's private-only vehicle shifted fuel business -> private; a family-only remote-access answer shifted that license business -> private, with computing controls unchanged in both. Six baseline rows had stable A/A labels. All completed protected-state hashes unchanged. An earlier remote-access baseline was rejected for a renamed mapped-resource label; it remains a robustness finding. Diagnostic continuation now records such validation errors as null/rejected (never a label/retry), while access/transport/stale-input errors stay fatal. Findings are bounded to selected controls, not all demo rows or general accuracy.

## Canonical resource names from validated map references — 2026-12-08
Mapped purpose output now uses resource:null plus zero-based mapResourceIndex and matching activityIds. The backend resolves the canonical name from the exact map used for the decision. Legacy bounded paraphrase strings on a valid mapped reference are ignored in favor of that name, not fuzzy-matched. This supersedes earlier requirements to copy the mapped label verbatim. Invalid/out-of-range indexes, context IDs or action IDs not supported by that resource still fail; matching text never rescues an invalid reference. Additional resources with null index still need a bounded name. All original-source evidence and decision/question invariants remain.

Normalization creates a new decision/connection/link array without changing purpose, reason, evidence, raw output or map. The API still returns non-null resource strings, so the existing UI needs no implementation change. No taxonomy, DB schema, environment or real classification changes. A local replay of the actual rejected remote-access output now resolves its name while preserving the proposal/evidence, with zero provider calls. New focused tests cover null/renamed mapped names, invalid indexes/action associations, additional supports and transport-to-UI compatibility. Exact live checks and limitations: docs/tasks/active/canonical-map-resource-references.md.

Final provider contract uses separate strict alternatives per existing map index (with that resource's allowed action IDs) and for named additional support. A mapped resource sends resource:null/activityIds:[]; the backend supplies the validated map resource's label and linked actions. Explicit nonempty legacy action lists still must be valid for that resource. This removes duplicated generative metadata without fuzzy matching or relaxing source evidence. A first live candidate exposed an independent quote-grounding rejection and variable purpose proposals; those remain findings, not passing labels or a claim of better accuracy.

Final technical check completed on six selected rows from both demos: all returned mapped labels/action references matched the exact input map; additional support stayed explicitly named. No final resource-reference or evidence-validation error; protected application state unchanged. Backend preview tests 51/51 and backend build passed. Earlier candidate semantic variation/quote failure remain documented; this fixes resource-reference transport, not general classification accuracy. Refresh and rerun memory-only proposals; no DB/schema migration or frontend implementation change.

## Performance measurement and bounded parallel preview — 2026-12-08
POST /api/classification-preview/batch accepts a businessNumber and 1..3 unique requests {transactionId,snapshotId,answer?}. It runs at most three workers under one owner lock, shares only pending snapshot reads and profile-map generation, and rechecks current owner/AI/DEV/fingerprints before model sends and publication. No TTL authorization cache, classification writes, automatic retry or client-supplied map. Per-row failures are sanitized; valid partial results remain visible. The page sends bounded chunks, skips incoming/completed rows, stops queued chunks on stop/failure and ignores late responses after owner changes. In-flight paid requests are allowed to finish and remain metered.

Measured local bottlenecks were provider calls plus quota SQL connection churn/lock upgrades, not actual capacity sleeps. Shared quota storage now retains one warm connection, avoids redundant post-admission cleanup, and uses a no-op exclusive-lock key upsert to avoid INSERT IGNORE duplicate-key shared-lock upgrades. Counters, limits, headroom, leases, FIFO/fairness, source revalidation, durable cost tracking and synchronous response-header observation remain. No schema/environment or production deployment change.

Developer diagnostics: --performance --cases exempt,licensed captures separate application SQL, cost SQL, quota store/connection/observe, real quota pauses and provider headers/body. --performance-after --cases exempt,licensed --baseline-file <ignored private JSON> compares warm serial and batches using identical saved snapshots and replayed validated maps. Map setup replay is not a faster map-generation claim. Reports contain numeric request-local spans and private decision metadata; nested/parallel cumulative spans must not be summed as wall time. Exact timings, failed trials, quota SQL stress evidence, usage and verification: docs/tasks/active/preview-performance-parallel.md.

Bulk provider-call diagnostic (2026-12-08): CLI-only, not wired into the app. Same validated saved maps and per-row evidence/resource validator, original quota/cost transport, concise batch answers. Groups of 18: Tamar 23.496 s, Amit 26.276 s. Six repeated 18-row groups at max three concurrent calls: 108 synthetic repeated rows per owner in 62.366/65.386 s, all structurally validated. This excludes map generation/CLI setup/browser auth and is not 108 distinct examples, a real monthly SLA or accuracy proof. Repeated proposals differed 1/108 Tamar, 5/108 Amit; batch size also changed ambiguous proposals. See docs/tasks/active/preview-bulk-diagnostic.md for preserved failures, commands, usage and limitations. No actual classifications or app behavior changed.


### Catalog category/subcategory proposals — 2026-12-08
The same trial response now includes classification: selected, clarify or unavailable. It selects a real visible subCategoryId from the owner's effective expense catalog; the server resolves categoryId and canonical names, mapping status and report routing. Selection is a proposal only; current transaction categories remain unchanged. No catalog/schema/account-law changes. Business purpose can be known while category needs a focused item question (e.g. KSP equipment versus client repair materials). Private choices use private catalog rows; if no compatible option exists the trial reports the gap rather than inventing a category. Mixed purpose requires clarification before a single category is selected.
The page shows the category path/explanation and uses the existing per-transaction answer input for either purpose or category questions. Missing accounting mapping stays a warning; annual/technical routing is displayed and never treated as proof of deductibility. Catalog revisions invalidate row results; profile-only activity maps remain independent. No deployment or real persistence included. Detailed evidence: docs/tasks/active/preview-category-proposals.md.


### Check-all uses real provider batches — 2026-12-08
The existing check-all button now calls /api/classification-preview/bulk rather than the legacy three-single-call /batch route. Each request carries at most54 rows, split server-side into up to three simultaneous model calls of at most18 rows each, including purpose and catalog category/subcategory. The list loads at most300 latest rows; larger/date-filtered monthly history is not implemented here. The UI sends subsequent waves only while authorized/current and no stop/error occurred; already-sent waves finish. Single-row clarification stays single-row. Results remain memory-only previews.
One shared profile/map/catalog per provider group; original per-row source quotations and catalog/private compatibility remain mandatory. Invalid row sets fail a group, invalid per-row decisions fail just those rows while retaining validated neighbors. No automatic retry or write. Access/snapshot checks and owner exclusivity apply through publication. Refresh data before using a screen loaded from an older version. See docs/tasks/active/preview-bulk-ui.md for live category-aware measurements, preserved initial failure, focused tests and limits.


## Business defaults for home and transport expenses

Single and batch classification, including approved-profile automation, treat identifiable home electricity, gas, internet, mobile and landline service, and municipal property tax as business expenses when the profile indicates work from home, including a hybrid workplace. Water follows this default only when the home business activity also depends on water, such as cooking or baking. Identifiable public transit, taxis, fuel, parking and tolls default to business without requiring a documented work trip. Concrete contrary evidence takes precedence. A home or mixed payment account alone does not override these defaults. The model still cites original evidence and selects an applicable business subcategory from the owner's existing catalog. These defaults classify purpose and leave accounting treatment to the catalog and existing transaction workflow.
