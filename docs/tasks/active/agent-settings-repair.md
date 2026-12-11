# Repair missing settings for existing agent identities

- Status: READY_FOR_REVIEW_WITH_ENVIRONMENT_LIMITATION
- Date: 2026-12-10
- Worktree: C:/Users/user/Keepintax/TaxMyself-ai-chat-figma
- Branch: codex/ai-chat-figma
- Base revision: 4adbdbab
- Scope: user-approved existing-chat fix only; preserve backend/journey-timings.local.

## Acceptance and implementation

An existing actor/data-owner identity with no user_settings row must receive
database defaults during identity resolution. Existing identities, preferences
and cross-owner isolation must be preserved. An existing complete identity
performs no write; a concurrent initializer/manual save must not be overwritten.
New-user initialization remains transactional; failure must propagate.

The existing identity query now LEFT JOINs settings, avoiding an additional read
or unconditional write on normal requests. Both creation and repair share the
existing INSERT SELECT for the exact authorized actor/owner pair with a no-op
duplicate-key clause. No new endpoint, migration, accounting change or AI call.
No manual repair/live database write was executed. Deleted business/chat/memory
data is not restored. The backend must reload the rebuilt agent bundle.

## Focused verification

Changed package: backend/agent only. No frontend or Nest source changed, so their
builds/suites are not applicable. No paid eval, broad unrelated suite or shared
development-database mutation. The existing MySQL integration suite requires a
dedicated AGENT_TEST_DATABASE_URL; it was not pointed at the user's database.

Commands from backend/agent:

    npx oxfmt backend/shared/mysql/mysql-agent-clients.ts tests/backend/shared/mysql/mysql-agent-user-settings.test.ts
    npx vitest run --project unit tests/backend/shared/mysql/mysql-agent-user-settings.test.ts
    node node_modules/@typescript/old/lib/tsc.js --noEmit
    npm run build
    node ../scripts/check-agent-image.cjs

Formatter PASS; focused regressions 7/7 PASS (2.25 seconds, exit 0). Cases cover
missing-settings repair, preservation/no writes, new-user defaults initialization,
actor/owner separation, concurrent repair, error propagation and new-user rollback.
These tests use an in-memory SQL fixture; real MySQL transaction behavior is not
claimed from that fixture. Production SQL reuses the existing initializer.

Native typecheck/oxlint executables were previously blocked by Windows Application
Control in this unchanged environment. Use the installed TypeScript 6 JavaScript
compiler with unchanged strict settings. No native-policy bypass or dependency
changes. Scoped oxlint is not claimed as passing; formatter is a separate check.

Persistent logs/status (in Windows user TEMP):

- keepintax-settings-repair-tests.log
- keepintax-settings-repair-final.log
- keepintax-settings-repair-status.log

The final gates run sequentially. Do not repeat passing tests for documentation
edits. This fix does not authorize main integration, push or deployment.

## Final results

- TypeScript 6 strict check: PASS, exit 0 (09:23:31 local).
- Agent build: PASS, exit 0 (09:23:43 local).
- Shared runtime loader: PASS, exit 0, AGENT_IMAGE_LOAD_OK (09:23:51 local).
- All executable changes were consolidated before these final gates; no executable change afterward.
- Exact diff/whitespace review: PASS. No new Markdown links were added.
- Frontend/Nest builds, paid AI evals and live database mutation: not applicable/not run for this isolated package fix.
- Scoped oxlint remains environment-blocked as recorded above; it is not reported as a pass.
