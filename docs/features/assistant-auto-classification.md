# Automatic transaction classification

Implemented on `codex/auto-classification`, based on completed onboarding
`a6471735` (on top of `new-ai-assistant` `c0a37b21`). No main integration, push or production deployment was performed. After
separate explicit approval on 19 November 2026, the standalone schema was applied
and verified on `keepintax-dev` only; worker flags and user consent remain unchanged.

## First start prerequisite (27 December 2026)

Bank verification still triggers transaction prefetch. Before the first accepted
**התחל סיווג** action, imports retain existing decisions and cache new transactions
without applying saved rules. This applies to all owners, including people with
legacy rules and no access to the onboarding button. Manual classification and
explicit manual rule edits remain available.

The sole record of a first click is the owner-wide
`agent_auto_preferences.classification_started BOOLEAN NOT NULL DEFAULT FALSE`.
Only the authenticated owner's accepted onboarding/start request with a
`classificationRunId` (UUID v4) sets it true, transactionally with queueing.
Settings, agent requests, retries, bank callbacks and scheduled scans cannot
set it. The existing eligibility checks remain required
for the worker. No audit lookup, timestamp, local cache or elapsed banking
attempt grants permission.

Setting this flag back to false blocks further automatic classification across
all businesses and instances until another Start click. The worker checks it
again under lock before writes. Import rechecks under lock before applying
matched rules and saves unclassified rows if the permission was reset.
An already submitted model request can finish, but its result cannot be saved
while the flag is false. Existing saved decisions remain intact.

For existing installations apply
`backend/scripts/migrations/2026-12-27_classification_started.sql` once before
deploying the backend, under the usual database approval process. New installations
using the updated base schema already have the column. The schema checker verifies
the type, nullability and default. No automatic backfill. Existing owners must
press the button once after rollout. Drain old workers before relying on the gate.

## Behavior

As of 28 December, the owner needs AI and open banking access, an active
bank connection, an approved business profile and valid source assignments.
The separate user opt-in and the return dialog have been retired. A delegate
or impersonator cannot start classification for the owner. Each item requires
a verified source, an owned bill and the correct business. Bank access still
requires its own consent. The first-start receipt described above is unchanged.

Unknown and skipped onboarding answers do not authorize automation.
Explicit not-applicable answers use onboarding's allowed answer state.

Background runs classify outgoing, unclassified, unconfirmed, unlocked
transactions only. Eligible recurring purchases use existing merchant/account
matching, precedence and catalog accounting values. The worker preserves existing
rules and manual decisions. It never approves expenses, changes accounting law
or writes journals.

### Supplier clarification replies

One shared reply covers all listed transactions by default. A separate reply
belongs to its transaction ID. Folding the editor preserves it, while canceling
the separation returns that row to the shared reply. A passive count remains
visible while split. At least one row stays shared. Incomplete splits can be
saved and resumed, but cannot be submitted.

The draft endpoint accepts optional `oneTime`, `pick` (id, category, name)
and `separate` (id, draft, optional pick) fields. They live in the existing
private continuation JSON and participate in optimistic concurrency. Submission
checks current group membership and the effective business catalog, then queues
the exact reply and rule scope for each row. Splitting forces all rows to
one-time even if the client omits the checkbox. Clearing the last split restores
the user's checkbox preference. Ordinary unsplit answers can use the recurring
rule path. Older queued replies without an explicit scope keep their prior
batch behavior. Demo, debit, dismissal and uncertainty safeguards still apply.

The standard expense drawer saves one new subcategory in the current business,
under a new or existing category. The category is saved immediately and remains
available independently of draft submission or rule scope. Hebrew creation
requests in typed or transcribed text can prefill the drawer using local phrase
matching. The user reviews the name and accounting settings before creation.
An explicit selection is checked against the effective catalog again at write
time. A missing accounting mapping blocks submission until resolved or removed.
No migration or provider schema change is required.

Existing matching rules run before model analysis. Legacy rules without a
subcategory ID resolve their exact effective category/subcategory names.
An existing rule attributed to another business becomes a clarification.
New rules are applied to historical eligible transactions in subsequent
bounded worker pages, including dates older than one year; the existing
manual/chat rule-backfill range and behavior remain unchanged.

The model assesses purchase identity, business/private purpose, exact purpose
evidence, suitability of a permanent rule and uncertainties separately.
The server refuses a proposed write unless the evidence is an exact quote
from supplied profile/answer/note data, purpose matches the category's private
flag, permanent scope is supported and no uncertainty is declared. This is a
conservative evidence boundary, not a claim that a language model is infallible.
Any ambiguity leaves a durable question instead of a classification.

Replies are saved to the specific question and queue another analysis; they
are not chat-card approvals. Opening the chat from a question creates a draft
with the business and transaction details, never sends or approves it.

## Load, recovery and concurrency

- After a Feezback batch with unmatched rows commits and releases the owner
  lock, the importing process immediately queues the owner for a background
  scan. Repeated queued requests coalesce. Cache reads and restored-only batches
  do not trigger it. Sync does not wait for inference. A 15-second poll recovers
  missed notifications, lock contention, restarts and later account assignments.
- Onboarding fetches the current Jerusalem month and two preceding months
  within the subscription entitlement. Its summary stays in that window.
  Approved classification and follow-up answers cover all eligible imported
  dates, including older cached rows. The isolated DEV timing run retains its bounds.
- `agent_auto_preferences` persists first start, schedule version, keyset cursor and next
  turn. `agent_auto_items` persists outcomes, questions, replies and retries.
- One dedicated MySQL advisory lock globally serializes workers across backend
  instances; the local busy flag also prevents overlapping timers.
- Approved profiles use batches of up to 300 rows with groups of up to 18.
  Each legacy turn handles at most 10 eligible rows and at most 3 sequential model
  calls for one user, then rotates by next-scan time. Existing rules avoid model
  calls. No `OFFSET`, whole-history array or bulk rule backfill is used.
- No arbitrary history cutoff. After reaching the end the durable cursor wraps
  to discover newly linked or newly eligible rows. New bank cache rows are
  discovered automatically. There is currently no estimate of completion time.
- Requests have a 30-second timeout, 1,200-token output cap and 80,000-character
  complete-input cap. Unusable inputs and terminal technical errors stay unclassified.
- An invalid model response gets one retry before the owner has answered.
  Keep valid decisions and real clarification questions from the first attempt.
  If the repeated response is invalid, close the automation item without a question.
- After an owner answer, an unresolved decision closes the automation item as
  `resolved` with `clarificationKind=unclassified`. This closes only the question.
  It creates no classification or rule. The transaction stays in טרם סווג.
  The owner can classify it there. No further question, review link, inbox
  notice or profile-triggered retry is generated. Legacy `manual` items stay
  hidden without rewriting the saved answers.
- Before writing, user/cache/slim locks, schedule version, current banking/module
  access, onboarding versions, owned source/bill, catalog and merchant rules
  are checked again. Profile and rule rows are locked during final validation.
- Item outcome, rule, slim and cache updates commit or roll back together.
  A repeated worker cannot create a duplicate classification or rule.
- Owner opt-out serializes with classification and blocks subsequent writes.
  It preserves existing classifications/rules, which continue to behave as
  ordinary application rules; the UI explains their permanent scope.
- Nightly cache cleanup retains unclassified outgoing rows for owners who have started classification
  so a large backlog or unanswered question is not erased before processing.
  Verified banking disconnection cleanup retains its existing behavior.

## Settings, home and cutover (28 December 2026)

Open `/settings?section=agent` to see the approved AI summary, the business
questionnaire and the details added for that business. Review changes through
the existing signed understanding flow. The summary itself is read-only.
Search recent conversations by title or message. A conversation's recorded
business filters the list but never grants tool access. With multiple businesses,
unassigned conversations have a separate view. Opening a chat uses the assistant.
There is no classification bell, read/unread UI or second consent prompt.

Home sends the displayed inclusive transaction dates as range=YYYY-MM-DD/YYYY-MM-DD
for continuation summaries, details, drafts and submission. Filtering
precedes merchant grouping and applies again when locking selected transactions.
Changing period recreates the card. The business-wide guard against concurrent
submissions remains in force. Older clients without a range retain business scope.

For a work-from-home profile, identified home bills default to that home unless
evidence identifies a different property. An arnona answer needs no further
address confirmation. The existing expense-specific rules still apply.
Identified vehicle insurance follows the transport default and uses the supplied
vehicle insurance category. An ambiguous insurance charge warrants a policy-type
question before inferring private use or a missing category.

Home shows actionable clarification questions and progress while answers are
being checked. Terminal failures and missing catalog matches without an actionable
question close as unclassified. No financial classification is written. They remain
in טרם סווג for manual editing. Existing manual, technical and failed items are
excluded without a migration. The manual review link, failure counts and
POST continuation/retry are retired. The individual notification lookup still
supports old assistant links. The list, reply, read, dismiss and consent routes
are retired. Deploy the frontend and APIs together.

Before switching workers, drain old writers, back up agent_auto_preferences,
verify the 27 December first-start migration, then run
[the one-time schedule migration](../../backend/scripts/migrations/2026-12-28_classification_schedule.sql)
once and stop on any SQL error. Accounts with a previous explicit disable lose
their start receipt and require a new start. Check that no such receipt remains
before new workers run. Keep old columns dormant for this staged deployment.
Do not replay after rollout. To roll back, drain new writers and reconcile
receipts against the backup and any starts since cutover before restoring
the earlier workers.

## Source provenance

Rules store nullable `createdBySource` and `updatedBySource`; slim/cache store
nullable `classificationSource` (`USER` or `SYSTEM`). User edits preserve the
original creator and set the latest editor. Imports and cache rebuilds carry
the rule/slim source. A human's one-time selection is USER. A user-created rule
automatically matched by the normal pipeline retains USER as its decision
source. NULL means there is no reliable historical origin; no backfill guesses.

## Schema and activation

Review [standalone SQL](../../backend/scripts/migrations/2026-11-19_auto_classification.sql).
It adds two new tables and four nullable provenance columns across three
existing tables. The cumulative cutover file also records this SQL; **do not
run that historic cumulative file to activate this feature**.

The schema must be applied BEFORE running this backend revision, because normal TypeORM reads now include provenance columns.
No production schema was applied. The shared-development schema was applied
only after implementation and separate explicit approval on 19 November 2026;
see the task evidence for the metadata checks.
The onboarding schema must already exist. The guarded tool refuses other database
names, checks the actual selected database, allowlists every statement and
validates existing columns rather than blindly recreating them.

After separate approval for the named development target, from the repository:

```powershell
node backend/scripts/auto-classification-schema.cjs --database=keepintax-dev --check
node backend/scripts/auto-classification-schema.cjs --database=keepintax-dev --apply
```

After schema verification, configure the existing `OPENAI_API_KEY`.
There are no onboarding or automatic-classification deployment switches: the first start
controls processing, alongside the existing eligibility checks.
Legacy AGENT_ONBOARDING_ENABLED and AGENT_AUTO_CLASSIFICATION_ENABLED values are ignored. The classifier and primary agent resolve `AGENT_MODEL` at runtime through `getAgentModelId` from
`backend/src/agent-harness/agent-model.config.ts`, currently `gpt-6-luna`.
Classification uses bounded structured Responses API output with low reasoning.
The old independent `AGENT_AUTO_CLASSIFICATION_MODEL` override is ignored. Never commit environment files.
Use distinct feature ports (frontend 4316/backend 3016), preserve deployment PORT,
and keep `DISABLE_SYNCHRONIZE=true` and `SKIP_BOOT_SEED=true` in local backend
launch settings. Do not boot against the primary checkout's DB with synchronize.

## Verification

See [task evidence](../tasks/active/assistant-auto-classification.md) for exact
commands, revisions, results, failed diagnostic snapshots and limitations.
MySQL tests accept only an explicit local `auto_classification_test` URL and
never load a real application database or run the app bootstrap. Model diagnostics
send only five synthetic examples, with store:false. Their initial failed fuel
case was retained and caused the separate purpose/evidence/uncertainty contract.

Real Firebase browser login, a real bank redirect and shared-dev activation are
manual deployment checks; synthetic tests do not claim to have performed them.

## Private classification diagnostics in local development

Set both `CLASSIFICATION_DIAGNOSTIC_OWNER` (Firebase UID) and
`CLASSIFICATION_DIAGNOSTIC_BUSINESS` (business number) in the backend's ignored
local environment before restarting the development backend. The diagnostic
sink requires `DB_DATABASE=keepintax-dev` and a local non-production process.
Use the normal authorized classification flow. Use fresh examples for diagnostics.
Historical technical outcomes remain excluded from the clarification queue.

Read `Keepintax/logs/classification-private-dev/YYYY-MM-DD.jsonl` under
`LOCALAPPDATA` on Windows, or under `~/.local/state` otherwise. Use `runId`,
`group`, and transaction IDs to correlate the provider request and response,
recurring-group expansion, validation, and write results. The file may contain
financial data, onboarding evidence and full model output. Keep it private and
remove the two settings and local trace files when the investigation is done.
The existing routine logs stay separate.

## Activity on the expense card and across routes

The owner shell observes GET /transactions/automation-activity with a private,
uncached, read-only request. It also listens for sync status and single-source
retry responses. A running task is checked every three seconds and idle tabs
every fifteen seconds. A hidden tab suspends requests. Changing owner or
entering a delegated context tears down the subscription. No poll starts a
bank pull, model call, or matching run.

The current business has one expandable notice inside the home expense card.
The same service supplies a dismissible floating notice on other workspace
routes, outside the flex layout. Setup, billing, and open chat suppress the
bubble. Existing mail-only and webinar home states remain available.
Questions open the existing continuation dialog for the selected business.
Results expire after six seconds in the UI. Open questions remain actionable.
A document without a matching payment is waiting, with no active spinner.
The next transaction import retries the existing pending-document matcher.
The matching activity covers all intake channels that reach that matcher.
It reports saved pairs, without inferring the channel or expense approval.

### Storage and rollout

Apply only the two new CREATE TABLE statements for automation_seen and
automation_activity in docs/redesign/cutover.sql through the normal reviewed
schema process before enabling this backend. Neither table is created on
startup. Missing activity storage emits a rate-limited warning and omits
updates without blocking transaction or document writes.

The first imported batch per owner/business seeds a baseline. Later imports
deduplicate a SHA-256 fingerprint of the owner, business and stable external
transaction identifier, including across nightly cache removal. Existing
slim decisions are excluded. The baseline and fingerprints survive cleanup.
A changed provider identifier without an existing slim link can appear new.
Activity records contain counts and scope only. The API reads up to 200 recent
rows, hides unfinished work after five minutes and completed work after 90
seconds. Daily cleanup removes activity records older than a day. Business
ownership, banking permission and module entitlements are checked server-side.
No new financial, tax, document matching or confirmation decisions are made
by this display path.
