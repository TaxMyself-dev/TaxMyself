# WhatsApp support implementation

Status: IN_PROGRESS. Not connected to Lychee delivery, not ready for production.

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

## Implemented in this checkpoint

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

Proposed adapter responsibilities (not yet implemented):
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

Repository docs/coordination/AUTHORITY.md explicitly requires approval for schema
additions. Durable support cases/outbox/OTP storage are needed, but no schema SQL
was added or executed. Obtain concrete approval for development schema design
and migration before implementing persistence; production DB remains prohibited.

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

## Persistence proposal requiring approval

Proposed new development-only tables: support_cases (channel/contact, category,
status, assignee, state version, timestamps and verified-account reference),
support_events (unique provider event ID, case association and message references),
support_outbox (idempotency key, effect, delivery status and retry lease), and
support_otp_challenges (case/account scope, keyed code hash, expiry, attempts,
resend cooldown and consumed timestamp). Prefer message/media references over
copies. Do not store plaintext OTP or national ID. Explicit transaction boundaries
protect event consumption, case transitions and outbox enqueue. No SQL prepared or
executed in this checkpoint. Production changes remain outside the request.
