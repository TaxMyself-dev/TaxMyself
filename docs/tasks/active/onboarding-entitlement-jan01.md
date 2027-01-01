# AI owner access on Home · 2027-01-01

W1, codex/onboarding-entitlement-jan01, owner shmuel-ai-01a2d066.
Base 587012d2eea3232e02a320c0a8884df15d43c4c2. Local feature work only.

## Acceptance and scope

- Remove the frontend rollout from every environment. Use the signed-in owner's
  AI module grant for chat, chat warmup, AI setup links, the legacy editor,
  classification preview access to setup, activity, Home progress and refresh.
  Keep the basic owner introduction available without AI. Continue to exclude
  represented clients from these owner controls and preserve webinar restrictions.
- Re-evaluate Home after a late entitlement arrives even with no local mail IDs.
  Verify that active work restores the pinned introduction period and polling,
  quick results survive arrival, leaving while active does not acknowledge, and
  leaving after completion acknowledges. Stop polling once settled.
- Use the real production environment replacement with local mock HTTP. Exercise
  a regular owner, delayed permission, a one-hour wait at the connected mailbox,
  a 45-minute absence and a return, fast and slow completion, and loss of access.
  The backend test covers recovery during the one-hour pre-click pause, reuse of
  staged work and the inactivity clock reset on launch.
- Keep server authorization, schema, accounting, external contracts, production
  data, release configuration and background processing unchanged. The browser
  now trusts module access for chat even for complimentary full grants whose
  subscription status alone would have excluded them. The server checks the
  actual actor's AI module.

## Verification

Frontend service/state/guard tier with affected consumers. Production build
because the environment replacement and shared access boundary affect the
production bundle. No full release suite, deployment or live user flow.

- Backend commit 29eca01f1d6149e21b6ad8e7683983d44386b267. The manager ran
  `node_modules/.bin/jest --runInBand --runTestsByPath src/integrations/services/onboarding-mail.service.spec.ts src/email-intake/email-worker-scope.spec.ts src/shared/onboarding-isolation.spec.ts src/reports/home-mail-run.spec.ts src/reports/home-beta.spec.ts`
  in backend. Initial 85/86, then an immutable fixture correction and 10/10 on the
  affected onboarding-mail.service.spec.ts. Combined evidence covers 86/86.
- In frontend, `npm run build -- --configuration production` succeeded (exit 0,
  hash e229150b564f9920). Warnings include a 4.12 MB initial bundle against
  a 2 MB warning threshold, component style sizes, CommonJS and an unused import.
- `npm test -- --configuration onboarding-production --browsers ChromeHeadless`
  uses the production environment replacement and the existing chat test
  compiler settings. An initial five-file diagnostic passed 252/254. The two
  new tests were corrected to wait for setup initialization and expect the final
  settlement refresh. Adding chat tests required the chat suite's TS config
  because the default spec config rejects third-party AI SDK declarations
  (TS2315, TS2307). No application code or diagnostic thresholds changed for that.
  Final seven-file run passed 275/275, exit 0. Karma emitted form-control
  warnings and an existing specification without explicit Jasmine expectations.
- `git diff --check` and a staged diff scan for new Ionic usage passed.
  No uncommitted changes are required for this handoff.

WORKER_COMPLETE. Awaiting independent manager review and explicit main approval.

## Local integration on 2027-01-01

Shmuel approved resolving the conflict, testing and merging 59e6ec2c5 into
local main 611577d41 only. Both feature commits stay in the merge ancestry.
The Home spec keeps the new cache navigation tests and accepts the regular
owner entitlement signal. Production code merged cleanly. Home bypasses the
cache on onboarding arrival and intro reads. A late grant triggers a load.
A completed server snapshot already contains final data. The long scan test
checks the stored result and absence of an immediate or delayed duplicate
read, plus success, period and acknowledgement.

- Backend `node_modules/.bin/jest --runInBand --runTestsByPath src/integrations/services/onboarding-mail.service.spec.ts src/email-intake/email-worker-scope.spec.ts src/shared/onboarding-isolation.spec.ts src/reports/home-mail-run.spec.ts src/reports/home-beta.spec.ts` passed 86/86 on the combined tree. Only a frontend test and documentation changed afterwards. Backend changes are test-only.
- Frontend `npm test -- --configuration onboarding-production --browsers ChromeHeadless` first disconnected on a Chrome ping timeout. Retry passed 279/280 and exposed the obsolete extra request expectation. After the correction 280/280 passed using simulated HTTP.
- Main `node scripts/start-local.js --print-config` from frontend, serve settings, listeners and backend environment confirmed 4200/3000 and http://localhost:3000/ without port overrides.
- No new Ionic references. No schema, backend runtime, accounting or external contract changes. No deployment or push authorized.
- Frontend `npm run build -- --configuration production` passed (61184758771518ae) with warnings including 4.12 MB initial bundle against 2 MB warning budget. No full release suite or live production test.
