# Onboarding bank pull recovery

Base 8f503450. Preserve full-run evidence on cached login and saved admin range imports. Allow a connected owner to retry failed or empty onboarding imports with the existing billing window and locking. Verify missing IDs and stale coverage can recover without bypassing readiness. Check scoped backend sync and controller tests and the setup template on desktop and mobile. No schema change, deployment, main integration or live bank operations.

## Implementation and checks

A cache hit restores the prior login snapshot with a current-run condition. Admin date and single-source imports preserve tagged outcomes, including when another pull finishes during the write. A connected owner can request a new bounded import after a failed or empty result. The existing poll remains authoritative. The endpoint accepts no target account or date input. No schema, accounting rule or provider contract change.

Tests use synthetic rows with successful bank and card statuses, missing source IDs, mismatched coverage, and existing cached expenses. They exercise a full retry with zero newly saved rows, readiness, later login, saved admin imports, an expired claim, empty results, impersonation and an in-flight pull. Provider and database I/O are simulated. No customer account was modified.

Focused verification from the checkout root, using Bash. Both packages used npm ci --prefer-offline --no-audit --no-fund. The temporary Karma config wraps karma.onboarding.conf.cjs, setting the frontend base directory, port 9916 and dots reporter.

```bash
(cd backend && ./node_modules/.bin/jest --runInBand --silent --runTestsByPath src/feezback/{onboarding-bank-recovery,cache-recovery,feezback-no-consent-retry,feezback.service.admin-date-range,feezback-sync-reliability,feezback-spouse,source-record-identity,feezback.service.direct-card,trial-history,feezback-review-regression}.spec.ts src/transactions/user-sync-state.service.spec.ts src/auto-classification/classification-telemetry.spec.ts)
(cd frontend && ./node_modules/.bin/ng test --watch=false --progress=false --ts-config=tsconfig.setup-spec.json --karma-config=/tmp/bpr-karma.cjs --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --include='src/app/pages/agent-setup/setup.component.spec.ts' --include='src/app/pages/agent-setup/setup.render.spec.ts')
(cd backend && npm run build)
(cd frontend && NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false)
git diff --cached --check
git show --check HEAD
```

Jest passed 173 tests in 12 suites. Angular passed 264 executions across desktop and mobile Chrome. The template test covers the retry action, double dispatch prevention and classification after a fresh readiness response. Existing Angular reactive-form disabled warnings were observed. The first Karma invocation used an unsupported --port argument and ran no tests. The config above replaced it.

Both builds passed. Angular reported stylesheet and initial bundle budget warnings and CommonJS optimization warnings. The compiled Nest module import, FeezbackService export and injected controller type were checked separately. Loading the compiled module initially failed when Multer could not create its generated directory in a read-only checkout. The metadata check passed with worktree write access. No production release checks or live banking calls were run.
