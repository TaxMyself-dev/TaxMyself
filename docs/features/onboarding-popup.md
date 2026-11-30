# Onboarding in a separate popup

The /agent/onboarding entry opens a modal immediately. The invitation, AI menu,
and business deep links retain their existing entry paths; the conversation,
quick answers, explicit skips, progress, summary generation, editing and approval
all stay inside this modal. Closing the modal exposes a small entry surface with
resume and saved-summary actions. The main chat is never mounted or navigated to.

The eight-part presentation consists of an open narrative plus seven business
fields: activity, stage, workplace, vehicle, employees, partners and international
activity. Existing profile states drive progress; known and explicitly skipped
fields are resolved. Personal/registration fields remain in the underlying
profile and can be discussed without adding artificial steps to the UI.

Conversation persistence uses the existing owner/business onboarding conversation
key and authenticated onboarding chat transport. Quick answers and skips go
through that same transport; the server remains authoritative for field states.
Draft text prevents quick-answer/skip actions from overwriting an unsent message.

POST /api/agent-profile/summary accepts businessNumber, both profile versions,
and the approved summary (1-12000 trimmed characters). Existing owner-only guards
apply. The service locks profiles in the existing order, checks both versions,
and atomically records an applied summary-approval proposal, change and business
story version. It increments the business version and marks its invitation
completed. No schema migration is needed. Canonical evidence-backed facts and
the canonical profile story are not overwritten by free text editing.

GET /api/agent-profile exposes story.approved for an approval at the current
business version. A later fact update invalidates this presentation snapshot;
the facts and conversation are retained. Approval metadata is excluded from the
narrative and displayed turns. The same business opens on return, and the approved
summary can be viewed/edited again. Ordinary chat context continues to use the
canonical facts, not an unparsed replacement summary.

No accounting data, production settings, module entitlements or main-chat
behavior changes. Tests cover the modal, progress/skips, draft preservation,
summary persistence and conflict handling. Runtime model extraction and live
MySQL end-to-end behavior require a signed-in development session and were not
substituted with mock claims.

The compact chat layout uses one header with the current business selector,
a flexible scrolling message area containing quick replies, and skip/end text
actions below the original composer. The idle microphone uses the shared yellow
button variant. There are no repeated role labels, conversation headings,
progress strip or helper footer in the active conversation. The summary remains
scrollable within the same modal.

## Onboarding request latency

The dedicated onboarding surface reuses its authorized server profile snapshot,
including versions and fact IDs. The snapshot is request-scoped; explicit rereads
fetch fresh state, and rejected writes invalidate request state. Preparation may
reuse this trusted snapshot, while commit still checks versions under ordered
profile locks. Independent profile reads run concurrently after initialization.
Onboarding writes bind a current-message source reference to the exact server
message; the legacy tool schema remains available for stored/ordinary chat.
No fixed next-question path replaces free conversation. See
[onboarding latency task](../tasks/active/onboarding-latency.md) for measurement
boundaries, real persistence regressions and the Windows typed-lint blocker.

Button choices and explicit skips now carry field/choice/profile-version metadata
on the dedicated onboarding transport. The server checks the current guided field,
allowlist, exact source and versions, then saves through the existing locked,
idempotent proposal/commit path. The model only phrases the continuation after a
successful save. Ambiguous combinations and free text keep the conversational
path. Request preparation is returned by the owner-scoped claim transaction on
its existing connection; full history pages retain the paginated fallback.
