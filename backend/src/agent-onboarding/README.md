# Shared agent profile and onboarding interface

## Structured owner setup

The owner modal at `/agent/setup` uses `SetupController` and the canonical
memory/version/history APIs below. It has no separate AI engine. Its five
required business answers include `materials`; missing conditional details
block automatic classification. An explicit read-only understanding preview is now available after the fixed questions: it uses the configured model/quota and existing optional cost tracking, signed owner/business/version-bound continuations (15-minute TTL, up to two answered clarification rounds), and structured disputed facts. It never commits model facts or changes classification readiness. Continuations are process-local and require a fresh check after server restart. Existing conversational routes remain for
stored history. See [owner setup contract](../../../docs/features/owner-onboarding-setup.md)
for named accounts, source ownership, connection returns and pending schema approval.

## Editing the selected business in My Agent

The owner setup read returns the selected business's `answers`, `version`,
`approvedSummary` and ordered `businessNotes`. The displayed summary is the
opening line of the stored approval. New approvals normalize line breaks in
the model's summary before appending the supporting facts.

For an edit, send the complete answers and `businessNotes` array to
`POST /api/agent-setup/understanding` with the business number and version.
The list accepts up to 10 entries of 1,500 characters each, capped at 2,000
characters in JSON. An empty array clears existing notes on confirmation.
The server submits notes as narrative sources to the existing model.
Clarification requests carry only the signed continuation, scope, version
and reply. Preview and cancellation leave the stored profile intact.

The response includes pendingNotes separately from the business-only model
output. The owner sees new or edited notes and clarification replies below
the summary before confirmation, both in settings and in setup. Each new
reply is prepended once, with surrounding whitespace trimmed. The signed
sources determine the approved notes even when the model omits them.
The server checks the combined size before model work and never truncates
notes. Previously saved notes remain editable under the selected business.
This is a per-business memory, including when the note has personal content.

Only the authenticated owner's confirmation at
`POST /api/agent-setup/understanding/accept` commits the signed draft.
The same versioned proposal updates this business's questionnaire, active
notes and approved summary together. Replacing a note removes the previous
text from active memory and retains history under the existing correction
policy. Edits never change the personal profile or banking configuration.

## Legacy conversational interface

KeepInTax has one agent system. `/agent/onboarding` is an interface-specific
policy of `createAppAgent`, not a second assistant, model client or conversation
engine. The ordinary chat uses the same profile tools without proactively
asking onboarding questions. The dedicated onboarding interface is admin-only,
launched from the admin console tab "היכרות עם הסוכן". The normal app shell has
no onboarding menu link or automatic invitation. `/dev/agent/onboarding` redirects
to the same admin-guarded canonical route.

## Conversation and tracing

Both Angular interfaces use `createDevAgentChat` and the template's
`POST /api/agent/chat`, stored `agent_chat_*` messages, streaming/resumption,
tool loop, write serialization, approval rules, retry behavior and stop hooks.
Onboarding restricts active tools and the server approval gate to shared profile
reads/writes and conversation-result reads. Business/profile source is checked
again in each tool. The existing template Langfuse integration traces the same
agent model/tool calls, inputs and outputs to the configured local Langfuse.
There is no separate extractor, responder, summarizer or tracing exporter.

The UI explicitly chooses an owned business. For a new onboarding conversation,
the backend verifies the real actor's own AI subscription module and owner access, and writes `data-onboardingContext` to stored
history. Future turns restore this binding, even when the client omits the mode.
Changing a conversation's interface or bound business is rejected. The shared chat
endpoint rechecks AI authorization on every onboarding turn, including stored
mode restoration; profile HTTP endpoints use Firebase plus OnboardingAiGuard. This never
uses the application's hidden business header. Incoming user parts cannot write
the server marker. Delegates/admin impersonation cannot read or edit the owner's
personal profile. Ordinary accounting tools retain their existing permissions.

Users tell their story freely and can request guidance in text. The same model
interprets short answers from the actual transcript. It asks missing basic fields
one at a time, accepts unknown/deferral, and answers profile-recall questions.
There are no preset field-answer buttons or separate guided-question controller. A skip control sends ordinary text referring to the actual last question. Enter sends,
Shift+Enter inserts a newline. Finishing sends an ordinary request in the same
conversation; its answer becomes the narrative summary. The UI keeps grouped
basic fields and the existing system buttons/dialogs. It does not recap after
every message. Historical pre-migration sources remain audit data, while new
chat messages are stored in the template conversation tables.

## Canonical memory

The Nest service is a deterministic, owner-scoped store exposed through a typed
`UserProfileMemory` port. `readUserProfile` returns compact current facts, basic
fields, missing fields and versions; includeHistory=true explicitly retrieves dated history. `updateUserProfile` supplies structured
focused mutations. Free narrative facts use `field=null`; no new DB column is
needed. The ten basic fields are preferred name, employment, business
activity/stage/registration, workplace, vehicle, employees, partners and
international work. Needs and goals are optional narrative/flexible facts
(field=null), never a missing basic field or a required onboarding question.
The retired current_need column and historical tool key remain for compatibility;
old facts are exposed as flexible memories, and erasure still clears the column.
The retired field requires no migration. Approved summaries require the additive migration below.

Personal facts use the owner's empty scope key; business facts use its business
number. The original five InnoDB tables are retained, with one new document table:

- `agent_onboarding_profiles`: current basic fields/state, MEDIUMTEXT story, version.
- `agent_onboarding_facts`: flexible facts, provenance, reporting time, validity,
  date precision, replacement/correction links.
- `agent_onboarding_proposals`: validated mutations, base versions and retry receipt.
- `agent_onboarding_changes`: source audit and change receipt, not a chat engine.
- `agent_onboarding_story_versions`: historical projections.
- `agent_onboarding_summaries`: append-only approved documents and their profile versions.

The migration SQL remains `backend/scripts/migrations/2026-11-19_agent_onboarding.sql`.
Apply `backend/scripts/migrations/2026-12-01_profile_memory_summaries.sql` before deploying this version. It creates the summary table and idempotently backfills old approvals; existing data is retained. The guarded `apply-agent-onboarding-schema.cjs` runner applies both files.
The initial registration can still be seeded from application data with its own
provenance; profile edits never change accounting entities or tax reports.

`prepareChanges` validates exact evidence against the CURRENT server-provided user
message, scope, replacement IDs, dates and versions. The model cannot supply an
alternative source message. A transition preserves the old period; correction
marks it erroneous. Registration/workplace transitions without an effective date
are rejected for clarification. Month precision is kept; a day is never invented.
Concurrent home/office work is represented by all continuing workplace modes.

`commit` locks owner profiles and the proposal in deterministic order and writes
facts, current fields, story/history and receipt in one transaction. The template's
conversation/tool-call UUID is the operation id: retrying the same operation is
idempotent before checking a now-stale version. A different stale operation fails;
the agent rereads and reevaluates it. The proposal expires after 30 minutes.
No AI call occurs inside the transaction.

Explicit forgetting removes a fact's field/replacement history, redacts profile
source audits and drops affected story snapshots, preserving unrelated facts.
It does not assert the opposite. Forget-all clears profile memory across the
owner's businesses and retains only a content-free receipt. Accounting records,
template chat transcripts and backups are not deleted by either operation.
The fresh profile is authoritative over obsolete transcript/context references.

Legacy business facts in `agent_memories` remain stored but are excluded from automatic model context; new `business_fact` saves/updates there
fail with `AGENT_PROFILE_REQUIRED`; business facts use the canonical profile.
Response preferences still use the template's preference-memory tools. No existing
legacy memory is silently migrated or deleted.

## Checks and operation

There is no environment activation switch; owner/Admin checks remain. Existing Firebase,
OpenAI, MySQL and template Langfuse configuration is reused. No standalone
`LANGFUSE_ONBOARDING_ENABLED` switch is used. Feature ports are assigned independently in ignored local configuration; this migration does not start servers.

- Agent package: `npm run typecheck`, `npm run check`, `npm test`, `npm run build`.
- Nest: focused onboarding domain/store tests and `npm run build`.
- Approved synthetic dev persistence: `node scripts/run-onboarding-dev-tests.cjs
  --database=keepintax-dev --persistence-only` from backend. No HTTP listener.
- Angular: onboarding/shared-chat ChromeHeadless tests using
  `tsconfig.onboarding-spec.json`, then the production build.

The old extractor/tracer tests, standalone model smoke scripts and dedicated
propose/summary HTTP pipeline are removed. Regressions now cover the shared
agent policy/tool contracts, template harness, scoped persistence and UI transport.
Authenticated manual visual verification requires the user to start the servers.


## Chat feedback and recovery (2026-11-21)

The thinking indicator is a live assistant bubble inside the scrollable chat,
covering submitted/streaming states, with a reduced-motion-safe pulse. New messages
and status changes scroll it into view. Summary generation uses its own label.
Late callbacks after component destruction are ignored. The shared transport passes
SDK isError/isAbort/isDisconnect flags to consumers; onboarding never treats these
as successful summary completion. Profile refresh blocks competing sends briefly,
retains a completed answer on failure, and discards stale business/generation reads.
Credential-free client warning names identify chat transport versus profile-refresh
failure. These do not prove the cause of an unrecorded historical browser error.

Admin entry does not grant access to another owner's personal profile: the existing
self-service/delegation/impersonation restrictions remain. Ordinary agent profile
memory stays shared; this access restriction applies to the dedicated onboarding
surface and its HTTP management endpoints.

## Automation integration

Automatic classification keeps the authenticated /agent/chat entry. The dedicated
/agent/onboarding surface and its profile HTTP endpoints retain the onboarding
branch's Admin authorization. Settings links include the owned business number.
Completion requires known nonempty FIELDS values or explicit not_applicable;
unknown/skipped remain valid memory but block unattended classification. The
worker reads current versions and locks them again before classification writes.

## Compact model memory (2026-12-01)

Canonical reads omit transcript/audit/approved-summary queries. The model receives
one fresh allowlisted profile, independent of persisted settings context. Historical
profile snapshots and successful tool payloads are compacted before history folding;
stored transcripts remain intact. Tool writes return compact receipts. Explicit
history reads preserve dates, corrections and replacement history on demand.

Guidance, recall, greetings and completion requests do not constitute new facts.
Mixed messages can still save volunteered facts and answer the question. Empty
share/defer mutations are rejected. Only changed person/business scopes advance
versions; lock ordering, exact current-message evidence and idempotency remain.

Approved summaries do not mutate canonical facts or versions. Reopening retains
the last approved text and marks it stale when either source version has changed.
Forgetting facts removes affected approvals (and legacy approval snapshots) so
backfilling cannot resurrect forgotten information. Forget-all includes summaries.

Numeric `chat-server-answer` events correlate preparation, each provider attempt,
first text, tool execution, token usage and final persistence. They contain no
profile content or user identifiers. The measurement script supports --populated
with --scenario=guidance|mixed|recall|share, guarded to synthetic keepintax-dev data.
It measures the authenticated server boundary, not browser/Firebase latency.

## Shared main-chat popup (2026-12-02)

The popup now hosts the actual DevAgentPage component with separate owned-business
conversation storage. The page shell owns only business selection, explicit finish,
summary editing/approval and memory management. Messages, composer, voice, stop,
questions, error recovery and history loading use the ordinary chat component.
Saved notices require successful versioned profile tool receipts; error payloads
never count as saved. The old INTRO_STEPS questionnaire and quick-choice metadata
path are retired. No schema/data migration or user reset is required.

The agent keeps its ordinary instructions, profile tool schema and stream/stop
loop. A short explicit task permits useful acquaintance questions and preserves
profile-only permissions. No reply is generated inside a mutation or held for
a custom saved-reply step. Successful old profile tool wire records are pruned
only from model input; the stored transcript and canonical history stay intact.
Comparison uses real HTTP/model/dev-DB requests with isolated synthetic owners
and the user's reported message sequence, alternating mode order by turn. It
excludes browser/Firebase latency and does not mutate the real user's profile.

## Owner setup access

`/api/agent-setup` requires Firebase authentication and verified self-service
ownership. Account owners can read and save the introduction and entry position
regardless of subscription. AI-backed understanding, bank setup operations and
onboarding automation require the owner's own AI entitlement. An active trial
already includes AI. Roles and demo flags no longer gate the backend onboarding
AI guard. Demo-only operations retain their own eligibility checks.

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

### Webinar profiles

Tamar and Amit use the same structured form validation, explicit confirmation
and signed preview as ordinary owners. For a verified synthetic profile, the
server summarizes the submitted activity, workplace and optional story locally.
No fixture payments, future outcomes or model requests are used. Continuations
are bound to the demo generation, so a reset invalidates an old preview.
