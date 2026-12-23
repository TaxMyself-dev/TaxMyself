# Two-business owner onboarding

- Status: INTEGRATED
- Branch: codex/two-business-onboarding
- Base commit: abc4bdeead15b1d5be3b63098014baf719fb894d

## Business outcome and acceptance

- [x] Introduce the primary business first and resume the first incomplete profile.
- [x] Require both approvals before shared banking and verify source assignments.
- [x] Keep results separate and require an explicit mailbox target for multiple businesses.
- [x] Preserve the single-business path.

## Scope and constraints

Owner setup controller, setup modal, document channels and focused tests.
No schema, production, provider contract, security policy or accounting changes.
Local feature only. Main integration and remote publication require separate approvals.

## Handoff

See docs/features/owner-onboarding-setup.md. Live OAuth, bank connection, database
writes and paid classification were not exercised. Existing background automation
processes all approved businesses. The explicit analysis remains business-scoped.

Backend from backend/:
- npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/feezback/feezback.controller.spec.ts
  Initial 23/24. Feezback passed 5/5. The masked-source fixture omitted provider metadata.
- npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts -t 'preserves connection identity'
  Reproduced on the base commit. Updated the fixture and exact expectations.
- npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts
  Final 19/19.

Frontend from frontend/:
- npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --include=src/app/pages/agent-setup/setup-document-channels.component.spec.ts
  Initial 138/142. The document channels spec passed on both screen sizes. Corrected a new test selector and async test timing. Setup component and render rerun passed 140/140 before adding legacy source checks.
- npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts
  Final 144/144 including legacy assignments and business-scoped result switching.
  Focused compilation only. No release or live checks.

## Integration

Local integration approved on 2026-12-22. Merge 64ba7ac0 preserves main
1fd4dda4 and feature 0f69c25e. Verified frontend 4200, backend 3000 and
http://localhost:3000/ API with no local overrides. Both original commands
above (two Jest suites and three Angular specs) passed on the integrated tree,
24/24 backend and 73/73 on each Chrome viewport. No release build, live
provider exercise, push or deployment.

## Follow-up on de69dd49

The results selector has been replaced by simultaneous per-business totals,
deduction estimates and category charts with a shared feed, progress and
additional groups. A previous approval no longer skips the next business
when proceeding through the introduction. The opening copy names the first
business even when both already have saved profiles.

From frontend/ run
`npm test -- --watch=false --progress=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts`.
Initial 140/144 exposed additional asynchronous waits on single-business paths.
After restoring single-business timing, 144/144 passed across both viewport
sizes, including the combined exempt/licensed fixture and repeat introduction.
No backend changes or live data checks in this follow-up.
