# Simplified banking payment-purpose UI

Date: 2026-12-13. Branch: codex/onboarding-setup. Status: implementation and focused verification complete.

Scope: one banking list, shared column headings, exclusive mainly-business/mainly-
home controls; remove scope question/account proposals/custom account controls from
popup. Reuse PrimeNG checkbox and existing defaults/assignment APIs, preserving
permanent Source IDs, owner/business authorization and mixed-account data.

Affected UI: global onboarding bank step, incoming source refresh and assignment
readiness. Verify at1280x900 and390x844 in the same compiled browser session.
Backend/schema/provider imports/classifier unchanged. No whole-app build or backend
suite: Elazar explicitly requests narrowly relevant checks for this UI change.

Command (frontend): node node_modules/@angular/cli/bin/ng.js test --watch=false
--progress=false --source-map=false --browsers=ChromeHeadlessDesktop,ChromeHeadlessMobile
--karma-config=../.local-ai-dev/banking-purpose-ui/karma.cjs
--ts-config=tsconfig.setup-spec.json
--include=src/app/pages/agent-setup/setup.component.spec.ts
--include=src/app/pages/agent-setup/setup.render.spec.ts
Jasmine filtered to13 banking-purpose, owned assignment/readiness, live-update/form
preservation and actual dialog composition cases. CI=true disables local disk cache;
NG_BUILD_MAX_WORKERS=1; NODE_OPTIONS=--max-old-space-size=3072. Local run start/base:
.local-ai-dev/banking-purpose-ui/record.json. No external data operations.

Initial filter was interpreted as literal text:0 specs executed, exit1; not counted
as passing evidence. Corrected to regex syntax without changing assertions.
Focused run session51166:24 passed,2 failed (one case on each viewport).
Log: .local-ai-dev/banking-purpose-ui/tests-filtered.log.
Inspected failure: the new missing-defaults test asserted the assignment HTTP request
before ensureAccounts' async continuation; afterEach saw that same pending request.
Added fixture.whenStable after flushing defaults; kept all payload and persisted-
account assertions. Product sources unchanged after24 passes, including both real
render/layout checks. Targeted rerun session30521 selects only that missing-defaults
case in both viewports; log defaults-retest.log. This combines reused evidence with
a targeted rerun; it is not a full final-revision suite claim.

Final result: targeted defaults rerun passed2/2, exit0 (one per viewport), reusing
24 unchanged passing results. Combined coverage26 passing case/viewport executions.
Existing reactive-form disabled-attribute warnings remain; no assertions weakened.
No app build, backend suite, DB/schema/provider operation, main integration or push.
Final diff/whitespace reviewed. Changes committed locally on onboarding-setup.
