# WhatsApp support

## Scope and decision

Feature worktree: C:/Users/user/Keepintax/TaxMyself-whatsapp-support.
Branch: codex/whatsapp-support. Main remains isolated.

Elazar directed on 2026-12-09 that Lychee own the support process. Keep the
website WhatsApp button; remove backend support orchestration without affecting
the working document integration. Build native drafts, no activation here.

## Acceptance

- [x] Removed support state machine, persistence/outbox/polling, OTP and imports.
- [x] Removed support provisioning/migration scripts, without dropping DB tables.
- [x] Shared document integration/mail/proxy exactly matches baseline 88f1e8af.
- [x] Website button retains support number 0552610838 and shared UI component.
- [x] Created three native fields and two disabled Lychee automation drafts.
- [x] Both final drafts have no structural blockers or warnings.
- [x] Backend document regressions: 157 tests; proxy: 25 tests; backend build pass.
- [ ] Full native intake simulation / controlled phone acceptance.
- [ ] Verify last-message timing, ordinary close/reopen and shared visibility.
- [ ] Review/approve publication separately after the native checks.
- [ ] Local main integration only after Elazar's explicit integration approval.

## Delivery evidence

See docs/features/support/whatsapp-support.md for commands/results, native draft
IDs and exact gaps. JSON files beside that document are sanitized native config
snapshots and simulation evidence, not executable backend support code.

Existing development support tables remain unused; no schema/data mutation.
Removed obsolete ignored local support settings with a verified private backup;
shared document credentials/config and local development DB proxy preserved.
No messages, publication, production callback/deploy, main integration or push.
