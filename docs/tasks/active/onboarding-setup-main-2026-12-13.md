# SETUP into local main — 2026-12-13

Approved by Elazar: merge onboarding-setup into local main; no push authorization.
Source:1bbc439e. Main before:afad9fcb. Merge:1f7b1ab2; no conflicts.
Eight source-side commits were absent from main, including DEV timing, clarification
corrections, persisted-discovery notifications and payment-purpose UI simplification.

## Verification selection and results

No changed-file overlap since common base c88953f5. Main independently changed
shared button/input templates, which the onboarding dialog consumes. Therefore
ran four directly relevant cases (business/home save/switch, missing internal
defaults, failure/inactive handling, real modal composition) at1280x900 and390x844.
Command (frontend): node node_modules/@angular/cli/bin/ng.js test --watch=false
--progress=false --source-map=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile
--karma-config=../.local-ai-dev/onboarding-main-integration/karma.cjs
--ts-config=tsconfig.setup-spec.json
--include=src/app/pages/agent-setup/setup.component.spec.ts
--include=src/app/pages/agent-setup/setup.render.spec.ts
Jasmine grep:/actual modal composition|saves business\/home|creates missing internal defaults|restores the previous usage/.
CI=true; NG_BUILD_MAX_WORKERS=1; NODE_OPTIONS=--max-old-space-size=3072.
Result:8/8 passed, exit0, session29052 on merged revision1f7b1ab2.
Log:.local-ai-dev/onboarding-main-integration/tests.log; exact start/end in record.json
and result.json alongside the log. Existing reactive-form disabled warnings persist.
No new whole-app build, backend suite, release verification or real bank/model run.
Focused Angular tests compile the changed template/TypeScript and direct consumers.
Earlier backend/timing/clarification/notification evidence remains scoped to its
recorded source inputs; no claim of a full-suite final-main run.

Verified all34 source-side backend/frontend blobs identical to SETUP after merge,
existing main history retained, and git diff --check passed. Pre-integration startup
probes confirmed frontend4200, backend3000, API http://localhost:3000/, development
serve configuration and synchronize disabled. No port overrides were changed.
The untracked backend/journey-timings.local was preserved byte-for-byte; SHA256
F07D0BF62E76EEDA977145A343A5C4B88D2155F4E76D6227D90FC052E947F7C3.
No local env, runtime state, dependencies, caches or test outputs staged.

## Retention and delivery

Keep onboarding-setup worktree: Elazar explicitly requested all future onboarding
work continue there. No worktree removal, main push, remote integration, deployment,
DB/schema operation or production access. Elazar must personally test current local
main and explicitly approve before any main push. This note changes documentation
only and does not require another application test/build.
