# Classification preview for non-demo owners — 2026-12-06

User request: allow checking classifications for other AI-authorized users, not only the two demo identities. Work continues solely in codex/onboarding-setup. No onboarding-knowledge branch integration.

Acceptance: own-business preview in DEV without demo identity/flag; business-scoped latest transactions; AI and owner/delegation guards preserved; no classification/profile/rule/import writes or automatic model calls; navigation visible in business details for eligible non-demo owners.

Implementation: configured and actual keepintax-dev guard retained. Replaced fixture authority/ID filter with owner + selected-business/household/unassigned account query, latest 20 by date/id. Accounts linked to another business excluded. Unassigned account prompt still skips model. Snapshot/profile/permission revalidation before/after provider remains. Added independent server classificationPreviewEnabled capability for setup; synthetic connectors remain independently demo-fenced. Settings entry accepts owned business with AI and DEV-page flag. UI describes real transaction experiment. No schema or new secret/env setting needed for preview.

Verification in progress. Existing setup unit suite previously replaced the entire template with an empty template; now renders real template so the new non-demo button visibility assertion is meaningful. Initial frontend failure was the empty test template, not a confirmed application rendering failure. Automatic approval rejected removing that assertion; assertion retained and full template rendering restored.

## Final verification
- npm.cmd test -- --runInBand src/classification-preview/preview.service.spec.ts src/classification-preview/preview.domain.spec.ts src/classification-preview/preview.controller.spec.ts src/classification-preview/preview.model.spec.ts: 4 suites / 20 tests passed. Covers ordinary owner without demo flag/authority, owner+business SELECT contract, configured/actual DEV DB, permission and stale input boundaries. No provider calls.
- npm.cmd test -- --runInBand src/agent-onboarding/setup.controller.spec.ts: 13 tests passed, including non-demo independent preview capability. Separate focused run, not one combined 33-test suite.
- npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.classification-preview.spec.json --include=src/app/pages/classification-preview/classification-preview.page.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts: 40/40 passed with real setup template and retained button-visibility assertion. Existing reactive disabled warnings remain.
- npm.cmd run build (backend): exit 0 on final application code. Initial parallel attempt was cancelled due memory pressure and is not counted as passing. Only a test and docs changed after successful build.
- npm.cmd run build:dev (frontend): exit 0, existing 3.32 MB budget/CommonJS/style warnings, no thresholds changed.
- git diff --check: passed.
- Authenticated read of local running /api/agent-setup for existing Tamar DEV identity: HTTP 200, classificationPreviewEnabled true, syntheticConnections true. Confirms current local server advertises new capability. Non-demo behavior covered by service/API/UI fixtures; no real non-demo account/provider call was performed.

No schema changes, seed/reset, production changes, main integration, push or deployment. Local backend watcher already loaded capability; browser refresh required. Logs ignored under .test-tmp/preview-general-*.log. Source/target branch remains codex/onboarding-setup.

## Local configuration incident — 2026-12-07
Preview returned generic HTTP 503 when started through the normal local watcher. Its worktree backend/.env lacked AGENT_MODEL, OPENAI_QUOTA_PROFILES and AGENT_MAX_OUTPUT_TOKENS. Invoking the existing ai-config validators against parsed local configuration reproduced AI_CONFIG_REQUIRED: AGENT_MODEL, AI_CONFIG_REQUIRED: AGENT_MAX_OUTPUT_TOKENS and AI_CONFIG_JSON: OPENAI_QUOTA_PROFILES without provider calls. Both main/worktree .env target keepintax-dev and use the same API key (compared in memory, never printed).
Only the three missing non-secret AI settings were appended from the main checkout's existing local configuration into ignored setup backend/.env. Existing parsed settings verified unchanged; agentModel, positive output cap and openAiProfile(model) validation now pass. No code/schema/data/provider calls, server restart, deployment or push. Restart backend manually so dotenv loads the supplemented file; a successful paid classification has not yet been claimed. Manual preview helper imports only two of these settings, so normal startup must have all three in its worktree environment.
