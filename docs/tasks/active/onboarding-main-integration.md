# Onboarding integration and shared TEST readiness — 2026-12-04

## Scope and revisions

Elazar explicitly authorized integrating local main, refreshed origin/main and the onboarding branch into local main. No main push is authorized until he personally tests the resulting main revision and explicitly approves that push. Shared TEST uses its own `test` branch; see `docs/operations/test-deployment.md` for its separate integration/push gates.

- Local main before integration: `9db06d9cb2cd36da0cd5d1713a4eef14cf77feb4`.
- Fetched origin/main: `ac9e0eb952ec0047386777498958cd6bdbea58f4`; already an ancestor of local main. Four local main commits retained.
- Feature local/remote: `2b727c73f1b31f011fb578b8ef5aacc3b451d42c`, `codex/onboarding-setup`.
- Merge: `git merge --no-ff --no-commit codex/onboarding-setup`; automatic merge without conflicts. Lockfile preserves main's earlier Google-auth dependency repair.

## Read-only deployed TEST / DEV DB audit

Inspected Cloud Run `taxmys16elf-dev`, project `taxmyself-prod`, region `me-west1`, ready revision `taxmys16elf-dev-00017-zhb`. This is the DEV service, despite the shared project name. TEST frontend build uses Firebase `taxmyself-5d8a0` and this DEV API. Both registered Cloud Run URL aliases identify the same service.

Connected using the actual deployed service credentials, guarded to `keepintax-dev` at the expected DEV host. Only SELECT/information_schema queries executed. Required onboarding/profile, bill/source, demo connection, automatic-classification and document-quota tables exist. `agent_onboarding_profiles.materials` is nullable TEXT; `bill.usageType` is non-null VARCHAR(16), default `unknown`; demo connection schema exists. No new migration is required for this integration. Synchronization is disabled. No schema or application data was changed.

Missing deployed variables (all available locally):

- `AGENT_MODEL`, `OPENAI_QUOTA_PROFILES`, `AGENT_MAX_OUTPUT_TOKENS`.
- `DOCUMENT_AI_PROVIDER`, `DOCUMENT_AI_MAX_CONCURRENCY`.
- `DOCUMENT_AI_ANTHROPIC_MODEL`, `DOCUMENT_AI_ANTHROPIC_LIMIT_GROUP`, `DOCUMENT_AI_ANTHROPIC_PDF_PAGE_TOKENS`, `DOCUMENT_AI_ANTHROPIC_IMAGE_TOKENS`, `DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS`, `DOCUMENT_AI_ANTHROPIC_HEADROOM_PERCENT`, `DOCUMENT_AI_ANTHROPIC_RPM`, `DOCUMENT_AI_ANTHROPIC_ITPM`, `DOCUMENT_AI_ANTHROPIC_OTPM`.
- `COMPOSIO_OUTLOOK_AUTH_CONFIG_ID`, `COMPOSIO_OUTLOOK_CALLBACK_URL`, `COMPOSIO_OUTLOOK_TOOLKIT_VERSION`.

Actual code validators reject the current missing AI/quota configuration and accept the proposed values. OpenAI, Anthropic and Composio API keys match the local configuration (compared in memory; values not logged). Outlook callback prepared using the deployed Gmail callback's HTTPS origin and `/integrations/outlook/callback`, rather than copying localhost. Toolkit version format is valid. Outlook frontend URL can use the existing Gmail frontend fallback. Existing frontend redirects and agent origin allowlist target TEST.

An ignored private `.test-tmp/onboarding-test-env-patch.json` contains only these 17 configuration values. It has NOT been applied. Apply as a partial update preserving existing env/secrets, never as a replacement env file. Publishing code alone will not fix these missing cloud variables; deployment excludes local `.env`.

## Verification on the merged candidate

- Backend and frontend: `npm ci --no-audit --no-fund` passed independently. Deprecation warnings observed.
- Backend: focused Jest `--runInBand --runTestsByPath` across 15 onboarding, preview, classification and demo suites: **204/204 passed**. Exact paths and command are recorded in `.test-tmp/onboarding-main-backend-tests.log` and JSON result.
- Backend: `npm run build` passed.
- Agent: `npx vitest run --project unit tests/src/agent/tools/profile/agent-profile.test.ts tests/src/agent/tools/profile/profile-model-context.test.ts tests/src/agent/core/agent/agent-prompt-snapshots.test.ts`: **25/25**, 3 files passed.
- Agent: `npm run build` passed.
- Frontend: `npx ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/*.spec.ts --include=src/app/pages/onboarding-demo-provider/*.spec.ts --include=src/app/pages/agent-onboarding/onboarding-invitation.component.spec.ts`: **52/52 passed**. Initial command without include filters failed because Angular discovered specs outside the narrow tsconfig; corrected test discovery, no source change.
- `node backend/scripts/check-agent-build-context.cjs`: passed, 8 shared files.
- `node docs/features/business-understanding/validate-cases.cjs`: passed, 19 fixtures/schema/bundled assets, zero model calls; not a model-quality evaluation.
- `scripts/tests/deploy-test.Tests.ps1`: reached **PASS: 74 checks**, no real cloud calls. Wrapper reported native LASTEXITCODE 7 left by an intentional failure test; the PowerShell assertions completed successfully.
- Main startup print-config: backend 3000, frontend 4200, API `http://localhost:3000/`, synchronization false. No development servers started/stopped.

Frontend `npm run build:dev` passed (exit 0), including optimized production mode/PWA with TEST API/Firebase. Initial bundle 3.30 MB versus 2 MB warning threshold; existing style/CommonJS warnings observed, no budgets changed. This is the deployment-target optimized build; a separate production-target build was not run. No paid model evaluations, real OAuth journey, browser smoke, provider import, shared DB writes or cloud deployment executed. Do not treat focused checks as the full application suite or manual acceptance.

## Worktree and delivery

Retain `C:/Users/user/Keepintax/TaxMyself-onboarding-setup`: active Nest watch/application processes still reference it (PIDs 19704, 9512, 2128 at inspection). Cleanup would disrupt the existing local server. No files or local environments removed; preserve feature branch and commits.

No GitHub push or cloud configuration changes performed. Main push remains gated on personal testing/approval. TEST integration, TEST push and deployment must use the dedicated test checkout and fixed DEV deployment targets.
