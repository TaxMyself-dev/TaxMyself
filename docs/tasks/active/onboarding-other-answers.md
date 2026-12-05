# Onboarding Other answers — 2026-12-05

## Scope / acceptance

Continue codex/onboarding-setup in its existing worktree, fast-forwarded to verified current local main e48111579aa4eed93f3b0f70b55bfb1539a13955 (refreshed origin/main ac9e0eb952ec0047386777498958cd6bdbea58f4 remains an ancestor). Primary main/test/production are not modified by this task.

Add Other to the five fixed business choice groups, including conditional vehicle use. Selection reveals an editable shared input; blank custom detail cannot satisfy required answers. Exact text must round-trip through canonical persistence and reach read-only AI preview without being forced into a preset. Existing free text and mandatory VAT reporting cadence remain unchanged. No schema changes or live model/DB/provider calls are required.

## Implementation

- Optional additive *Other strings, allowed other choice, trimming/length/type validation and active-condition normalization.
- Existing text projections store/reload custom answers and preserve profile corrections/history; missing custom text blocks setup readiness.
- Shared buttons and inputs; preview availability requires custom details. No separate store or model inference added.

## Verification

Focused backend domain/controller/preview tests, actual dialog render test, component tests, Nest build and Angular production build selected. Final evidence follows below. No app servers started/stopped; no merge into main, push or deployment authorized for this new revision.

Deployment ordering: publish the backend before this frontend. The previous server strictly rejects the new *Other input properties. No rollout is performed in this task.

## Final evidence

All results apply to the runtime source committed with this note, based on e4811157; subsequent changes were documentation only.

- `npm ci --no-audit --no-fund` (backend): passed after preserving a partial locked dependency cache. Initial npm ls found the pre-existing installed google-auth-library 9.8.0 inconsistent with main's lockfile; first npm ci hit EPERM on the running server's Sharp DLL. Moved the exact verified partial node_modules directory to ignored `.test-tmp/backend-modules-in-use-20261205` and installed cleanly without stopping the existing server, changing manifests/lockfiles, or sharing dependencies. Retain the cache while that process holds the DLL.
- `npm ls --all` (backend): passed after clean install.
- `npx jest --runInBand --runTestsByPath src/agent-onboarding/setup.domain.spec.ts src/agent-onboarding/understanding-preview.service.spec.ts src/agent-onboarding/setup.controller.spec.ts` (backend): final clean-dependency run **45/45**, 3 suites, exit 0. Covers custom round trips, required details, inactive drafts, legacy input, malformed/oversized text, and exact preview source without profile writes. Earlier same 45 checks also passed before dependency repair; not counted twice.
- `npm run build` (backend): final clean-dependency build passed, exit 0. Earlier build evidence is superseded.
- `npx ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts` (frontend): first combined run 26/27 passed. Actual dialog render passed, including all custom inputs, editing and reverting to presets. The new component test initially omitted the initial HTTP fixture load, so it failed with pending GET/state unset. Corrected with await load; no production-source fix required.
- `npx ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts`: final affected component run **26/26**, exit 0. Combined evidence is 26 final component checks plus 1 unchanged passing dialog render; not a single final 27-case run.
- `npm run build` (frontend production configuration): passed, exit 0. Existing style/CommonJS/initial-bundle warnings, initial 3.31 MB versus 2 MB warning budget. Budgets unchanged. This was local compilation only, no production access/deployment.
- `git diff --check`: passed (line-ending notices only). Complete scoped diff reviewed.

No full application suite, paid model call, live database write, real OAuth/browser acceptance journey or cloud operation executed. No schema/migration, environment setting, accounting rule or provider contract changed. New answers extend only the setup request/projection contract. No merge into main, GitHub push, test deployment or production deployment in this task.
