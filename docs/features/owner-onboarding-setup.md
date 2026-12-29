# Structured owner onboarding

Status: implementation candidate on `codex/onboarding-setup`. Elazar explicitly approved the two schema additions on 2026-12-02; they were applied and verified on `keepintax-dev` only. No main integration, push or production action was performed.

## Experience

`/agent/setup` opens the full-page owner experience through the single global host. The top progress indicator follows business introduction, banking and assignments, results and required mailbox connection. Registration business name/type are read-only. Existing `/agent/onboarding` conversations remain available; ordinary entry points use the new setup.

Five structured business answers are mandatory: activity, workplace, vehicle/main use, materials/details, and employees. Partial answers persist through the canonical profile memory service, including version checks, history and corrections. Existing facts that cannot be projected into a choice are preserved rather than silently overwritten. There is no parallel profile store. A separate explicit preview action can invoke the shared configured model for analysis; its derived facts are not committed or used by automation.

Banking and mailbox connections retain owner/business/initiating route context. Only safe local return paths are accepted. A callback message is presentation only: server state determines whether connection succeeded. Existing provider handlers remain responsible for callbacks, and bounded polling reconciles delayed data. Existing settings connections retain their original destinations. Mail initial import uses the existing bounded-date API.

Accounts use the existing Bill domain and permanent Source IDs. Names are suggested from business/owner/spouse data and confirmed by the user. Purpose is explicit business/home/mixed; legacy accounts default to unknown and names never imply purpose. Creation is scoped and retry-safe, editing checks duplicates, assignment checks ownership. Unassigned sources cannot enable automation and remain visible in exit warnings. Readiness and consent are server-enforced; source/account context is rechecked before classification writes.

An eligible owner without saved answers or completed introduction steps sees the original welcome page, even after opening the questionnaire and leaving it blank. Browser history does not determine progress. Returning owners see a summary for the resolved step in header order (business, banking, results, mail). The primary action reveals the already selected business, step and question group. Active provider returns open their destinations directly. The home-beta business hint selects the initial owned business without forcing a step. Explicit deferral is stored against the authenticated owner. Selecting “אמשיך אחר כך” saves partial answers before leaving. If the save fails, the form stays open. Deferral shows a dismissible reminder on subsequent visits. Without explicit deferral, an interrupted setup resumes from server-confirmed prerequisites and the first incomplete question group. Unsubmitted keystrokes are not guaranteed to survive a browser close. Provider callbacks and explicit entries take precedence over deferral. Identity changes clear drafts and prevent late responses from exposing another owner's state. The page waits for existing startup overlays; no side chat is rendered. Report ZIPs and tax planning remain outside this setup. The results card estimates potential deductions from saved expense classifications. For VAT-exempt businesses it estimates expenses deductible from income using the saved tax recognition shares. For VAT-registered businesses it estimates input VAT using the saved VAT recognition shares and the rate for each transaction year. The VAT estimate is shown before document verification.

## Approved development schema

[Migration](../../backend/scripts/migrations/2026-12-02_onboarding_setup.sql) adds `agent_onboarding_profiles.materials` (nullable TEXT) and `bill.usageType` (VARCHAR(16), default `unknown`). Both were absent before execution and both exact definitions were verified afterward on `keepintax-dev`. It is idempotent and is not appended to shared production cutover SQL. Production activation is outside the local approval. Do not start this candidate against an old schema.

## Verification and limits

The prepared DEV demo backend is now integrated into onboarding's normal connection
buttons through an authenticated provider-page host. The synthetic API validates
the pinned owner, fixture authority, generation and business on every action; its
display hint is not authorization. Ordinary owners keep their normal providers.
Both demo HTTP-stack journeys passed with real Firebase tokens, actual canonical
profile/account/source persistence, cancel/pending/failure/retry outcomes and
consent activation. Consent is disabled again after proof to avoid paid background
work. Authenticated browser checks now cover exempt bank cancel/reconnect and Gmail collection/return, and licensed bank pending/verify, Outlook collection/return, source reassignment persistence and consent activation. A select event timing defect discovered by the licensed walkthrough was fixed by submitting the emitted value; a regression test uses a stale form value.
Settings-host wiring and ordinary synthetic PDF preview remain separate gaps;
the settings-origin server enum was tested without claiming settings browser E2E.

See [task evidence](../tasks/active/onboarding-setup.md). Focused server tests and real Angular dialog rendering cover owner isolation, required/conditional answers, canonical persistence, assignments, callback-state separation, and responsive bounds. An authenticated DEV walkthrough verified the modal, conditional fields, two-business switching, incomplete-state warnings, named-account creation/editing and narrow layout. Duplicate masked sources show their explicit connection holder and source type. The empty temporary account was removed after reference checks. Fresh OAuth, actual reassignment and complete activation remain unverified with the existing-data user. The approved development migration passed initial and repeat execution. Fresh DEV demo fixtures are a separately scoped task.

## Connection-only onboarding and deferred collection — 2026-12-03

The connection step lists saved bank/card source identities and verified mailbox
state, with additional-connection labels for existing mail providers. It presents
an explicit banking notice/checkbox before opening the existing plan/card
enrollment route; no billing prerequisite is bypassed. The Feezback dashboard
callback detects an owner-bound safe onboarding return marker and opens setup
without the ordinary post-consent celebration/pull dialog. Other origins retain
their prior behavior. Provider verification/source discovery remains independent
of transaction import so users can assign sources before collecting transactions.

No manual mail import action is rendered inside the onboarding connections step.
The final explicit automation action starts collection through the existing bank
trigger and mailbox date-bounded import APIs. The summary discloses the server
date range. A root collection service tracks each source independently, preserves
progress in owner-scoped tab session storage, ignores stale bank run results,
and shows running/success/partial/failure/unconfirmed states after the modal
closes. Status-read failures never prove collection failure or success; polling
is bounded and users can explicitly check again. It does not introduce a new
server queue, provider contract or schema. Existing scheduled imports and already
running jobs are not canceled by onboarding.

The synthetic onboarding bank flow now creates/verifies source metadata without
transaction insertion. A separately owner/fixture/generation-gated collection
endpoint performs the existing idempotent import at the final action. Settings
origin demo behavior retains its original import contract.

The AI assistant on the dashboard is the sole reminder for deferred onboarding.
Agent settings retain manual setup access, including after completion.

## Source activity display — 2026-12-03

Onboarding shows source type/number without the connection-holder name. Permanent
source IDs still distinguish identical masked numbers internally. Connections
show all saved sources with active/inactive labels; assignment and unassigned
readiness include only active sources. The shared predicate requires the stored
owner banking flag and a matching owned source permission/resource pointer.
A failed transaction pull alone does not make a source inactive. This is saved
connection state, not a new live provider probe or entitlement bypass. Existing
historical sources and mappings are preserved.

## Optional business narrative and VAT cadence — 2026-12-03

At the end of the business questions, owners can add up to 2000 characters of
free business context or dictate through the existing AgentVoice/Soniox path.
Dictation reads the existing authenticated agent session and obtains the normal
short-lived dictation key; no new provider/scopes or permanent key in the browser.
The transcript is appended to the editable draft, never automatically submitted.
Microphone activity is canceled on owner change, dismissal and component teardown;
recording must end/cancel before saving or moving between businesses/steps.
Narrative is optional and uses a dated, replaceable field-null business fact in
the existing canonical onboarding memory, with a distinct setup-narrative prefix.
Read/correct/clear preserve history and unrelated narrative. Older clients omitting
the field preserve it. No new profile column or alternate storage was introduced.

Non-exempt businesses must provide monthly/bimonthly VAT reporting
cadence, prefilled from their registered Business.vatReportingType. EXEMPT and
EXEMPT_PARTNERSHIP hide it and server submissions are refused. Saving uses the
existing owner-scoped BusinessService update path, preserving its open-period
rebucketing and validation. The narrative remains optional. VAT cadence is an additional mandatory readiness
condition for non-exempt businesses; the five existing questions remain required. No database schema change is required.

## Required reporting cadence — 2026-12-03

Per Elazar's explicit follow-up, missing/NOT_REQUIRED VAT cadence blocks readiness
for non-exempt businesses. Setup missing fields and automation status share the
same check against the existing Business registration. Enabling owner-wide consent
rejects a missing cadence in any owned non-exempt business even if another is ready.
The classification profile also reads the registration through its manager, locks
it during final revalidation, and includes business type/cadence in its fingerprint.
Exempt businesses and exempt partnerships do not require it. Partial setup can
still be saved; free narrative and voice remain optional. No schema change.

## Custom answers for fixed business questions — 2026-12-05

Workplace, vehicle availability, primary vehicle use, materials purchasing and employees each offer an Other choice, opening a shared app-input-text control. Activity, material details and the optional narrative already accept free text. Registration identity and mandatory monthly/bimonthly reporting cadence retain their existing contracts.

Selected Other answers require nonblank details before understanding preview or automatic-classification readiness; partial profile saves remain allowed. Detail inputs are validated as strings up to 1500 characters server-side. Inactive detail drafts are ignored when a preset is selected; vehicle-use detail is inactive unless a vehicle is explicitly selected Yes.

The existing canonical text fields store the exact trimmed custom text with an Other prefix. Projection restores both choice and text for edits; corrections/history use the existing memory/version path. Preview sources use the same canonical projection so a workplace description such as home/client sites is not coerced to the preset office choice. No schema, model prompt, classification policy, account assignment or provider-connection changes.

## AI-only onboarding host — 2026-12-05

The global app shell mounts SetupHostComponent, which creates the onboarding component only when MyAgentService.context() confirms current-owner AI-module access. Missing/loading AI entitlement, sign-out and represented-client contexts do not instantiate onboarding or its timers/dialogs. Revoking AI destroys the component and runs its existing teardown; granting access can create it normally. This uses the existing AccessService/BillingState permission source, not the automation-enabled flag or an admin-role bypass. Existing AI route/settings guards and server AgentAiGuard remain in place.

## Dashboard reminder and saved position

While setup is closed, the owner setup host offers the reminder for explicit deferrals with a saved position or outstanding requirements. This includes choosing Later after verifying the mailbox but before Finish. Top navigation verifies the signed-in owner and displays the existing AI invitation on the dashboard at most once per owner login in the tab. Dismissing the invitation preserves the saved position. “שנמשיך?” opens /agent/setup directly. The home-beta shortcut uses the same resume decision as the AI invitation. With the introduction approved and no bank connected, the return screen offers banking even if there is no stored position.

“אמשיך אחר כך” sends the step and questionnaire section to the entry endpoint. The owner profile stores the verified business number, step and section under the reserved field_states key _setupResume in the same update as setup_deferred. No migration is required. For deferred owners the Continue button clears both markers after a confirmed server write. Refreshing the welcome screen retains the position. A blank questionnaire still displays the original welcome, then opens the saved section (including the collapsed state). A failed write leaves the welcome page open for retry. Removed businesses and older deferrals without a position fall back to the first unmet requirement. Active provider callbacks keep their original destination. A stored step cannot bypass missing prerequisites or authorize a connection.

## Confirmed understanding to persisted classification — 2026-12-08
The four steps are now: business introduction, banking/accounts/payment assignments, mailboxes, and recognized expense results. Development navigation remains unrestricted as explicitly requested; incomplete navigation does not satisfy write/consent/readiness gates.
Continue on a complete introduction saves its fixed/free-form answers, runs understanding and opens a review dialog. Ready output offers explicit confirmation and correction; clarification output offers its question and editable reply. Correction always re-runs analysis, never mutates model output locally. Confirmation verifies the signed owner/business/profile version, ready/no-dispute output and stores approved summary+supported facts through the existing proposal/fact commit. Accepted summaries cannot be forged by the client; source replies retained in signed continuation. Form changes invalidate approval. Explicit new approval requeues only older unresolved items without slim classifications. Existing schemas suffice; continuation remains short-lived/process-bound and requires re-analysis after expiry/restart.
Bank step includes actual connected source activity, default business/home management accounts named after the user, create/edit account and active-source assignment. Defaults are idempotent/owner-serialized, existing accounts preserved. The bank notice covers standing automatic classification. Authorize can precede connection, but actual work waits for verified banking/source, AI/banking modules, required answers/reporting and approval. Verified return plus assignment starts bank-only collection; mail connects on a separate step and returns there. Mail import starts at finish, queued behind an already-active bank collector without re-pulling a successful bank job. Explicit stop/close does not cancel committed import/worker work.
The durable existing automation worker now uses shared purpose/map/catalog batches for approved profiles, and persists per-transaction category/subcategory through the protected existing write pipeline. Decisions are ONE_TIME/SYSTEM with real catalog accounting law, not new merchant rules or expense/journal approvals. Existing rules are respected. Each job is bounded; later ticks reach remaining imported work rather than stopping at the first300. The results step shows only current recognized PNL business rows classified by SYSTEM, with no private/uncertain rows. Clarifications remain in My Agent settings. No estimated VAT amount is invented without supporting document evidence. No schema/env migration, production deployment or main integration included.
Live DEV acceptance and exact limits/evidence are in docs/tasks/active/onboarding-persisted-flow.md.

Live progress follow-up: spinner follows bank collection and pending eligible classification, stopping on completed/clarification/failed outcomes rather than treating waiting questions as active. All popup entries/actions poll results; current-owner table caches are invalidated and mounted dashboard/cashflow pages refresh when results change. No manual results button or top-right collection popup. Accepted unchanged profiles bypass new inference; corrections can be canceled locally. Default account behavior stays unchanged; redundant name chips removed. DEV exact-two-demo-only reset has inline confirmation, worker lock, protected-row refusal and atomic owner-scoped clearing with automation disabled until explicitly restarted.

Required supplemental questions (2026-12-08): paid business premises, business travel abroad, freelancers/subcontractors, imports and expenses deducted directly from receipts. Yes/no/other supported; nonblank detail for other. Store each in existing business facts with stable question-key prefix and validated choice/detail JSON, preserving source history and old-client omissions; no new schema. Full question text plus answer enters understanding. Changes invalidate previous approved profile through the existing fact-change path. API readiness and worker readiness enforce the same five answers, including legacy profiles. Home/workplace and paid premises remain separate facts.



## Explicit clarification corrections and narrative — 2026-12-09
Understanding emits evidence-backed questionnaire patches only for explicit clarification replies. The signed ready confirmation applies these patches and approved summary/facts in one canonical proposal/transaction with existing history and version checks; preview/cancel writes nothing. Preset and Other values use existing questionnaire projection; independent paid premises and workplace are not conflated. The existing post-accept reload shows saved answers. Original free narrative and unrelated answers are preserved. Summary prose now tells the business story in second person from supplied evidence, without requiring every negative answer in prose. The complete dry facts and their rendering are unchanged. No schema migration.

## Temporary onboarding rollout — 2026-12-09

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


## Immediate provider discovery updates — 2026-12-10

Successful `refreshUserSources` publishes an owner-scoped revision only after
discovery/source persistence finishes. The guarded self-owner setup API offers
an authenticated, cancellable 25-second long-poll. It responds immediately to a
new revision; idle expiry is not reported as a source change. Initial/reconnected
requests reconcile current state, including an event arriving before subscription.
The popup listens while open and merges sources/accounts without discarding
unsaved profile answers. Closing/destroying/changing owner cancels the request.
Provider-return feedback distinguishes waiting from verified connection state;
neither a browser return nor a notification proves a connection by itself.

Delivery is process-local: the webhook must reach the same backend instance as
the long-poll for immediate notification. Existing four-second state reconciliation
remains the fallback for replicas, lost events and transport failures. There is
no database migration, new transaction import, provider polling, or classification
write in this notification path. Local real-provider tests require an accessible
ngrok webhook target; without it, no event can be delivered to the local backend.
Onboarding sends Feezback a 47-character opaque webhook context within its
50-character limit. The server maps it to the current owner and attempt in
memory. A superseded or expired context cannot update another attempt. If the
server restarts, the existing manual permissions check still refreshes saved sources.
Onboarding callback URLs include only the return status and attempt identifier.
The server checks both callback URLs against Feezback's 128-character limit
before signing the consent request.

The banking launch keeps a 30-minute owner-bound browser record for the latest
attempt so a Feezback return in another tab can still open the setup bank step.
The dashboard checks the authenticated owner and exact attempt before entering
the waiting or failure state. An expired or unmatched onboarding callback
does not start the ordinary dashboard post-consent flow. Regular setup entry
does not read the pending browser record or show the banking spinner.
After storing a matching callback, the return handler notifies the existing
setup host in the same tab. A setup load already in flight uses that updated
connection state when it opens, and an open bank step shows the waiting state
without a reload or webhook. If the host starts later, it reads the saved
return state on entry.

After an exact onboarding attempt verifies and saves its sources, the backend
starts a bounded pull in the background. The window is the current Jerusalem
calendar month and the previous two months, frozen when the pull starts.
The classification button queues the existing worker against the eligible
transactions already saved in the window, including when the pull is pending,
partial, or its coverage is unavailable. The server returns incomplete coverage
as a warning and the button does not launch a second pull. An intentional Direct
card skip counts toward coverage for the same run, as does a successful source
with zero transactions. The existing worker still requires verified source
permissions, consent and the normal classification and write checks.

An explicit classification click keeps admitting model groups for that business
after the ordinary background worker's 120-second admission deadline. A group
still contains at most 18 transactions and the rolling pool still has three
slots. Writes run alongside model calls and the worker retains the existing
owner/advisory checks, bounded pages of eligible rows and drain safety limit.

Approving the business understanding prepares the activity map in the
background. The onboarding automation stores one validated map per owned
business profile and reloads it after restart. Reuse requires the same exact
profile hash, version and map format. Profile changes invalidate the saved
map. The optional table is installed separately and a cache failure falls
back to normal map preparation.

## Simplified banking setup — 2026-12-13

The banking step now shows a single connected-payment-method list with one shared
usage header and exclusive business/home checkboxes per source. The management-scope
question, named-account cards, account creation/edit dialog and assignment dropdowns
are removed from this popup. Inactive methods remain visible with disabled controls.
Purpose is resolved from persisted Bill.usageType, never account names. Explicit
choice reuses an owned account for the selected business/purpose, using the existing
idempotent defaults endpoint only if absent, then the existing source-ID assignment
endpoint. Existing mixed accounts and their other linked methods are not modified.
The pending choice rolls back on save failure; owner changes clear pending state.
Connection metadata refresh preserves unsaved business answers. No schema/backend
or classifier behavior changed; ordinary account management remains elsewhere.

## Initial classification dispatch and window

Candidate: codex/classification-start, based on d615067a. Explicit start schedules
the requested owner immediately using the existing dedicated-connection advisory
lock. Approved batches continue without interval gaps, stopping on no work, error,
20 batches or a 120-second admission deadline (an already admitted batch may finish
after the deadline). The 15-second dispatcher remains recovery; busy/foreign-lock
requests remain recoverable through persisted preferences. Legacy inference is unchanged.

Explicit onboarding classification uses the bank pull's requested dates. For a
normal pull these cover the current Jerusalem month and two previous months
through the request day, intersected with the billing import allowance.
The sync claim records this range and its run ID in user_sync_state.onboardingPull.
A partial result retains the range. Reusing a successful broader pull pins only
the requested subset after checking coverage and active sources. Login syncs
preserve the pin. New consent clears it and a newly claimed onboarding retry
replaces it. A legacy row without a pin uses the onboarding calendar at sync
start, narrowed by verified coverage when available. Demo and DEV experiment
runs retain their own calendars.

The server passes the readiness range to the explicit worker. Candidate reads
and model revalidation filter before LIMIT 300. The same inclusive date bounds
apply to rule and model writes, live decisions, saved results and counters.
Each business remains independently scoped. Ordinary automation and home
continuation still have access to eligible older transactions. A range does
not identify only newly inserted rows, and previous decisions remain intact.

Before upgrading an existing database, apply the standalone onboardingPull
ALTER in docs/redesign/cutover.sql once. Do not replay the historical file.

When a classification action starts/reuses an unfinished real bank pull, collection
polling wakes classification once on successful/partial completion, including the
DEV experiment. Failed pulls do not wake inference. Ordinary mail/settings collection
never enables this wake by itself. Reload/restart still uses persisted scheduler recovery.

## Approved-profile preparation (task4)

Explicit signed understanding acceptance starts best-effort map preparation without
waiting for another model response. The internal profile-only read requires current
owner/AI/business access and a persisted approval narrative; it does not read the
transaction cache or category catalog. The map uses the same owner/business/profile
version hash, validation and bounded15-minute memory cache as classification. An
edited/invalidated profile or revoked permission prevents stale map publication.
Duplicate warmups for one owner coalesce; automation waits for that owner's in-flight
warmup before acquiring its ordinary exclusive boundary. Failed warmup only loses
preparation; ordinary classification can build a current map later. Reload/restart
still loses memory-only prepared maps. No new public endpoint or client map input.

Approved batch preparation loads up to54 owned transaction entities in one repository
query and reuses rule reads only within that preparation for the same bill/merchant
pair. Per-write source/profile/catalog/rule/consent guards remain fresh and unchanged.
The bulk automation freshness callback now uses the internal owner/AI-scoped read,
so the DEV-only public preview gate cannot accidentally reject internal automation.
Public preview remains DEV-only. No prompt/model/schema/group-size changes.

## Persisted demo flow verification

A bounded explicit CLI now verifies existing registered DEV demo transactions via
real billing/domain/catalog/model/dispatcher/save services, without AppModule,
provider sync, seeds, schema updates or profile/account reset. Run from backend:
node scripts/verify-initial-classification-flow.cjs --inspect licensed
then --run licensed only when that inspection shows eligible pending fixture rows.
The runner requires exact synthetic identity and current entitlements, backs up
privately, holds the existing worker admission boundary, blocks expense/journal/
source/profile/schema writes and restores an originally-disabled automation setting
using an independent connection and consent-version CAS. Outputs stay git-ignored.

Task5 verified the service-level save path on7 remaining demo rows:5 persisted and
2 waiting, with previous classifications/questions and protected data unchanged.
Duplicate/repeated starts were idempotent. The preceding18-row attempt failed on
DB connection loss and another worker processed part of the sample; those outcomes
are retained separately, never presented as a single clean feature run. No browser
or18/54/all throughput claim is made by this acceptance runner.

## Active classification result polling — 2026-12-13

While classification/collection is active, the existing one-second poll reads saved results
along with the model labels that passed validation and are awaiting persistence.
The result list shows business, private, and clarification labels as responses
arrive. Each row opens its actions after its own commit. A saved clarification
uses the existing owner-scoped reply endpoint. Rejected writes clear the
temporary label and keep the existing failure counts. Model provenance is
recorded in the existing item metadata by the same guarded status update.
Older rows without that marker stay available in their existing views.
Pending labels are process-local; a poll served by a different instance can
show an item after its commit. No additional model calls or writes are issued.
Scheduled full setup/profile reconciliation is paused. Both fast
results and ordinary four-second idle reconciliation share an in-flight gate;
slow reads skip ticks rather than creating a backlog. After completion the
ordinary cadence resumes, respecting unsaved edits/visibility. Owner/business
result isolation, independent verified connection notifications and saved-only
cache/table updates remain unchanged. Stops/restarts invalidate old timer work
and clear both timers.

## Onboarding missing proposal diagnostics

Search for `ONBOARDING_CLASSIFICATION_NO_PROPOSAL` in the backend log. It records the internal transaction ID, processing stage, status, and a known reason when available. Provider HTTP status and safe incomplete-output details are recorded when present. The log excludes transaction contents, raw provider errors and model output. The customer-facing failure text and the classification behavior stay the same.

## Onboarding results card

Each business chart reserves distinct colours for its displayed categories.
Catalog icons have priority over custom tags when preferred colours collide.
The slice, percentage dot, group icon, transaction detail and animated ticket
share the resolved group colour. Allocation is independent of row order.

The owner-scoped result poll supplies the saved recognized-expense rows, up to
five imported examples awaiting classification, the imported count and the
window. The card shows up to five live examples. The total and category detail
use the same saved rows and count each transaction once at the full charge when
its existing recognition rule qualifies for income tax or VAT. The technical
catalog treatment excludes classified credit-card settlements and own-account
transfers. Existing ILS normalization is used when available. Unconverted
amounts are displayed separately by currency. The card presents preliminary
classification and performs no deduction or VAT calculations.

The category breakdown opens initially and reopens when classification finishes.
Card animations continue independently of the server progress indicator.
Business categories expand in place to five rows with
up to 20 additional rows per action. Saved private and clarification decisions
appear in their own read-only groups when available. Clarification replies
remain available in the agent settings. The mail step keeps its existing flow.

## Explicit onboarding analysis and deferred saving

Temporary model labels are used during analysis and saving. When saving finishes,
the server clears the temporary rows and returns only persisted results. A
successful reset also clears the temporary results and run state for that owner
and business. With no saved results after reset, the card displays its empty state.

The expense and deduction cards share the same recognized rows. During explicit classification, live results use the selected catalog rates. Saved results replace the live row by transaction ID.

While waiting for the first result, the screen shows the progress bar without placeholder transactions. Previously saved results remain visible during a new run.

The results step shows the number of imported outgoing transactions above the classification progress bar. For an explicit classification run, the bar counts only previously open transactions selected for that run in the active business. Each saved classification or actionable clarification advances the bar, including classifications saved by applying an existing rule. Previously classified transactions remain in the period summary. Successful analysis reaches 100% once all selected outcomes have been saved. Completed decisions appear in the category breakdown while writes are pending. At 100% the spinner stops and the progress bar can be dismissed. Background writes do not block mailbox navigation. During analysis the existing saved results remain visible, and recognized totals continue to use saved results. An incomplete analysis retains the partial-results status.

On return from banking with automation already enabled or a prior classification request, check current results for the selected business. Reuse saved results when there are imported outgoing transactions and no pending work. An active analysis or save continues without another dispatch. A failed refresh leaves the user on the banking step so they can retry. A completed historical analysis does not wait for a new rendering milestone. Bank import coverage is evaluated independently from classification progress.

Failed or missing model decisions and unavailable categories become clarification questions alongside business and private results. Existing authorization and transaction freshness checks still govern writes.

Explicit onboarding publishes validated model labels to the one-second result
poll as groups return. Its read-only card displays labeled results only. It
freezes the animation queue at server-confirmed completion with at most five
one-second cards including the active card. Later results go directly to the
breakdown. The green completion message appears when the queue drains, without
waiting for persistence. Failed or partial results keep their separate status.
The completion rendering milestone measures the visible result, independently
of the worker finish time.
The worker defers classification and outcome writes until all admitted groups
finish, including later pages of the existing 300-row batch window. Existing
write-time checks still run. Quota and activity-map operations retain their
existing behavior. Closing the dialog does not stop the backend worker.

The progress bar shows the percentage of run transactions with final analysis
decisions and hides when analysis completes. Saving continues in the background.
The shared catalog identifies ordinary mapped expense options that can retain
their category on a private transaction. An unanswered unavailable proposal gets
one automatic retry. If a suitable category still cannot be selected, the
transaction joins the clarification questions.
Progress is local to the worker instance. If the poll reaches another instance
or the worker restarts, it can fall back to the saved results and legacy
progress. Logs distinguish first model label rendered, analysis finished,
saving started, completion rendered and worker finished. No migrations are
required.

### Recurring charges during explicit onboarding

When eligible debits in the same analysis window match on account, merchant, exact nonempty description, exact amount across two calendar months, onboarding sends one representative with the observed months when available. A selected business category lets matching rows share that decision. If the second month first appears on a later page, the run can reuse the earlier selected decision once the second month confirms the pattern. Other model outcomes leave the remaining rows eligible for individual analysis. Unmatched charges keep their individual classification path.

The guarded save creates a constrained SYSTEM rule with the representative transaction, then attaches validated matches to the rule. If rule creation fails, sibling rows remain pending. Rules continue to apply through the ordinary transaction matcher. Onboarding generates debit rules using the existing description and amount constraints.

## Two businesses in one setup

For owners with multiple numbered businesses, setup orders the designated PRIMARY
first, falling back to registration order. Explicit provider returns retain their
business. An automatic resume opens the first unfinished profile before later steps.
Starting the introduction from home or going back from banking starts at the
primary business. Continuing from the first profile always opens the second,
including when it was already approved. Unchanged approved answers are reused. Each confirmation loads the next business's own answers,
resets the section and validation state, and names both businesses. Banking
requires all introductions. A single business retains the existing flow.

Banking is shared. Active business and mixed sources require one owned business.
Private sources keep the existing home mapping. In multi-business setup, an
unknown usage or an invalid business mapping requires reassignment before
classification. The results step requests all owned business results together and
keeps the last complete snapshot on failure. Each business gets a pair of cards
and a category breakdown with its own pie. Exempt businesses use tax percentages,
others use VAT percentages and the transaction year's VAT rate. The transaction
feed, progress, private and clarification groups combine the businesses. The explicit analysis targets the current business.
Existing owner-wide background scans cover the other approved profiles.

Before connecting Gmail or Outlook the user chooses an owned business. That
selection also targets direct Drive uploads. It is cleared on re-entry, including
after provider return, and does not change the introduction form. One verified Gmail or Outlook mailbox is required per owner, including for owners with multiple businesses. The target for a new mailbox must still be selected explicitly.


## Entry decisions and required mail — 2026-12-23

While the global host checks the owner, the workspace and navigation are hidden. The router may mount the home component in the background. The existing startup modal and provider callback rules still apply. After the business introduction is complete, ordinary setup entry without a saved position opens the payment methods step, including for an existing banking connection. The owner selects Start classification to continue to results and then mail. A return to payment methods or results checks saved classification before deciding whether to continue directly to mail. Saved introduction and mail positions and provider callbacks retain their resume rules. The final action checks the owner’s mailbox again before starting the import. A disconnected account, pending disconnect or unverified demo connection cannot complete setup. Connecting mail is required to finish setup, not to use independent banking functions.

After saving partial answers, the guarded POST /api/agent-setup/entry accepts a businessNumber and action later or resume. Only the owner’s personal profile invitation changes to setup_deferred. The legacy invitation API reports deferred. Profile writes preserve this marker, manual resumption clears it, and full reset removes it. The existing invitation column is used without a migration. The old browser-only later flag cannot override the account decision. A new deferral is required to save a previous browser-only choice on the server.

## Shared home and mixed accounts (2026-12-23)

Setup now prepares all owned businesses in one transaction under the same user lock
as payment assignments. A single business gets three defaults. Two businesses get
five. Each business has a bill named for the business and a separate
`חשבון מעורב <business>`. One `הבית של <first name>` serves the owner. A new home
uses the primary business as its required storage key. An existing owned home can
keep its original key. The client submits that bill's actual business number.
For owners with multiple businesses, selecting business or mixed opens a business
picker directly below the usage buttons, aligned with their left edge. On narrow
screens it spans the button row. Choosing a business immediately submits the assignment. The saved business
label opens the picker again for editing.

The read endpoint reports accountsNeedSetup without writing. Preparing defaults
on entry or resume reuses typed bills, normalizes their names and consolidates
duplicates by purpose and business (home by owner). A name collision adds the
business number for disambiguation. Unknown-purpose bills are preserved separately
and cannot be inferred from their names. Linked active sources with unknown usage
require an explicit choice. No global data repair runs at deployment.

Consolidation moves source links, cache and slim bill references before deleting
redundant bills. Already classified, locked or confirmed transactions keep their
business attribution. Rules scoped to a bill could otherwise apply to new sources,
so any rules on a duplicate group stop preparation with a conflict and rollback.
No schema change or change to classification rules.

### Transaction readiness on the payment methods step

The data-ready webhook starts the existing onboarding prefetch after verifying
the linked sources. The payment methods step reads persisted readiness every
500 ms with one request in flight. Account purpose selection stays available
while the bottom action row shows progress. On this step the row has no
divider, and Back uses an outlined arrow aligned with Start classification.
Bottom spacing is 24px on desktop and 18px on mobile, plus the safe area.
Start classification is enabled after a
terminal successful or partial pull with outgoing bank transactions in the
classification window. A terminal partial pull shows a muted warning. An empty
or failed pull keeps classification disabled. The start endpoint applies the
same readiness check before dispatch. Synthetic webinar and DEV experiment
collection retain their existing flows.


## Introduction corrections, return and upgrade — 2026-12-25

The owner can save the introduction before obtaining AI access. Active trials
use the existing full entitlement. Without AI, Next validates and saves the
form before showing the plan chooser. Opening /billing/plans first saves the
owner cursor. Returning after an upgrade restores the answers for review and
signed approval. No AI or bank operation is granted by the client.

Licensed businesses, limited companies and authorized partnerships require
monthly or bimonthly VAT cadence. Exempt individuals have no cadence field.
Exempt partnerships show the registration's fixed not-required status.

After a ready clarification the server projects the validated correction
against current version-bound answers. The form reflects that draft on Back.
Accept revalidates the signed corrections and commits them with the summary.
The narrative is independent. Preview itself does not save changes.
The shared review shows pendingNotes below the business summary. Confirmation
also saves the original clarification text in the selected business’s notes,
regardless of whether it changes a questionnaire answer. Settings notes and
replies use the same signed draft and atomic profile commit.

For ordinary banking returns outside provider callbacks, a connected, enabled
owner with approved introductions and assigned sources can skip to mail when a
fresh successful bank pull has outgoing transactions and all businesses have
complete persisted results. A pending, failed, incomplete or still-saving run
cannot qualify. The check never dispatches classification. Provider callbacks,
saved introduction and mail positions retain precedence.

### Deleted sources and partial imports

Apply `backend/scripts/migrations/2026-12-27_source_provider_deleted_at.sql` before
deploying this version. Discovery ignores explicitly deleted resources on insert
and marks an existing matching source so it is omitted from payment assignment,
Open Banking lists and operational pulls. This marker preserves the source ID
and existing transactions. A pending consent delays absence-based reconciliation
but does not delay an explicit deletion. The next provider refresh applies the
marker to existing records.

A completed import can enable classification from its successful sources while
another connection is pending or a different source failed. Missing assignment
for an active source still blocks classification. The assignment screen shows
these conditions separately and offers a manual retry for failed pulls.
