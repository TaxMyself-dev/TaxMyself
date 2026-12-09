# Main AI menu: admin/demo visibility

Status: PUSHED. User requests hiding the main AI menu for non-admin/non-demo users.
Base: cb47601b2. Isolated worktree: .test-tmp/clean-hosted-checkout, codex/integration.
AppComponent's shared desktop/mobile menu now uses the existing onboardingContext
predicate: own AI entitlement plus ADMIN or backend-registered demo, no represented
owner. Ordinary AI entitlement alone does not render the item.
Scope: one menu condition, focused existing menu regression, topic documentation.
No backend, schema, billing, direct chat/API access or production change.
Verification: only ai-menu.spec.ts and frontend production build are applicable.

Focused menu regression: 1 passed, exit 0, using Angular test with ChromeHeadless,
--include=src/app/pages/ai/ai-menu.spec.ts and an ignored isolated test tsconfig.
An initial fixture failure (missing DocumentRetryMonitor provider) was corrected
by stubbing the unrelated background monitor. No application workaround added.
Frontend npm run build -- --configuration production: passed, exit 0; existing
style/CommonJS and 3.33 MB initial-budget warnings remain. No unrelated suites ran.
Main startup print-config verified frontend 4200/backend 3000/API localhost:3000
and synchronize=false. Remote/main remained cb47601b2 after fetch; main was clean.
Delivered source 23635e0d9 by fast-forward and atomic push of main/codex/integration;
local main, origin/main and integration hashes matched. No production deployment.
