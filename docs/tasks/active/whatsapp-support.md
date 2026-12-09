# WhatsApp support

- Status: IN_PROGRESS
- Task manager: current support chat
- Worktree: C:/Users/user/Keepintax/TaxMyself-whatsapp-support
- Branch: codex/whatsapp-support
- Base commit: b6adcdab5fd118acfdb4d47bf4fda38496024ee8

## Business outcome

Customers open WhatsApp from the application. Two agents handle categorized
support in Lychee without interfering with accounting document intake.

## Acceptance criteria

- [x] Create a separate feature worktree from verified current main.
- [x] Add accessible support navigation without exposing account information.
- [x] Implement/test intake, optional verification boundary, acknowledgement timing,
  continuation after inactivity, explicit new topic and workflow separation rules.
- [x] Integrate durable support routing with the existing shared Lychee ingress (feature branch; disabled by default).
- [x] Implement registered-email OTP with durable limited single-use challenges (internal module; live adapter pending).
- [ ] Configure the support-only incoming webhook for the approved pilot and validate shared visibility.
- [ ] Test end-to-end using an explicitly authorized phone and test environment.

## Scope and constraints

No duplicate Lychee client/webhook. No main modification, push, production data,
live automation activation or outbound messages. Four development tables approved 2026-10-28 and created only in keepintax-dev.
No AI agent. Existing document worktree is read-only to this task.

## Handoff

- Result: persistence and OTP checkpoint complete; remaining live integration
  require approved support-channel webhook setup, phone-pilot verification and native agent-action checks.
- Validation: recorded in docs/features/support/whatsapp-support.md after final checks.
- Schema / production / security / accounting / external impact: approved development-only schema executed,
  no runtime security change, no accounting change, no external account mutation.
- Manual checks: confirm navigation on desktop/mobile and both-account visibility;
  do not release support entry until shared workflow router is integrated.

## Approved persistence checkpoint — 2026-10-28

Four approved tables created and verified; transactional cases/events/outbox,
scoped expiring OTP, no-logging mail adapter and internal SupportModule implemented.
Thirty support tests passed including twelve real development-database tests;
final build and sensitive-mail test results are recorded in the feature document.
No AppModule registration or live sends. Shared webhook/client remain owned by
the document feature. No integration to main and no push.

## Conversation adapter checkpoint

Implemented transactional incoming choice interpretation, a shared-ingress adapter
and disabled injected-port outbox dispatch. Forty-two support tests passed including
synthetic end-to-end conversation/DB tests and OTP provider redelivery. Concrete
shared sender and ingress registration remain pending; no API key is configured in
either local .env. Public outbound contract verified, no live requests executed.

## Separate number checkpoint — 2026-12-09

Support number 0552610838 and channel 6402498a-34e2-4edf-a147-42713760915f
verified via MCP. Shared main snapshot 88f1e8af merged into feature only (762347ee).
Shared ingress, transport, proxy isolation and correct website number implemented.
No production deployment or main integration. Ignored local settings prepared with
all enable flags false. Exact split-revision checks and remaining acceptance gaps
are in docs/features/support/whatsapp-support.md and live-test.md.

Live pilot preflight: CLI development DB connection returned ECONNRESET. Static
DB settings match primary/documents; no schema mutation or production query.
Account callback activation, real messages and native agent lifecycle remain open.

DB diagnosis: reproduced ECONNRESET before MySQL greeting; capacity exhaustion
not indicated (28/280 connections). All four support tables confirmed present.
Read-only diagnostic added at backend/scripts/diagnose-dev-db.cjs. External
terminal comparison and infrastructure logs still required; no fix claimed.

DB follow-up: direct-port pre-greeting resets reproduced with local PTY and
Windows TCP client. Working local alternative verified via signed Google Auth
Proxy on 127.0.0.1:13318 (dev instance only). Ignored support env updated with
private verified backup. Diagnostic exit 0: 3 connections/9 SELECTs passed;
minimal TypeORM initialize and support-table metadata passed. Proxy remains
running; local restart helper and limitations recorded in feature document.
No backend worker boot, schema mutation, production change or support activation.

Native Lychee feasibility check: live MCP guide read directly with existing key
(no permission/key change). since_last_inbound condition exists, but prior-message
and agent-outbound semantics need runtime checks. No close/reopen trigger in live
catalogue. All three support chats unassigned, so shared visibility after assignment
still unverified. UI tools failed to initialize. No account mutation or migration;
full evidence and acceptance cases recorded in feature document.
