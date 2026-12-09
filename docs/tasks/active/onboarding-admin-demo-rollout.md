# Onboarding: admin/demo rollout restriction

Status: PUSHED. User requests onboarding only for administrators and registered demo users.
Base: b39fa3aee. Worktree: .test-tmp/clean-hosted-checkout, codex/integration.
Acceptance: ordinary owners with AI see no automatic modal/reminder or setup entry links;
direct new/legacy onboarding routes and setup/profile HTTP endpoints refuse them.
Administrators and registered demos retain onboarding only with own AI entitlement;
delegation/impersonation does not grant onboarding. Server uses persisted role/email
and the existing exact demo registry. Ordinary chat AI entitlement remains unchanged.
No schema, production access, provider calls or billing changes.
Checks: focused onboarding audience/guard/host/entry-point tests and package builds.
No unrelated feature suites.

Verification progress:
- Nest build passed (exit 0); emitted automation controller includes all three
  onboarding-only method guards added in the final source revision.
- Angular production build passed (exit 0), hash 1d8032981be0171c. Existing
  bundle/style/CommonJS warnings remain. No executable changes followed it.
- Initial frontend test invocation missed Angular CLI --include selectors and
  stopped at compilation (no tests executed). Corrected to exactly the host,
  MyAgent component and MyAgent service specs. The corrected launch then hit
  Windows Chrome GPU/permission denial; final run uses the same selectors with
  elevated execution. No application auth or test assertion was bypassed.
- Backend initial 12 audience tests passed; final 15-test source includes
  additional metadata checks for the three onboarding automation endpoints.
- Main launch configuration verified: frontend 4200, backend 3000, API
  http://localhost:3000/, synchronize=false. Integration checkout's ignored
  backend PORT=8080 is local-only and is not part of the diff.

Final checks: 15/15 backend tests and 23/23 frontend tests passed, exit 0.
Backend command: node node_modules/jest/bin/jest.js --runInBand --silent
--runTestsByPath src/agent-onboarding/onboarding-access.spec.ts.
Frontend command: node node_modules/@angular/cli/bin/ng.js test --watch=false
--browsers=ChromeHeadless --ts-config=.test-tmp/onboarding-rollout.spec.json
--karma-config=karma.admin-subscription-pricing.cjs with three explicit --include
selectors: src/app/pages/agent-setup/setup-host.component.spec.ts,
src/app/components/my-agent/my-agent.component.spec.ts,
src/app/components/my-agent/my-agent.service.spec.ts.
Chrome executed actual host/entry visibility and route-guard cases. Existing
reactive-form disabled warnings remain. Classification preview mock updated for
its new presentation predicate; its unrelated model/flow suites were not run.
Nest npm run build and Angular npm run build -- --configuration production passed.
Reviewed diff and CRLF-aware diff check passed. No dependencies, env, caches or
ignored validation logs staged. No live-account browser test or deployment.

Delivered 35bd44b80 by fast-forward to main and atomic push of main and
codex/integration. All three refs matched after push. No deployment.
