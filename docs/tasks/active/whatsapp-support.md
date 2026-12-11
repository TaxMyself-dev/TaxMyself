# WhatsApp support

## Scope and decision

Feature code integrated into local main; feature worktree deregistered.
Branch codex/whatsapp-support and its commits are preserved. No push performed.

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
- [x] Local main integration explicitly approved and completed.

## Delivery evidence

See docs/features/support/whatsapp-support.md for commands/results, native draft
IDs and exact gaps. JSON files beside that document are sanitized native config
snapshots and simulation evidence, not executable backend support code.

Existing development support tables remain unused; no schema/data mutation.
Removed obsolete ignored local support settings with a verified private backup;
shared document credentials/config and local development DB proxy preserved.
No messages, publication, production callback/deploy, main integration or push.

## Local integration checkpoint — 2026-12-09

Elazar explicitly approved local main integration in this chat. Prepared code
candidate 2a505593 includes GitHub main ad0efa33, verified with the GitHub
connector after two CLI fetch attempts failed with ECONNRESET. The original
pre-update frontend build was cancelled; it is not passing evidence.

Final combined candidate: `npm.cmd run build` in frontend passed (exit 0),
with existing 3.33 MB initial-budget and CommonJS/style warnings. No source
changes after that build; this checkpoint is documentation only. Static button
contract/number checks passed; browser visual acceptance remains pending.

Backend source, dependencies and document proxy match origin/main exactly, so
unrelated backend/billing suites were not rerun. The earlier 157 document tests,
25 proxy tests and backend build belong to the earlier removal revision, not a
full test run of newly inherited main changes. Diagnostic script `node --check`
and `git diff --check` passed on the integration candidate.

Primary local launch settings verified before integration: frontend 4200,
backend 3000, frontend API http://localhost:3000/. Feature-only 4201/3001 settings
are ignored local files and excluded from Git. Both checkouts were clean.
Four unique ignored files (env, local port/generated environment, local log)
were copied to a private backup outside Git and SHA-256 verified. Worktree
cleanup follows the explicitly authorized integration; branch/commits preserved.
No push, deployment or Lychee activation is part of this operation.

## Local integration completed

Local main fast-forwarded to 1b5d9488 after the combined frontend build passed.
Its executable tree matches built code candidate 2a505593 exactly. The commit
following this note is documentation only; no tests/builds repeated for it.
Main local ports remain frontend 4200/backend 3000 with API localhost:3000.

Git worktree remove ran without force and removed the source/dependencies and
worktree registration, but returned Permission denied on the final empty folder.
A guarded nonrecursive removal confirmed an OS process lock. That empty folder
is retained; no unknown user process was stopped. The branch is preserved and
all four unique ignored files have a SHA-256 verified private backup outside Git.
Storage recovery was not measured. Native Lychee acceptance/publication remains
separate, with both automations disabled. No push or deployment performed.

Cleanup follow-up: the Windows lock had released by the next requested check.
The verified empty leftover directory was removed non-recursively, without force
and without stopping any process. Its previous lock owner cannot be established
after release. Final path-absence and clean-main checks passed; no application
code or main server process was changed. No application tests/builds repeated
for this documentation-only update; no push performed.
