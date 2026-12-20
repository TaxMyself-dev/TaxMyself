# Restart an onboarding demo session

- Branch: codex/onboarding-demo-restart
- Base: bf9608cfc
- Scope: existing owner reset action and synthetic onboarding fixtures in DEV.

Preserve the regular demo reset, login, registration, owner authorization,
and existing provider protections. Clear old progress and reopen onboarding.
No schema, credentials, or production configuration changes.

## Verification

- Backend: Jest with --runInBand --runTestsByPath for demo-data.controller.spec.ts,
  connection.domain.spec.ts and connection.service.spec.ts. 43 passed, exit 0
  (session 45911, started 2026-12-20 22:58:07 +02).
- Frontend: ng test --watch=false --browsers=ChromeHeadless with local port
  9888 and --include=src/app/pages/agent-setup/setup-return.spec.ts. 9 passed,
  exit 0 (session 92432, started 2026-12-20 23:00:05 +02).
- npm run build in backend and frontend passed (session 73907, starts
  23:02:25 and 23:03:39 +02). Angular reported CommonJS and initial budget warnings.
- Logs: workspace verification/onboarding-demo-restart-*.log. Builds and tests
  used the same source inputs. No live demo account was reset.
