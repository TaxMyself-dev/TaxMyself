# Email history import

Status: VERIFIED — integrated into local main; not pushed
Base: 1b5b77713bb765223f1c3614d408eddb9464fe26 (verified local main; origin/main is an ancestor).
Worktree: C:/Users/user/Keepintax/TaxMyself-email-admin-history

Acceptance: Owner initial/manual date windows start January 1 of the current Israel calendar year. Admin can list a selected client’s Gmail/Outlook mailboxes and pull selected mailboxes from any valid historical date through today. Authentication and real-actor admin authorization are mandatory; mailbox ownership is verified against the explicit client. Historical pulls preserve initial-import and nightly cursors. No live mailbox/DB calls, schema changes, main integration or push.

Verification: focused backend service/controller and frontend dashboard tests, Nest build and Angular production build. Review full diff and whitespace. No external provider contract or environment changes required.

Verification evidence (candidate based on 1b5b7771):

- Backend tier: service/controller/domain. `npm test -- --runInBand --runTestsByPath src/integrations/services/gmail-sync.admin-history.spec.ts src/integrations/services/gmail-sync.service.spec.ts src/integrations/integrations.controller.spec.ts src/integrations/services/gmail-sync-cron.service.spec.ts`: exit 0, 4 suites / 48 tests passed. Error logs in negative-path cases are expected.
- `npm run build` in backend: exit 0 (Nest).
- Frontend tier: component behavior and API consumer. `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.email-admin-history.spec.json --include=src/app/shared/clients-dashboard/clients-dashboard.component.spec.ts --karma-config=karma.email-document-links.conf.js`: exit 0, 7 tests passed, ChromeHeadless 158. The existing view-as network-failure case logs its simulated error.
- The first frontend test attempt stopped at compilation (Buffer/console Node types missing); no tests passed in that attempt. The isolated config now includes jasmine and node types. No application dependency changes were necessary.
- Both worktree packages installed independently with `npm ci --no-audit --no-fund`. Frontend npm reported its existing Node engine declaration (^20.11.1) against installed v24.13.0; package installation succeeded.
- `git diff --check`: exit 0. Reviewed controller guard metadata, real-actor AdminGuard, explicit target ownership lookup, safe account response, date validation/query construction, durable MANUAL completion semantics, legacy cursor preservation, shared form controls, and mailbox-selection error states.
- Broader application suites were not run: changes are isolated to email date orchestration and the admin dashboard consumer. No live provider, OAuth, DB, schema, production, or actual import was exercised. No development servers were started.
- No additional environment variables or scheduler changes are required. Existing email-provider/import runtime dependencies still apply.
- Manual check remaining: signed-in admin opens the envelope action for a client, selects an available mailbox, enters an old fromDate, and verifies background-run progress/results with that client. Automated tests do not claim this live end-to-end check.
- Main integration and any push remain pending the user's separate explicit approvals. Main was left clean at 1b5b7771. The feature worktree is attached to this chat.

- Final Angular production build: `npm run build -- --configuration production`, exit 0, hash 194960d4691c1b26, 41.165 seconds. This final build ran after all executable/UI refinements. The earlier cold build also passed (270.896 seconds) but is not used as final-source evidence. Warnings: unused InboundEmailComponent import, size budgets in unchanged styles/initial bundle, and CommonJS dependencies; no compilation errors. Full final output is saved outside Git in the chat workspace output/email-admin-history-final-frontend.log.

## Connected mailbox checkboxes follow-up

User requested the same checkbox-list interaction as the owner import popup, hiding disconnected accounts and adding Select all / Clear selection. Reused existing PrimeNG checkboxes and application text buttons; no shared-control or backend changes. Connected running accounts remain visible and disabled. The existing individually authorized endpoint is called for every selected mailbox; per-mailbox failures are retained as the selection for retry, while successful starts are removed.

Base: cca4b721. Frontend component-behavior tier. Focused command unchanged: `npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.email-admin-history.spec.json --include=src/app/shared/clients-dashboard/clients-dashboard.component.spec.ts --karma-config=karma.email-document-links.conf.js`: exit 0, 9 tests passed. Coverage includes disconnected-account filtering, select all/clear/individual toggles, zero selection, invalid dates, multi-mailbox starts, partial failure, and retrying only failures. Previous backend 48-test and Nest-build evidence is reused because backend inputs did not change. No live account calls or browser end-to-end checks were performed.
- Follow-up final verification: `npm run build -- --configuration production` exited 0. The build retained the previously observed unused-import, size-budget and CommonJS warnings; no compilation errors. Logs: chat workspace output/email-admin-checkboxes-tests.log and output/email-admin-checkboxes-build.log. `git diff --check` passed. No main integration or push.

## Approved local main integration — 2026-11-28

Elazar explicitly approved local main integration and prohibited a GitHub push. `git merge --ff-only codex/email-admin-history` advanced clean local main from 1b5b7771 to 52037bbe without conflicts. Both feature commits were reviewed with `git show --check`; the combined diff and guard/ownership/date/cursor boundaries were reviewed. No external, schema, data or accounting changes were introduced by integration.

Pre-integration effective local configuration was verified using `node frontend/scripts/start-local.js --print-config` and `node backend/scripts/start-watch.js --print-config`: frontend 4200, backend 3000, API http://localhost:3000/, synchronize disabled. No relevant process port override was set.

The selected checks were rerun in the primary main checkout at 52037bbe (same exact commands as above): backend Jest exit 0, 4 suites / 48 tests; Nest build exit 0; focused ChromeHeadless exit 0, 9 tests; Angular production build exit 0. The browser launcher warned during teardown but the runner exited successfully. Existing unused-import, size-budget and CommonJS build warnings remain. Full integration logs are outside Git in the chat workspace output/email-admin-main-{backend-tests,nest-build,frontend-tests,angular-build}.log. Broader suites and live imports were not run. Subsequent changes in the integration-record commit are documentation only, so executable test evidence is reused.

Cleanup audit: C:/Users/user/Keepintax/TaxMyself-email-admin-history remains clean on branch codex/email-admin-history at 52037bbe, fully contained in local main. The worktree is retained because active frontend 4200 and backend 3000 development servers are running from it. Removing it would disrupt the user's running session. No worktree or branch was deleted, no private files were removed, and no backup/removal was needed. Storage recovered: none. No server was stopped or restarted.

No push was attempted. The manual-main-test and push approval gates remain outstanding; source integration does not authorize deployment. The active task record remains until remote delivery is separately authorized.
