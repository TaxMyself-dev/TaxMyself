# WhatsApp support implementation

Status: IN_PROGRESS. Support-channel ingress and common transport are wired in the feature branch; live delivery remains disabled pending a controlled phone pilot. Not released to production.

## Workspace

- Worktree: C:/Users/user/Keepintax/TaxMyself-whatsapp-support
- Branch: codex/whatsapp-support
- Base: b6adcdab5fd118acfdb4d47bf4fda38496024ee8 (main matched origin/main after fetch).
- Main was clean when this worktree was created. No changes to main.
- Ignored backend/.env copied without revealing values. No pre-existing file overwritten.
- Dependencies installed independently using npm ci. Reserved frontend port: 4218;
  reserve backend port 3018 if/when a safe isolated runtime is introduced.

## Approved experience

Website support link opens WhatsApp with a generic draft. The customer presses
Send. No separate website ticket form; no identity, token, business information or
current route is included in the external URL. The link itself does not send.
The navigation entry is independent of subscription feature gates.

Support categories: bug, usage, professional. Gather description (preserving text
and attachment references already sent), require registered-email OTP only when
account-specific information/actions require it, then acknowledge within one
business day (Sunday-Thursday, excluding holidays). Holiday calendar and precise
SLA calculation are not implemented; this is the approved response-time wording.

After 24 hours since the most recent actual inbound/outbound message, the next
inbound message asks continuation/new topic. Closed cases ask regardless of time.
No timer-driven proactive outbound message. Subsequent messages while waiting for
the choice are buffered. New topic resets category/verification and keeps buffered
content; the persistence adapter must archive the previous case atomically first.

Two personal Lychee accounts: Elazar Harel and Shmuel Harel. Shared visibility,
one assignee per conversation, new conversations unassigned, transferable owner.
Presence of both admin accounts verified via MCP; shared visibility of assigned
conversations has not been tested between accounts.

## Initial implementation checkpoint (2026-10-26)

- Accessible WhatsApp navigation anchor (desktop text/mobile icon) in existing top
  navigation; normal click opens an external tab, without opening a network call
  during page load. Static public channel phone: 972553081341.
- Pure, tested support state machine; effects are declarations, never sends.
  ASK_DESCRIPTION can display existing content and offer confirmation so customers
  need not repeat it. SUBMIT_DESCRIPTION means confirmation of collected content.
- Pure conservative workflow resolver. Unknown/conflicting context asks workflow;
  never infer accounting intake from media type or a registered phone alone.
- No runtime module registration, database schema or live webhook modifications.

## Shared integration boundary

The existing document feature is C:/Users/user/Keepintax/TaxMyself-whatsapp,
branch codex/whatsapp-integration, reported commit f1a9c457. Do not copy or replace
its client, proxy webhook, signature validation, event store or media downloader.
Its durable authenticated ingress must resolve workflow BEFORE document import.
Current document code can import any PDF/image from a matched phone; therefore
this support link must not be released before the shared router is integrated.

Integration responsibilities (persistence/OTP implemented below; shared ingress/sender still pending):
1. Shared signed/deduplicated ingress resolves quoted prompt owner, active owner
   and explicit workflow intent. Conflicts prompt an explicit choice.
2. Under a per-contact transaction/lock, load state and apply support transition.
3. Persist case/history, event deduplication, verification state and outbound
   effects atomically. Preserve prior case on NEW_TOPIC. Lease/retry delivery.
4. Deliver effects through one common Lychee sender with stable idempotency keys.
   Track actual outbound messages for inactivity; prompt choices alone are not
   proof of delivery. Enforce WhatsApp messaging-window/template requirements.
5. OTP verifier sends only to stored email, with hashed expiring single-use codes,
   attempt and resend limits, non-enumerating responses, scoped identity and audit.
   The pure VERIFIED event must never be mapped directly from customer text.
6. Verification scope/expiry and sensitive action checks must be enforced by the
   trusted adapter, not the pure state flag in isolation.

## Lychee configuration blueprint (category prototype saved disabled; remainder not applied)

- First route/recognize document workflow versus support. Preserve quoted document
  business-choice responses. Support attachments belong to support.
- Category choices: תקלה / עזרה בשימוש / שאלה מקצועית.
- Description prompt: describe issue, optional attachment; confirm already supplied
  text rather than asking the customer to retype.
- Optional OTP branch via backend; no account information before verification.
- Final acknowledgement: פנייתך התקבלה והועברה לטיפול. נחזור אליך בתוך יום עסקים אחד.
- Continuation prompt: האם ההודעה קשורה לפנייה הקודמת, או שתרצה לפתוח פנייה בנושא חדש?
- Choice labels: המשך לפנייה הקודמת / נושא חדש.
- Case stages: new, in progress, waiting customer, waiting internal, closed.
- Views: unassigned, mine, all; category filters. Confirm native feature support.
- No activation, template submission, live webhook edits or test sends performed.

## Outstanding approval/access boundaries

User explicitly approved the four development tables on 2026-10-28. Their
additive migration was executed and verified in keepintax-dev only. Production
access, schema changes and deployment remain prohibited. No application boot.

MCP exposes eight read operations only. Browser access was restored in a separate
Chrome tab. Created one custom contact field keepintax_support_category and saved
a disabled manual category prototype named Keepintax — פתיחת פנייה לתמיכה — טיוטה,
ID 8e136275-2774-4a29-b20e-9a7e2fb822a1. Test mode restricts it to the two
user-supplied test phones. Answers restricted to 1/2/3, maximum three attempts.
UI confirms disabled; MCP confirms enabled=false, trigger_type=manual, one ask_field
step, no edges. IMPORTANT: Save Draft on a new automation persists version 1 with
published_version=1 and draft=null, rather than a pending draft. It remains
disabled and was never run. Do not describe it as an unpublished pending draft.
Only category collection is configured; description/OTP/routing/handoff are pending.
Onboarding popup dismissed; no notification permission granted or webhook edited.
Existing draft default answer timeout is 30 days; review before activation.

Test phones supplied by user: ending 4910 and 1296. No test sends authorized here.
No push until the user manually tests the current local main and explicitly
approves pushing that revision. No local integration into main in this checkpoint.

## Verification

- npm ci: backend/frontend independently, exit 0. Frontend engine warning: repository
  expects Node 20, available Node 24.13.0; no lockfile changed.
- npm test -- --runInBand support-flow.spec.ts: 14 passed, exit 0 (final rerun).
- Backend npm run build: passed, exit 0, including final-revision rebuild.
- Frontend npm run build: passed, exit 0, production output generated; warnings
  about existing component budgets, CommonJS dependencies and 3.18 MB initial bundle.
- git diff --check: passed. UI visual check on desktop/mobile remains outstanding.

## Approved persistence design (2026-10-28)

Approved development-only tables: support_cases (channel/contact, category,
status, assignee, state version, timestamps and verified-account reference),
support_events (unique provider event ID, case association and message references),
support_outbox (idempotency key, effect, delivery status and retry lease), and
support_otp_challenges (case/account scope, keyed code hash, expiry, attempts,
resend cooldown and consumed timestamp). Prefer message/media references over
copies. Do not store plaintext OTP or national ID. Explicit transaction boundaries
protect event consumption, case transitions and outbox enqueue. The migration
was applied twice to verify repeatability. Production changes remain outside scope.

## Persistence and OTP implementation (2026-10-28)

- scripts/migrations/2026-10-28_support.sql defines only the four approved tables.
  No TypeORM entities; no synchronize and no changes to existing domain tables.
- scripts/migrate-support.js refuses connections without --apply-dev, exact
  DB_DATABASE=keepintax-dev and a non-production NODE_ENV. It checks DATABASE()
  before DDL, uses single statements, verifies expected columns and InnoDB engine.
  Re-running is additive and safe for the existing matching schema. No down/drop.
- SupportCaseStore serializes state changes under the current contact row lock,
  fingerprints provider events, rejects reused IDs with different payloads and
  commits state, history and outbox effects together. A generated unique current
  contact key prevents parallel requests creating two current cases.
- NEW_TOPIC archives the prior case, removes its pending messages from that old
  snapshot, preserves those messages in the new case and cancels old pending
  effects. Leased effects require sender-side current-case revalidation before
  any future network dispatch. No sender/worker is registered here.
- Outbox claim(channelId) is explicitly channel-scoped, ordered within a case,
  has five-minute leases, stable idempotency keys and a five-attempt ceiling.
  Delivery requires the current unexpired token. Provider errors are not stored.
  Actual outbound provider-message acknowledgement advances the idle clock.
  DELIVERED here means completion of this effect, NOT a WhatsApp read receipt.
- SupportOtpService issues six-digit cryptographically random codes, stored as
  HMAC-SHA256 with a dedicated >=32-byte pepper and challenge/case/account scope.
  Codes expire after ten minutes, allow five failed attempts, have a sixty-second
  resend cooldown and a maximum of five issue attempts per account/case per hour.
  User primary-key locking plus current rate-budget reads serialize account-wide
  issuance; no user record is changed. Only the registered email is accepted.
- OTP delivery happens outside the DB transaction, is opt-in, returns a common
  accepted response and invalidates failed-delivery challenges. Code text is never
  persisted in history, events, outbox or logs. A crash after email acceptance and
  before sent_at may require a later resend; no plaintext mail retry queue exists.
- verify(scope,caseId,accountId,code,eventKey) consumes the challenge, writes an
  OTP outcome event, marks the scoped case and enqueues effects atomically. Shared
  ingress MUST pass the original stable provider event key; retrying the same bad
  input does not consume another attempt. Do NOT call ordinary apply(MESSAGE)
  first for an OTP event, which would prematurely consume its event key.
- verifiedAccount(scope,caseId) returns an account only for the same current
  contact/channel, queued case and unexpired fifteen-minute verification. It is
  not a general Firebase login or delegation grant. All business access still
  requires the existing account/business authorization checks.
- SupportModule composes the existing MailModule; OTP uses the new additive
  MailService.sendSensitiveMail method, which never logs codes/provider bodies.
  Existing email methods remain unchanged. No duplicate mail or Lychee client.
- Before importing SupportModule, securely configure SUPPORT_OTP_PEPPER. Never
  paste it in chat or commit it. SUPPORT_EMAIL_ENABLED defaults off; enabling and
  actual test sends remain separate from this development schema approval.
- SupportModule is exported for shared ingress integration but is NOT imported
  into AppModule, and exposes no HTTP routes or scheduled/background tasks.

## Validation of persistence checkpoint

- Development migration applied successfully and rerun successfully; no Nest boot.
- Migration guard test: passed (wrong databases and production rejected before driver use).
- Support flow/OTP/persistence tests: 30 passed, including twelve real MySQL tests
  on random synthetic contacts. Synthetic cases and child rows cleaned in teardown.
- Sensitive mail logging regression: 1 passed, exit 0; final backend npm run build passed, exit 0.
- Early test runs exposed a stale account-lookup mock after narrowing the lock;
  fixture corrected; affected OTP tests and full thirty-test run subsequently pass.
- No frontend source change in this checkpoint; its previous production build stands.
- No credentials changed, emails/WhatsApp sent, live callbacks altered, main changes,
  activation, production access or push. The existing Lychee prototype stays disabled.

## Next integration boundary

Shared document ingress must choose SUPPORT/DOCUMENTS before importing media,
then call the store using its verified channel/contact scope and stable provider
IDs. The same common sender must dispatch support effects with outbox idempotency
keys and WhatsApp-window checks; there is deliberately no second sender here.
Registered-account resolution, parsed category/continuation choices, agent actions,
Lychee field updates and end-to-end delivery are NOT wired yet. Establish that
adapter in coordination with the document owner before enabling the website entry
or any automated messaging for customers.

## Conversation adapter and simulated end-to-end checkpoint

SupportConversationAdapter.accept(scope,eventKey,input,routing) now routes only
explicitly owned SUPPORT traffic to SupportCaseStore.receive. DOCUMENTS and
conflicting/unknown ownership return their explicit route without touching support
storage. A caller MUST switch on route, never fall through to accounting merely
because handled=false. NEEDS_VERIFICATION is still SUPPORT-owned; pass the raw
code and original key to scoped OTP.verify, not to document intake.

Category numbers and continuation choices are interpreted under the same case
row lock as event deduplication, history and effects. A numeric reply in an active
conversation is ordinary content unless that stage asked a numeric question.
Attachments with a numeric caption remain attachments. Existing description can
be confirmed by סיום; it is not requested twice. Control messages advance activity
time but are not copied into the description. Provider OTP event redeliveries
return to the scoped verifier, preserving its keyed fingerprint and deduplication.

SupportOutboxDispatcher is disabled by default and has NO scheduler/HTTP client.
It accepts a SupportDeliveryPort supplied by the common Lychee sender. Before each
dispatch, it revalidates the current case and lease; obsolete jobs are cancelled.
The port must enforce the customer's actual WhatsApp window (not the broader
conversation idle clock), current workflow and stable idempotency. Missing provider
acknowledgement or transport failure retries; human handoff is a separate effect.
REQUEST_EMAIL_VERIFICATION must fail/retry if identity resolution or delivery is
not ready; it must never mark a disabled/no-op verification request as delivered.

Validation: 42 support/conversation/OTP tests passed, including fourteen real-DB
cases. The new synthetic conversation runs hello -> category -> description ->
acknowledgement -> handoff -> 24-hour return -> new topic -> category -> confirm
preserved description -> second acknowledgement/handoff. The transport is mocked;
there were no WhatsApp/email requests or customer contacts. A second scenario
checks the adapter-to-OTP boundary including successful provider redelivery.

Live prerequisites confirmed missing: LYCHEE_API_KEY and LYCHEE_CHANNEL_ID in both
local feature .env files, and SUPPORT_OTP_PEPPER in support. No secret was printed,
created or changed. Root AppModule remains unchanged; common ingress and concrete
shared sender integration are still required before any live end-to-end run.

Public API contract re-read from https://lychee-ltd.com/docs on 2026-10-28:
POST /api/wap/make-send-text, Authorization Bearer, Idempotency-Key, JSON with
phone + channel_id + text (or contact_id instead of phone), conversations:write.
Successful provider acceptance is {ok:true,message_id}; it is not a delivery receipt.
The input scope must use the shared contact mapping consistently; never assume an
internal support contact key is a Lychee UUID or a verified account identifier.
No second client has been implemented; the documented request belongs in the
single common outbound adapter shared with the document flow.

Final backend npm run build passed (exit 0) after exporting the adapter; git diff
--check passed. Current live blockers are shared ingress/sender composition and
missing local API credentials, not failing automated tests. No outbound/live test
was executed. Existing Lychee automation was not changed in this checkpoint.

## Separate support number integration — 2026-12-09

Verified via the Lychee MCP: support is 0552610838, channel
6402498a-34e2-4edf-a147-42713760915f. Documents remain on channel
73971d88-8e11-4f58-958c-7472129063e7. No automations or approved templates were
returned for the support channel. No account mutation or messages were performed.

Current local main snapshot 88f1e8afc57e46e78dfddaded31d7f3feaaaedf5 was merged INTO
the support branch in merge commit 762347ee. Main was not integrated/updated by
this task. Navigation conflicts preserved current agent bell/settings/PWA controls
and added the support entry. Mail documentation retains both independent sections.
Dependencies were installed with npm ci separately in this worktree, no sharing.

Implemented:
- The existing signed webhook controller selects the configured support channel
  and support-specific HMAC secret (or the existing common secret), validates all
  original identity/signature invariants, and invokes LycheeSupportService instead
  of the document queue. Equal support/document channels are rejected. Unknown
  channels still fail validation. No second controller/client/importer exists.
- SupportModule is imported by LycheeModule. Its optional OTP provider can be null
  when no pepper exists, so disabled support cannot break document startup.
- Incoming support data is committed before HTTP acknowledgement. Attachment IDs
  are kept as references, never downloaded/imported as accounting documents.
  Provider occurred_at is required for stable retry fingerprints. For OTP stages,
  the original event key goes directly to the existing scoped verifier.
- The support worker wakes after commit and retains ten-second polling. Both
  SUPPORT_ENABLED and SUPPORT_SEND_ENABLED are off by default. Human handoff marks
  the support case queued for staff and preserves the native Lychee assignee.
- ConfiguredLycheeTransport.sendSupport reuses the existing environment/actual-DB
  checks, HTTP implementation, provider receipt resolution and idempotency. It
  accepts an unquoted support text while document send() still requires a quote.
  The free-text endpoint enforces the real WhatsApp window; there is no automatic
  template fallback. Development intake and sends require a configured test-phone
  allowlist. The sender rechecks that allowlist after its async environment check.
- Proxy configuration can allow the separate support channel and signing secret.
  Support media/quoted replies never query document ownership or routing journals.
  Explicit support test phones go to the support dev URL without prod fallback;
  others use the configured production endpoint. Existing document behavior is
  unchanged. These proxy changes have NOT been deployed.
- Website navigation uses the shared app-p-button and opens 972552610838. Existing
  navigation is retained. No sensitive account data is embedded in the link.

Local ignored environment preparation added only missing names, preserving the
entire original prefix and every existing value: existing shared API/HMAC/channel
settings, support channel ID and two approved test-phone candidates. Generated one
local OTP pepper without exposing it. Intake/WhatsApp/email flags all remain false.
This is local preparation, not proof of the API key's access to the new channel.
No environment file or credential is staged or committed.

Verification evidence (mixed snapshots stated explicitly):
- First consolidated backend run, before the final dev-allowlist guard:
  npm.cmd test -- --runInBand support-conversation.spec.ts support-flow.spec.ts
  support-otp.service.spec.ts support.module.spec.ts lychee-support.service.spec.ts
  lychee-support.transport.spec.ts lychee-webhook.controller.spec.ts
  lychee-prompt.transport.spec.ts: 8 suites, 106 tests passed, exit 0, 87.143s.
- Final affected allowlist tests: npm.cmd test -- --runInBand --silent
  lychee-support.service.spec.ts lychee-support.transport.spec.ts: 2 suites,
  15 tests passed, exit 0, 38.226s. Prior unaffected evidence was reused.
- Real Nest composition (raw signed HTTP -> actual support module/service/adapter;
  storage/transport mocked): npm.cmd test -- --runInBand --silent
  support-channel.composition.spec.ts: 1 passed, exit 0, 57.276s. No full app boot.
- Final proxy code: node --test proxy/lychee-webhook.test.js
  proxy/lychee-support.test.js: 29 passed, exit 0. No network or database access.
- Final backend npm.cmd run build passed, exit 0. Frontend npm.cmd run build
  passed, exit 0, 3.33MB initial bundle with budget/CommonJS warnings. Node 24.13.0
  satisfies backend >=22.22.3; frontend's existing Node 20 engine warning remains.
- No production connectivity, real sends, database mutation or live webhook change.
  Visual browser verification and phone end-to-end delivery are not claimed.

Pilot and remaining limits are documented in live-test.md. Native agent closure,
manual outbound activity synchronization, and a usable agent action to request
account verification still need acceptance checks/integration; backend core events
alone do not prove those Lychee UI behaviors. This checkpoint is for a controlled
basic support pilot, not unrestricted customer rollout.

Development metadata preflight on 2026-12-09 failed with ECONNRESET before the
table-presence check completed. The DB target was verified by local config to be
keepintax-dev. Host/port/database/user/password equality with primary and document
development files was checked without exposing values; all match. No environment
DB value was changed and no migration was run. Live phone testing remains blocked
until development connectivity and the account callback setup are verified.

## Intermittent development DB diagnosis — 2026-12-09

- Bounded direct mysql2 sample: 1 ECONNRESET at 125ms, then 3 successful
  connections/SELECTs (about 3.4–3.6 seconds each).
- Raw TCP sample: 1 reset at 59ms before any MySQL greeting, then 3 valid
  protocol-10 greetings. This reproduces a pre-authentication failure outside
  Nest, SQL, support code and connection pooling; it does not identify which
  network endpoint/intermediary sends the reset.
- Server metadata: 28/280 connections, peak 89; max-connection/internal error
  counters both zero. No evidence of capacity exhaustion. Global aborted counts
  are cumulative and do not identify the origin of this incident.
- All four support tables verified present in keepintax-dev. No schema changes.
- Nest TypeORM already has 9 startup attempts with 3000ms retry delay (installed
  package defaults). No blind SQL-write retries or speculative SSL changes added.
- Added standalone `node backend/scripts/diagnose-dev-db.cjs` (from repository
  root), explicitly guarded to keepintax-dev: 3 connections, each 3 timed SELECTs,
  no app bootstrap, writes, raw errors or secret output. Nonzero exit on any
  failed attempt, even if later attempts succeed.
- To distinguish tool execution networking from the machine/server path, run
  that exact command in the user's terminal and compare. If it also resets,
  inspect Cloud SQL connection/server logs and network/security path at the
  corresponding timestamps with the infrastructure owner; no cloud access or
  network-policy changes were performed here. Root cause remains unresolved.
- Diagnostic verification: `node --check backend/scripts/diagnose-dev-db.cjs`
  passed. Live guarded diagnostic exited 1 as intended: initial connection reset
  at 112ms; remaining 2 connections completed all 6 SELECT samples. No reset on
  those established connections during the short observation window. No full app
  tests/build rerun: application code and configuration are unchanged.

## Development DB connection workaround verified — 2026-12-09

Supersedes the earlier CLI DB-preflight blocker for this support worktree.
- Same first-connection reset reproduced in a local PTY and native Windows .NET
  TcpClient, before MySQL greeting. Subsequent established-connection SELECTs
  survived the bounded idle-gap sample. This is not evidence of a support SQL
  or Nest bug; the exact sender of the direct-port reset remains unidentified.
- Read-only inspection of keepintax-dev Cloud SQL confirmed the configured direct
  endpoint matches, instance RUNNABLE, and no relevant warning/error log beyond
  authentication-plugin deprecation. No production database/service inspected
  or modified; no Cloud SQL settings, IAM, passwords or allowlists changed.
- Official Google Cloud SQL Auth Proxy 2.28.2 Windows binary downloaded with
  gcloud storage, valid Google Authenticode signature verified before execution.
  Temporary path: %LOCALAPPDATA%/Temp/keepintax-support-db-proxy/cloud-sql-proxy.exe.
- Existing Application Default Credentials failed with invalid_rapt. For this
  local test the supported --gcloud-auth option uses the already valid gcloud
  user session; no credentials refreshed, copied or exposed. Google recommends
  current ADC for ordinary ongoing use; refreshing ADC can be a later user step.
- Proxy binds ONLY 127.0.0.1:13318 and ONLY the keepintax-dev instance. No Windows
  service, auto-start, firewall change or production proxy was installed.
- Ignored support backend/.env DB_HOST/DB_PORT changed to that local endpoint.
  Exact original file privately backed up and verified under
  %USERPROFILE%/.codex/private-backups/whatsapp-support/. No other .env values or
  other worktrees changed. Keep the proxy running while using this configuration.
- Local restart helper outside Git:
  %USERPROFILE%/.codex/local-tools/whatsapp-support/Start-DbProxy.ps1.
  It verifies signature and existing listener identity before starting/reusing
  the development proxy. It does not authenticate interactively or download.
- Verification: initial proxy trial 3/3 fresh MySQL connections succeeded
  (212/133/149ms). After local env switch,
  `node backend/scripts/diagnose-dev-db.cjs` exit 0: 3/3 connections, 9/9 SELECT
  samples, stable=true. Separate minimal TypeORM DataSource initialize/read/destroy
  passed with synchronize=false, no entities and no Nest bootstrap; four support
  tables confirmed present. This establishes a working local alternative, not
  a definitive root-cause finding or long-duration availability guarantee.
- Backend already running must be restarted by its operator to read new env.
  Full app not started here because document background jobs remain unisolated.
  Support intake/send/email flags remain false. No main integration or push.

## Native Lychee feasibility investigation — 2026-12-09

Goal: replace duplicate support orchestration where native behavior meets the
agreed requirements; do not remove existing code/tables based on documentation
alone. No live messages, automation drafts, assignment, closure or field changes
were performed in this investigation.

Evidence sources:
- Public https://lychee-ltd.com/docs and read-only live MCP tool manifest.
- The desktop exposes eight Lychee tools, while the server manifest exposes 40,
  including lychee_guide. Read-only direct MCP calls using the existing configured
  header successfully read guides: triggers, steps, automations, variables,
  contacts, limits and examples. No new key or privilege change was needed.
- Browser and Windows UI tool initialization both failed locally with
  'failed to write kernel assets'; no UI verification was possible.

### Inactivity: native primitive exists, required semantics unverified

FlowCondition.kind includes since_last_inbound and since_field, with amount,
unit and op. any_message trigger exists, so checking elapsed time only after
inbound is structurally possible. This is NOT proof that since_last_inbound
uses the previous inbound before the current event updates the contact. It also
is not a measure of the most recent message from either side: agent outbound
activity must be included for the agreed 'last message' requirement. Do not
confuse WhatsApp's send window, a question timeout or a wait node with this
requirement. Must test: old inbound/new agent response/new customer message;
previous inbound over/under 24h; no proactive message when nobody writes.

### Closure/reopening: no native lifecycle trigger found

Live trigger catalogue: keyword, first_message, any_message, field_changed,
tag_added, contact_created, daily, monthly, manual, webhook, facebook_lead.
No conversation_closed/reopened trigger or built-in conversation-status condition
was present in this catalogue. first_message explicitly runs only on a contact's
first message, so it is not demonstrated to restart intake after closure.
Native fields/tags and their triggers could represent a deliberate manual
'closed/open' workflow. This is an alternative UX requiring agreement, not a
verified integration with Lychee's ordinary close/reopen control.

### Visibility after assignment: still requires real permission check

Current team metadata has three admins. The public API description says assigned
conversations are visible only to the assignee, but does not document admin
exceptions. Current support search returned three conversations, all unassigned;
no assigned-to-other conversation was available for a read-only visibility check.
Do not infer shared visibility from admin role alone or from unassigned access.
Need a designated test conversation assigned to one admin and viewed from both
personal logins, plus transfer back. Do not alter customer conversations merely
to test this or create/change logins without an explicit user action.

Decision: native menu/category/description/tag/ack/handoff are documented; the
three acceptance gaps above are not all closed. No claim that complete native
migration is validated. Retain disabled backend workflow and development tables
until a replacement passes these checks. OTP against Keepintax remains a separate
account-integration need. No main integration/push or application source changes.
