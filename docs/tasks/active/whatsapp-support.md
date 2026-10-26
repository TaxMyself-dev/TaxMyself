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
- [ ] Integrate durable support routing with the existing shared Lychee ingress.
- [ ] Implement registered-email OTP with durable limited single-use challenges.
- [ ] Prepare unpublished Lychee configuration and validate shared visibility.
- [ ] Test end-to-end using an explicitly authorized phone and test environment.

## Scope and constraints

No duplicate Lychee client/webhook. No main modification, push, production data,
live automation activation or outbound messages. Schema needs explicit approval.
No AI agent. Existing document worktree is read-only to this task.

## Handoff

- Result: first implementation checkpoint; remaining persistence and live integration
  require schema approval and restored Lychee browser/write access.
- Validation: recorded in docs/features/support/whatsapp-support.md after final checks.
- Schema / production / security / accounting / external impact: no schema execution,
  no runtime security change, no accounting change, no external account mutation.
- Manual checks: confirm navigation on desktop/mobile and both-account visibility;
  do not release support entry until shared workflow router is integrated.
