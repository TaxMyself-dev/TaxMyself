# AI provider profiles and shared quotas

Status: LOCAL_COMPLETE; native type-aware lint blocked by Windows Application Control. No main integration, push or deployment authorized/performed.

Worktree: C:/Users/user/Keepintax/TaxMyself-ai-provider-quotas. Branch: codex/ai-provider-quotas.
Final base: local main 91f16a42c7a405786da4fad21e9dffcb36676532. Executable/test source snapshot: Git tree 89eaff4f37843098f9b1c098628fb6f53b3d5723 (d503451d plus the one inherited fixture property rename). Later changes are documentation only. Final local commit is the commit containing this record (git log -1).

## Acceptance and implementation

- Explicit anthropic/openai OCR profiles; one DOCUMENT_AI_PROVIDER switch after setup; no constant/default provider or model. AGENT_MODEL shared by relevant agent components, independent of OCR.
- Frozen OCR provider/model/group reaches the real transport. OpenAI adapter requires bundle protocol v2 and inspected image/page count, rejects a stale bundle/pool mismatch before paying. No legacy agent alias, task conversion or deletion. Existing saved results resume without paying again; legacy active agent work fails closed for operator review.
- Provider-specific quotas: Anthropic RPM/ITPM/OTPM, cache reads excluded and cache writes included; MAX_OUTPUT_TOKENS now reaches Anthropic's real cap. OpenAI single TPM + RPM/IPM at each HTTP attempt, conservative estimates separate from cap and actual billing. OpenAI cache usage is not a TPM refund. Model-specific cost attribution retained.
- Shared durable OpenAI pools use explicit model membership and existing namespaced JSON capacity rows, short FOR UPDATE transactions and DB time across consumers/instances. Same DB/config required for a real pool. Interactive/background 3:1 FIFO under contention, renewed waiter leases/cancellation, no fixed OCR percentage. Server concurrency stays independent. Streaming is not consumed/cloned; tool-loop steps admit separately; no new retry/fallback after ambiguous paid outcomes.
- Current OpenAI uses inspected: primary agent and auxiliary model requests, OCR, automatic classification, email link selection, monitor Responses client. Jev/TypeSafe/Soniox are separate. Lower model/project headers, reset and Retry-After update shared state. DB/config failure before send is marked unpaid, including SDK cause wrapping; paid network failures remain UNKNOWN.
- Complete env inventory/example, migration/rollback and read-only operator preflight: docs/features/ai-provider-profiles.md and backend/.env.ai-providers.example. 5000/5000/8192 are provisional/historical, not measured OpenAI capacity. Account-display quotas versus headroom and server concurrency distinguished. Mini limits/pool remain unverified and explicitly labeled.

## Base correction and preservation

Initial worktree creation incorrectly used origin/main dfe299f69d59d495b59210f5670f7fa376afa3c3 while local main was ahead. The error was found before delivery. Snapshot 7c68ed02 was rebased on verified local main 91f16a42 (feature branch only), yielding d503451d without conflicts. Queue wake/refill/fairness fixes, provisional FX and onboarding/profile changes from local main were preserved and semantically reviewed. One new main fixture still used estimatedOutput; it was changed to maxOutputTokens. Package manifests/locks were unchanged, so independent installs were reused. Final combined tests/builds were repeated on the corrected base; earlier 366/46/29/24 counts are diagnostic history and are not added to the final totals below.

Primary checkout remains on main at 91f16a42. Its pre-existing untracked backend/journey-timings.local was preserved. No integration into main occurred. The ignored backend/.env was copied once without overwrite and verified byte-identical to the source; both env files and all caches/builds are ignored. Missing ignored frontend/agent local env files were not invented. No servers started; no port override was needed.

## Verification commands and results

Tier: backend/shared infrastructure across Nest and ESM agent. No frontend change relative to final main base, so no frontend build/test. No app bootstrap, live AI or live DB. Database tests use serialized fake stores and mocked connection protocol; no actual MySQL contention or quota measurement claimed.

Dependencies: independent backend npm ci --legacy-peer-deps --no-audit --no-fund passed (1171 packages). Agent legacy-peer-deps attempt failed lock validation (Missing react); plain npm ci --no-audit --no-fund passed (724 packages). No manifests/locks changed. Existing peer/engine/deprecation warnings recorded in tool output. System Node was 24.13.0; final agent compiler/bundle used bundled Node 24.22.3:

```powershell
$node24='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-87-0_26.1130.87.0_x64__3k8sg7r9htsxt/dependencies/node/bin/node.exe'
```

From backend, combined final Jest (30 suites, 412 tests passed, exit 0, 87.663s):

```powershell
$env:AGENT_MODEL='gpt-6-luna'
$env:DOCUMENT_AI_ANTHROPIC_MODEL='claude-sonnet-4-6'
$env:DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS='8192'
node node_modules/jest/bin/jest.js --runInBand ai-quota agent-media-estimate document-ai ai-costs auto-classification.model.spec.ts link-policy.spec.ts documents-inbox-restore.spec.ts document-retry.service.spec.ts document-outcome.spec.ts document-recipient-extraction.spec.ts email-ai-outcome.spec.ts gmail-extraction-prompt.spec.ts protected-ai-boundary.spec.ts --testPathIgnorePatterns=mysql
```

From backend/agent, combined final Vitest (5 files, 24 tests passed, exit 0, 22.04s):

```powershell
$env:AGENT_MODEL='gpt-6-luna'
$env:AGENT_MAX_OUTPUT_TOKENS='8192'
$env:OPENAI_QUOTA_PROFILES='[{"group":"offline","models":["gpt-6-luna"],"rpm":5000,"tpm":2000000,"ipm":50000,"headroomPercent":0,"tokenRule":"max_input_output"}]'
node node_modules/vitest/vitest.mjs run --project unit --maxWorkers=1 tests/src/agent/tools/documents/document-analysis.test.ts tests/agent-cost-model.test.ts tests/src/agent/core/model/agent-openai-privacy.test.ts tests/src/agent/core/model/agent-model-retry.test.ts tests/backend/monitor/scoring/task-match-description.test.ts
```

Fixtures supply test-only env to the process, not files. Quota DB and HTTP are mocked. Logs containing synthetic UNKNOWN/abort/wake/FX errors are expected negative-path coverage, not live requests.

Final compiler/build checks (exit codes recorded after completion below):

```powershell
# backend
npm run build
node scripts/check-agent-build-context.cjs
# backend/agent
& $node24 node_modules/typescript/bin/tsc6 --noEmit
& $node24 scripts/build-agent.ts
```

Agent build-context check passed: 8 shared source files available. The default compiled Nest loader was also exercised offline; analyzeDocument, handleAgentHttpRequest and disposeAppRuntime exports were verified without app/DB initialization. Final post-rebase export/protocol check is recorded below. Both example provider profiles parsed via dotenv and capacityProfile successfully (no existing .env loaded).

Formatting: node node_modules/oxfmt/bin/oxfmt --check on the 13 changed agent files passed; new backend files formatted with the existing Prettier. Added local Markdown-link check passed (4 links); no repository-specific Markdown runner was found. git diff --check and staged diff check passed. Complete relevant source diffs reviewed; no secrets, env files, dependencies, build output or locks staged.

Native type-aware lint limitation: npm run fix -- <12 changed agent files> and npm run check -- <same files> could not spawn oxlint-tsgolint/win32-x64/tsgolint.exe (spawnSync UNKNOWN). Retrying with Node 24.22.3 did not change it. Direct tsgolint.exe --version, with no source input, confirmed Windows Application Control blocks the binary. No policy bypass, disabled rule set or lint-success claim. Formatting and full TypeScript checks are separate passing evidence; rerun native type-aware lint in an allowed environment before integration.

## Limits and rollout

No schema change, SQL application, data/task migration, paid provider request, real document extraction, production inspection/restart, main integration or push. There is no evidence that the real queue is empty; use the prepared read-only preflight and source-specific review. No measured accuracy, latency, cost, token saving or throughput. Project/workspace limits, mini quota membership, provider access and safe server concurrency need authorized operational verification. Existing Scheduler/Cloud Tasks and IAM settings remain necessary/unchanged. Retain the feature worktree/branch until separately approved integration and required cleanup.

Final corrected-base confirmations: backend npm run build exit 0; bundled Node24.22.3 tsc6 --noEmit exit 0 and scripts/build-agent.ts exit 0. Default compiled-loader check returned FINAL_OFFLINE_AGENT_PROTOCOL_EXPORTS_OK (protocol 2); both dotenv profiles returned FINAL_BOTH_ENV_PROFILES_OK; build-context check found 8 shared source files. CopiedEnvironmentUnchanged=True; primary main still 91f16a42 and only its original untracked journey-timings.local remains. Executable source is unchanged from the final combined 412/24 test snapshot; this final report/topic wording is documentation only.

## Later authorized live acceptance, 2026-12-02

The prior no-live-call verification boundaries describe initial development. Elazar subsequently explicitly requested end-to-end DEV testing and read-only production flag inspection. Both provider extractions passed on executable commit dd61edca; see [live DEV evidence](ai-provider-quotas-live-dev.md). No production changes, main integration or push. A helper-process teardown observation is recorded separately from extraction success.
