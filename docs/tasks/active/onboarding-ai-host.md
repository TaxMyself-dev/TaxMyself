# AI-only owner onboarding host — 2026-12-05

## Acceptance and implementation

Base commit 6739e72831840efc97a4aae5659ad37cd84335b7; continue existing codex/onboarding-setup worktree. No main integration, push or deployment in scope.

Only an authenticated current owner with granted AI-module access may instantiate the global onboarding popup. Missing or still-loading entitlement must fail closed; revocation must remove existing onboarding. Preserve owner/client-view isolation and allow later grants to work normally. Do not equate AI permission with automation consent.

Inspection found MyAgentService.context() already checks AI through AccessService and BillingStateService, while /agent/setup uses ModuleAccessGuard and settings already checks canAccessAi(). Backend SetupController uses AgentAiGuard. The app shell nevertheless instantiated SetupComponent unconditionally. Replaced that unconditional component with a small standalone permission host using the existing context. No new billing/role policy, backend authorization, schema, provider or classification change.

## Verification

`npx --prefix frontend ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup-host.component.spec.ts`: 3/3 passed, exit 0, real host template plus real MyAgentService and a child lifecycle probe. Cases cover absent/loading grant, grant/revoke lifecycle, signed-out and represented-client context. A duplicate invocation from frontend was canceled before test execution; not counted as passing/failing coverage.

Frontend `npm run build` (production configuration) passed, exit 0. Existing style/CommonJS/initial-size warnings remain (initial 3.31 MB against 2 MB warning threshold); no budgets changed. Local compilation only, no deployment or production requests. No backend tests rerun because runtime change is confined to root frontend composition. Existing root app.component.spec.ts is an obsolete Ionic starter fixture; the isolated host lifecycle test and full production build verify this change instead of rewriting unrelated tests.

No application server startup/shutdown, paid AI request, user/DB write, schema command, environment change or cloud operation performed. Existing route/settings/server permission checks were inspected, not claimed as new browser or HTTP acceptance tests. No main integration or GitHub push authorized by this request.
