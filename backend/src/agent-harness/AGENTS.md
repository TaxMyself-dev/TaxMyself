# agent-harness — the Nest edge of the AI agent (KT-089)

## Purpose

Serves `/api/agent/*` (the agent's chat, its stream, stop, steer and
follow-ups, and its server functions) by handing each request to the agent
package (`backend/agent`, an ES module) after `FirebaseAuthGuard`.

## Key pieces

- `AgentHarnessController` (`@All('api/agent/*')`): maps the guard's request
  to the agent's user (actor, data owner, business number, delegation scopes,
  delegated/admin flags), turns the Express request into a web `Request` with
  its raw body, and streams the agent's `Response` back unbuffered.
- `AgentHarnessService`: loads `backend/agent/dist/agent-http.mjs`
  (`AGENT_BUNDLE_PATH` overrides) on the first agent request, through a
  runtime dynamic import (this backend compiles to CommonJS); disposes the
  agent's runtime on shutdown. A missing bundle answers 503 and is retried on
  the next request; the rest of the backend is unaffected.
- `AgentDomainService`: KeepInTax's domain for the agent's tools, bound per
  request to the verified user. `requestBusiness` accepts the
  `businessnumber` header only when it is one of the data owner's numbered
  businesses (403 `AGENT_BUSINESS_FORBIDDEN`); `assertAccessStillHolds`
  re-checks the ACTIVE delegation (or the admin role) on every tool call;
  `queryExpenses` reads through `ExpensesService`, for one business or
  several of the owner's with a combined total in agorot (semantics in
  `backend/agent/GUIDE.md`, "queryExpenses").

## Invariants

- `AgentBooksService` binds the nine additional Phase 3 read tools to the
  verified data owner and an owned numbered business. Access is checked
  before reading and again before returning; a revoked read returns no
  previously read result. It calls existing services without their writing
  preparation/generation paths. `queryExpenses` keeps its existing service
  and semantics. See `backend/agent/GUIDE.md` for source/amount contracts.

- `main.ts` leaves `/api/agent/` bodies unparsed: the agent reads its body as
  a stream with its own size limit.
- Entering chat counts as DOCUMENTS_READ in delegation terms. Conversation and
  memory data belong to the pair (actor, data owner); Phase A domain actions
  separately recheck current write scope and module access. A conversation may
  cover any of that owner's businesses. The agent names the business for
  each read (the one the user named or established in the conversation);
  `chooseBusiness` takes it, else the owner's only one, else
  BUSINESS_REQUIRED, and never falls back to the `businessnumber` header,
  which non-chat endpoints still use unchanged. `listBusinesses` gives the
  agent the owner's numbered businesses (backend/agent/GUIDE.md "Business
  selection"). Domain tools that act on KeepInTax data keep the
  backend's own guards and services, and never pass a business without a
  number to a service (the expenses service then reads every business).
- `agent-harness.access.spec.ts` runs the real `FirebaseAuthGuard`: a revoked
  or missing delegation reaches no agent route.
- The agent must be built (`npm run build` in `backend/agent`) for these
  routes to answer; the production Dockerfile builds and packages it independently and verifies the shared loader offline in the final stage. See docs/operations/agent-image-packaging.md.
  `backend/Dockerfile.agent-dev` builds both packages with Node 24 and includes
  the agent bundle and its runtime dependencies for the dev Cloud Run service.
  It defaults DISABLE_SYNCHRONIZE=true. See docs/operations/dev-ai-assistant.md.

## Related topics

- [backend/agent](../../agent/AGENTS.md) — the agent package.
- [guards](../guards/AGENTS.md) — FirebaseAuthGuard.

## Background error isolation

Agent import, requests and disposal run in agent-background-context.ts's
AsyncLocalStorage scope. The rejection guard recognizes that async origin
even for AggregateError with only node:net frames; it retains the legacy
agent-stack fallback and rethrows unrelated backend rejections. Do not
replace this boundary with a global catch-all. Child-process regression
tests prove both survival of the reported shape and unrelated-error failure.

## Phase A classification action

`AgentClassificationService` adds the two classification ports to the request
domain. Reads remain in AgentBooksService; writes never inherit its read scope.
Every prepare/apply rechecks access and OPEN_BANKING; delegated actors need a
current ACTIVE delegation with EXPENSES_APPROVE. Classification defaults to a permanent merchant/account rule; the card's one-time
checkbox limits it to the owned business's selected outgoing pending transaction. Signed,
expiring proposals bind actor/owner, display, catalog values and source state.
The agent tool resolves them from the owned chat before invoking the domain.
Apply uses TransactionProcessingService.classifyPendingForAgent; there is no
direct controller write endpoint or expense approval. Rule mode reuses classifyWithRule
with explicit approved override and classification-only=true; backfill is additionally
scoped to the signed business and excludes confirmed/locked cache rows. Signed rule
state is checked before replacement. Legacy signed cards authorize one-time only.

## Owner onboarding profile

OnboardingController serves /api/agent-profile through FirebaseAuthGuard and OnboardingAiGuard; its service checks self-service identity and owned business scope again. Delegates and admin impersonation do not read or write another person's profile. AgentHarnessService supplies an optional readOnboardingContext callback to ordinary chat. Onboarding uses its own manual SQL migration, never synchronize; availability requires the real actor's own AI subscription module. See ../agent-onboarding/README.md for state, history, transaction, deletion and local verification contracts.

## Automatic classification

This module also registers the owner-only AutoClassificationController and its
bounded scheduled service. AgentHarnessService exposes only an enqueue callback
to chat; it cannot enable standing consent. Delegate/admin impersonation is
denied by the automation service independently of normal chat classification.
See ../auto-classification/AGENTS.md and the feature document.

## AI module access (2026-11-24)

All /api/agent/* endpoints require FirebaseAuthGuard then AgentAiGuard.
The guard verifies the real actor exists and resolves their own AI subscription
module without delegated/admin-impersonation billing overrides. ADMIN alone
does not grant AI. AgentHarnessService repeats the boundary. Profile and
automation retain their independent owner checks. Automation checks AI before
reads/model work and rechecks it in the final write transaction. Saved consent
alone cannot authorize a revoked subscription. See docs/features/ai-module.md.

## Chat customer and draft actions
AgentDocumentsService exposes business-scoped customer creation and updates plus draft prepare/read/save, with fresh AI/INVOICES and delegation checks. Writes use DOCUMENTS_WRITE; no issuance/send path exists. AgentDocumentOperation is a private durable replay ledger registered with root TypeORM, not the generic agent gateway. Apply the additive SQL manually before enabling writes. See docs/features/agent-document-drafts.md.

## Owner setup access

Setup read/profile/entry operations are owner-only. Onboarding AI access still checks the real owner and their AI entitlement. See ../agent-onboarding/README.md for the current policy.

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
