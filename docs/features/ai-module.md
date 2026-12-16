# AI module

AI uses the existing subscription module mechanism (`ModuleName.AI`), independent
of the ADMIN role. `/ai` is the ordinary application's entry point, visible to
an entitled signed-in owner in the main navigation. It links to chat
(`/agent/chat`), onboarding (`/agent/onboarding`) and agent management
(`/agent/automation`: standing consent, classification progress and notifications).
Chat and onboarding no longer appear as admin-panel tabs. Each screen returns
to AI; notification deep links and existing personal-settings links remain valid.

## Chat panel

After a signed-in owner gains the existing chat-panel eligibility, the app shell's
AiChatService starts one best-effort authenticated readAgentSession request in the
background. It warms the agent without mounting a chat, creating a conversation or
calling a model. The request runs outside Angular's stability tracking, is bounded
to 15 seconds and is aborted when eligibility/identity is lost. Its failure does
not block login or show a dialog; opening chat retains its normal setup/retry.
No client/business headers or cross-identity session data are cached. This follows
the panel's current rollout and does not widen access or change server scaling.

The top-navigation “עוזר ה-AI” button opens the existing streaming chat in a
right panel (421px by default) that pushes the routed page into the remaining
width. Drag the grip on the left boundary to resize it; Left/Right arrows resize
from the keyboard, Shift increases the step, Home/End select the limits, and a
double click resets the width. The selected width survives close/reopen and
full-screen toggling. The arrow switches to full content width below navigation.
The minus button (or Escape outside the name editor) minimizes it, preserving
the conversation, draft and running answer. X confirms server cancellation and
ends the mounted session; reopening starts a new conversation. A failed stop
keeps the chat and draft available to retry. Neither action deletes history or
adds a chat query parameter to the underlying page. Both cancel microphone capture.
Losing eligibility or changing owner destroys
the panel and its session. Normal mode keeps both panes in the layout, with a
320px minimum for each pane. The maximum chat width leaves 320px for the page;
when the viewport cannot fit both minimums, the workspace scrolls horizontally.
Only the explicit expanded mode hides the page, retaining its component state.

This entry follows the existing main-menu rollout (AI-entitled owners who are
admins or registered demos), through MyAgentService.onboardingContext(). It does
not widen access or change direct-route/backend authorization. The ordinary chat,
diagnostic chat and onboarding routes retain their existing behavior.

Figma references: side panel 3174:82887 and expanded panel 3183:69459 in
[Keep-In-Tax](https://www.figma.com/design/E6ehoDZ8fwDpKd1eSbbGB6/Keep-In-Tax?node-id=3174-82887).
Original assistant, trigger, send, microphone and command SVGs are stored in
frontend/src/assets/ai-chat; runtime code uses no expiring Figma URLs.

Assistant progress text remains visible while a turn is active. Once a final
text step completes after tool/step boundaries, earlier text in that assistant
message is omitted from product rendering. All text paragraphs in the final
step remain. Historical completed turns use the same rule, even while a later
turn is running. No wording heuristics are used. Turns without final text,
partial/error responses and ordinary multi-paragraph answers retain their text;
action cards and the stored transcript are preserved. Diagnostic mode is unchanged.

Product chat rendering (side panel, expanded panel, ordinary route and onboarding)
omits internal tool names, arguments, results, reasoning and raw runtime metadata
from the DOM. Messages containing only those parts do not leave empty bubbles.
A live thinking status remains visible throughout submitted/streaming work,
including tool execution after introductory text, and disappears when work ends.
Answers, user questions, approval cards, saved-memory controls, document drafts,
onboarding save receipts and follow-ups remain visible. Generic approval wording
does not expose the underlying tool name. The existing dev-only diagnostic route
retains technical details. This is presentation only; stored messages, tool
execution, approval enforcement and backend contracts are unchanged.

## Conversation names and history

The shared chat header displays the saved name, falling back to the first user
message, and offers manual renaming (1–120 trimmed characters). The same editor
is used in Settings > My agent > Conversation history. Failed saves retain the
entered draft. Existing unnamed history is never sent to AI just for viewing.

History uses the existing owner-only agent session and list/change/delete
functions, showing the latest 200 conversations supported by that list API.
Opening an entry uses the panel where already eligible, otherwise the existing
chat route; onboarding entries retain their dedicated onboarding route.
Deleting requires an explicit inline confirmation, stops the answer first, then
deletes the conversation and its messages. Agent memories remain. An active
deleted panel session is discarded; the ordinary chat starts a fresh session.
Changing owner or entering represented-client mode clears the settings history.

New ordinary conversations request a title after a successful substantive answer.
The server checks for a saved name before reading messages or calling the model;
greetings do not call AI. Generation uses the existing configured AGENT_MODEL,
at most 96 output tokens, zero SDK retries, and the existing title usage recorder.
A failed/empty generation saves a readable first-message fallback. A conditional
write preserves manual names, including edits made during generation. Concurrent
requests are deduplicated in the current agent process. This is not a distributed
exactly-once transaction across replicas; no schema/locking mechanism was added.
The UI does not retry title generation on reopened historical conversations.
Manual names and history operations do not invoke AI. Browser closure before
the first answer finishes can leave the conversation using its readable fallback.

See [conversation lifecycle verification](../tasks/active/ai-chat-history.md).

## Authorization

All AI routes use authentication, billing and ModuleAccessGuard. Users without
AI are redirected to the account screen without an upgrade prompt. The internal
admin panel still requires AdminRouteGuard and the backend AdminGuard.

AgentAiGuard and OnboardingAiGuard authorize the real actor's persisted identity
and own BillingService.hasModuleAccess(actor, AI, false, false). Neither an admin
role, represented-owner subscription nor professional billing override grants
the actor AI. Guard names and domain methods express module access. Chat retains
its existing independent delegation/owned-business checks. Onboarding and
automation remain owner-only. The main AI menu and personal automation controls
are hidden while representing a client.

The classifier checks AI before reads/model work and rechecks its module grant
before committing the model result. Existing active open-banking module access,
connection, explicit consent, complete onboarding and source/business ownership
requirements remain independent. Revoked access pauses background processing
with AI_MODULE_REQUIRED. No accounting/classification semantics change.

## Development access

Development builds show the AI menu, chat button and setup to all signed-in
owners with the AI module. The server allows the same setup access on
`keepintax-dev`. Owner and module checks also apply to direct requests.
Production keeps its administrator and registered-demo rollout.

## Granting access

In the admin subscription-plan editor, AI is an additional included-module
option. An ACTIVE user's plan must include AI. Editing a shared plan affects
every subscriber to that plan; use an appropriate private plan when granting a
specific demo account access, retaining its intended pricing and commitments.
Do not change billing state or assign a paid plan merely to expose AI.

Existing subscription policies are preserved: valid TRIAL and COMPLIMENTARY_FULL
include every module, now including AI. Expired trials and blocked subscriptions
do not gain AI. Existing legacy fallback for a missing plan is unchanged.
No new role, user field, schema migration, environment allowlist or hardcoded
email was added. Production plan/subscription configuration is a separate
explicit operation; this feature does not change any live account or deploy.

Document extraction already embedded in document upload is not an admin AI
screen and retains its existing expense/document module boundary. Internal
document-AI scheduler credentials and infrastructure remain internal.

## Manual checks after approved integration

Local worktrees also need the independent agent package prepared: run `npm ci`
and `npm run build` inside `backend/agent`. The Nest build does not build this
ESM package. Missing `backend/agent/dist/agent-http.mjs` produces
503 AGENT_UNAVAILABLE even when backend/.env contains all credentials.
From `backend`, `node scripts/check-agent-image.cjs` verifies the bundle through
the same loader used by AgentHarnessService, without serving an authenticated
request or calling a model. Failed loads retry on the next chat request.

- Entitled regular owner: AI main menu opens all three screens; admin panel denied.
- Owner without AI: no AI menu, direct AI routes and APIs denied.
- Grant/revoke AI: refresh subscription state; verify menu and direct APIs.
- Complete onboarding; enable classification only with banking and explicit consent.
- Open an agent notification, switch account/view-as, and check no prior-owner data remains.
- Check desktop/mobile RTL navigation and return links.

See `docs/tasks/active/ai-module.md` for exact automated verification evidence.
