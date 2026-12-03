# Explicit AI settings in offline tests

- Branch: codex/ai-test-env
- Base: bc950295 (verified current main equals origin/main).
- Status: INTEGRATED_LOCAL_MAIN
- Cause: Jest has no dotenv/setupFiles hook; six mocked-provider suites still
  assumed model/output-token defaults removed by runtime-only AI configuration.
  Production fail-closed configuration is intentional, not a loader regression.
- Acceptance: the six failing suites run without loading backend/.env, contain
  explicit synthetic model/token settings, restore environment after each case,
  and retain provider-call, cancellation, timeout, refusal and no-retry assertions.
  Missing/invalid production configuration must still fail before provider calls.
- Scope: test fixtures and their documentation only. No global Jest AI defaults,
  application config fallbacks, local .env edits, providers, DBs or cloud writes.
- Plan: reproduce two representative failures; fix only affected fixtures; run
  all six suites plus AI config/provider contract suites and the Nest build.
  Do not rerun the unrelated full backend suite that takes tens of minutes.
- Baseline: two representative suites reproduced 7 failures / 8 passes in 46.475s
  using node_modules/jest/bin/jest.js --runInBand --runTestsByPath
  src/auto-classification/auto-classification.model.spec.ts
  src/documents/email-ai-outcome.spec.ts. Both failed with AI_CONFIG_REQUIRED.
  Evidence: ignored deployment-logs/ai-test-env-baseline.json.
- Independent npm ci completed; no dependencies shared with another worktree.
  Focused regressions: 8 suites / 68 tests passed in 89.251s with AGENT_MODEL,
  DOCUMENT_AI_ANTHROPIC_MODEL and DOCUMENT_AI_ANTHROPIC_MAX_OUTPUT_TOKENS
  explicitly removed from the runner environment. No dotenv import was added.
  Evidence: ignored deployment-logs/ai-test-env-focused.json.
- Required npm run build passed. Full backend suite skipped: the change touches
  six offline fixture files, and affected suites plus strict config/provider
  contract suites cover this boundary. No application implementation changed.
- Inherited invalid-value isolation check passed: 2 suites / 9 tests in 39.514s.
  git diff --check passed; local .env remains unchanged.
- No schema/accounting/runtime API/security contract changes. Main integration
  and push require separate owner approvals; this task does not authorize them.

## Verification commands

All commands ran in the isolated backend directory using Node v24.22.3.

```powershell
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/documents/document-outcome.spec.ts src/documents/document-recipient-extraction.spec.ts src/documents/email-ai-outcome.spec.ts src/documents/gmail-extraction-prompt.spec.ts src/document-ai/document-ai.execution.spec.ts src/auto-classification/auto-classification.model.spec.ts src/ai-quota/ai-config.spec.ts src/document-ai/anthropic-document.provider.spec.ts --json --outputFile=../deployment-logs/ai-test-env-focused.json
npm run build
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/auto-classification/auto-classification.model.spec.ts src/documents/gmail-extraction-prompt.spec.ts --json --outputFile=../deployment-logs/ai-test-env-inherited.json
```

The last command starts with invalid inherited values for all three AI variables.
The fixtures replace them with synthetic settings; original values are restored
after each case. Provider SDK/fetch calls remain mocked, not paid requests.
## Authorized local integration

Owner explicitly approved integration into local main, without pushing.
Main bc950295 fast-forwarded to feature 8f839b76; the same eight suites passed
68/68 tests on local main in 69.3 seconds with all three AI settings absent from
the runner environment. Evidence: ignored deployment-logs/ai-test-env-main.json.
Required effective local configuration was verified before integration:
frontend 4200, backend PORT=3000 and API http://localhost:3000/, no PORT override.
No deployment process was active. This integration-record update changes only
documentation; passing executable-tree evidence is retained. The completed clean
feature worktree is removed after privately backing up and hash-verifying its
ignored environment and three diagnostic reports. Branch/commits are preserved.
Remote push remains unauthorized pending owner's manual current-main check.