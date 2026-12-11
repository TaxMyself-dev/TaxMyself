# Chat customers and document drafts

Status: LOCALLY INTEGRATED — main e4b0258a; no push authorized
Base: cbaad237afeccd70757904fab3a95253b1eb5de4 (clean local main; origin refreshed, local main includes 18 authorized local commits).
Branch: codex/agent-document-drafts
Worktree: C:/Users/user/Keepintax/TaxMyself-agent-document-drafts

## Acceptance
- All customer screens and chat use the effective owner's entire customer list, independently of issuing business.
- Standalone customer creation with duplicate detection and explicit approval.
- Seven document types supported by draft-only tools, deterministic calculations and missing-field questions.
- Existing draft service, optimistic versions, ownership and module/write checks reused.
- Recipient email preference restored and direct chat-to-editor navigation preserves existing work confirmation.
- No agent issuance, PDF, accounting or sending capability. No main integration or push.
- Focused backend/agent/frontend tests and package builds; document exact results and limitations.

## Scope
Keep the legacy client business column as inert compatibility data; no destructive data migration. Existing issued snapshots remain unchanged. Dedicated dependency installs. No database boot/migrations or production calls.

## Delivered
- Owner-wide customer list in backend, editor, customers page and agent; standalone approved customer creation through ClientsService; legacy column retained without customer data migration.
- Four domain tools for customer creation and draft preparation/read/save; existing draft service and actor/owner/module/write boundaries; durable transactional operation receipts; no issue/send capability.
- Seven document types, required/invalid field feedback, deterministic editor-compatible calculations, actual line/payment issuance DTO compatibility tests.
- Persisted draft handoff card, authenticated direct editor entry, current-work replacement confirmation, canonical email preference and expanded-field restoration, incomplete-row issuance guard.
- Manual additive SQL only: backend/scripts/migrations/2026-11-26_agent_document_operations.sql and docs/redesign/cutover.sql. No database mutation, application boot against a database, provider call, issuance or email performed.

## Verification evidence (2026-11-26, feature working tree)

All commands run inside this worktree; package working directories are stated. No claim of a full repository run on the final commit is made. Passing evidence is reused for unchanged inputs.

### Backend
Working directory: backend.
- `npm test -- --runInBand --runTestsByPath src/clients/clients-owner-scope.spec.ts src/agent-harness/agent-document-input.spec.ts src/agent-harness/agent-documents.service.spec.ts src/documents/document-drafts.service.spec.ts src/agent-harness/agent-books.service.spec.ts`: 5 suites, 94 tests passed, exit 0. This preceded the final row docType/issuance DTO assertions.
- After that correction: `npm test -- --runInBand --runTestsByPath src/agent-harness/agent-document-input.spec.ts src/agent-harness/agent-documents.service.spec.ts src/documents/document-drafts.service.spec.ts`: 3 suites, 52 tests passed, exit 0. The other 42 passing tests' inputs are unchanged. New line/payment cases run actual class-validator DTO validation for all seven document types, without issuing anything.
- `npm run build`: final Nest build passed, exit 0. New backend files were then formatted with Prettier only; no subsequent executable changes.

### Agent
Working directory: backend/agent.
- `npm test -- --maxWorkers=2`: 71 files passed, 3 skipped; 385 tests passed, 22 skipped, exit 0. MySQL/external prerequisites are not asserted as executed. A subsequent unused fixture parameter was renamed and documentation formatted; runtime semantics unchanged.
- `npm run typecheck`: passed, exit 0, with Effect suggestions in untouched files.
- `npm run build`: passed, exit 0.
- `npm run check`: formatting passed for all 350 matched files; type-aware lint could not execute tsgolint.exe. Direct diagnostic reported: "An Application Control policy has blocked this file." No policy bypass or weakening was attempted. Full lint is NOT passing and remains an environment limitation.
- Prompt/tools snapshot differences were reviewed before updates. The added customer tool initially exceeded the existing 20,000-character eager-tool budget; moving it into the deferred documents namespace fixed this without changing the threshold. Full unit tests include the budget checks.
- First parallel full unit run also timed out in two unchanged tests; limited worker concurrency resolved them. No timeout thresholds changed.

### Frontend
Working directory: frontend.
- `$env:NG_BUILD_MAX_WORKERS='2'; npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.agent-document-drafts.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --include=src/app/pages/dev-agent/dev-agent-chat.spec.ts --include=src/app/pages/dev-agent/dev-agent-startup.spec.ts --include=src/app/pages/book-keeping/clients/clients-owner-scope.spec.ts --include=src/app/components/add-client/add-client.component.spec.ts --progress=false`: 83 tests passed, exit 0.
- `$env:NG_BUILD_MAX_WORKERS='2'; npm run build -- --configuration production --progress=false`: passed, exit 0. Warnings include initial bundle 3.16 MB vs 2 MB warning budget, style warning budgets in unchanged pages, and CommonJS dependencies. These were not classified as reproduced baseline failures; the build succeeds.
- An initial test command omitted Angular --include selectors and failed compilation while trying to load specs outside the narrow tsconfig. No tests passed in that invocation; the explicit six-file invocation above fixes selection.
- An initial production build ended with exit 1 without a diagnostic while other heavy checks ran; the final bounded-worker build above passed.

### Review and remaining checks
- Git diff reviewed for tenant scope, trusted actor/source, transaction boundaries, idempotency, exact draft version and allowed file scope. git diff --check passes.
- backend/.env copied from primary checkout without content output; ignored by Git. No shared node_modules. No servers launched, so no port collision. Suggested future isolated ports: frontend 4226, backend 3026; configure effective API URL before a live run.
- No paid/model conversation eval, live MySQL concurrency verification, visual/manual browser run or end-to-end issuance/email test was performed. The additive SQL must be applied manually to the intended development database before live chat writes.
- Preserve the feature worktree for review. No local main integration, remote push or deployment authorized/performed. Main-integration and personally-tested-main push approval gates remain binding.

## Authorized live verification follow-up — 2026-11-26

The user explicitly authorized applying the SQL and a live development browser journey, superseding the initial no-database-operation scope for this verification only. Applied and verified the ledger DDL on keepintax-dev; no production database touched.

PASS: real chat created marked customer 17 only after approval, asked required receipt details and the email question, saved draft 4/version 1, then opened it in the document editor with the expected customer, item, cash payment and checked email preference. Independent database audit passed all 10 assertions, with zero issued documents for the marker and exactly two operation receipts.

Full evidence and exact setup are in docs/features/agent-document-drafts-live-verification-2026-11-26.md. The tested executable revision is d6033d94; this follow-up changes documentation only. No issue/send action, main integration or push was performed. Keep the worktree and marked draft for user review. Type-aware lint remains Windows-blocked.

## Customer intake instruction update — 2026-11-26

User authorized a model-instruction/tool-description change only, with no deterministic conversation sequence and no main integration. Replaced unconditional early lookup language with the purpose of identification and duplicate prevention. A bare creation request warrants asking who the customer is; a meaningful identifier warrants a targeted lookup. Optional contact/tax details are useful for future documents and delivery, offered once when only a name is supplied, with explicit name-only requests and declined offers respected across turns. Existing data and approval controls are unchanged.

Aligned agentSupportedCapabilities, the domain instructions, createClient/listClients descriptions and the legacy optional businessNumber field description. The field's accepted type/pattern/optionality are unchanged; no runtime state flag, route, action gate, schema requirement or tool execution logic was added.

Verification in backend/agent on the feature working tree:
- Reviewed source and snapshot differences before updates; the initial 29-test diagnostic failed only the two expected prompt/tool snapshots.
- npm test -- tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/src/agent/core/agent/agent-tool-schemas.test.ts tests/src/agent/tools/books/document-tools.test.ts tests/src/agent/tools/books/books-tools.test.ts tests/evals/harnessing/agent-harness-tree.test.ts --maxWorkers=2 --update: 40 tests passed, 2 snapshots updated.
- After aligning the capability line: npm test -- tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/evals/harnessing/agent-harness-tree.test.ts --maxWorkers=2 --update: 25 tests passed, 1 instruction snapshot updated. Other checks' inputs are unchanged.
- npm run typecheck and npm run build passed. Confirmed the generated agent-http.mjs contains the final instruction, capability and tool-description text.
- git diff --check passed. Broader backend/frontend suites were not repeated because no execution logic, UI or data contract changed. The previously documented Windows block of type-aware lint is unchanged and was not retried.
- No new paid model eval or live conversation test was run for this wording update; structural tests do not establish model behavior. The prior live journey remains evidence for the feature plumbing, not the new optional-details conversation.
- A content-identical watcher notification did not restart the cached server. Verified the process ancestry of the isolated backend listening on 3026, stopped only that worktree watcher/server chain, then started scripts/start-watch.js hidden from the same backend directory with SKIP_BOOT_SEED=true. The ignored port config and DISABLE_SYNCHRONIZE safeguard are retained. No source-content change, main integration or push.

## Document date and item quantity defaults — 2026-11-26

User requested today's document date and item quantity 1 by default. Updated the model's document instructions and both preparation/save tool descriptions. Today comes from the current turn's server-provided time in Asia/Jerusalem, not a hardcoded date. Explicit or established values take priority; existing draft values are preserved during edits. The document date does not imply payment receipt or payment date. Defaults are applied without asking for confirmation. No conversation state machine, backend validation change, schema/data mutation, or frontend change.

Checks (backend/agent): initial diagnostic failed only the two expected snapshots; reviewed the source/snapshot changes. npm test -- tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/evals/harnessing/agent-harness-tree.test.ts tests/src/agent/tools/books/document-tools.test.ts --maxWorkers=2 --update passed 28 tests with two updated snapshots. npm run typecheck and npm run build passed. Full type-aware lint remains subject to the previously recorded Windows application-control block and was not retried. No new live model conversation eval was performed for this wording-only change. Broader backend/frontend suites were not repeated because execution logic is unchanged.

Built the agent bundle. The restart check found that the previous feature server was no longer listening on 3026, so no processes were stopped. Verified the port was free and started the isolated watcher with the existing ignored port configuration, SKIP_BOOT_SEED=true and the standard DISABLE_SYNCHRONIZE safeguard. No main integration or push.

## Payment app failure diagnosis and fix — 2026-11-28

User reported that the agent could not set a payment method. Read a bounded sample of the latest development draft tool calls without changing database records. The relevant stored calls used paymentMethod=bit/appName=ביט and paymentMethod=ביט/appName=Bit; the backend returned only missing paymentData[0].paymentMethod. The supported editor contract is paymentMethod=APP/appName=Bit, which was absent from the original unconstrained string descriptions.

Fixed the property descriptions and normalized recognized app aliases at the backend serialization boundary. Unknown categories stay blocked and return explicit accepted-category/example guidance; conflicting app identities are not silently chosen. Kept tool input strings compatible with stored history instead of narrowing them to an enum that would invalidate the failed historical conversation. No schema migration or customer/draft data mutation; no main integration or push.

Verification:
- backend: npm test -- --runInBand --runTestsByPath src/agent-harness/agent-document-input.spec.ts src/agent-harness/agent-documents.service.spec.ts — 39 tests passed, exit 0. Covers observed Bit variants, other known app labels, all five existing categories, contradictions, unknown categories, and missing amount/date preservation. npm run build passed.
- backend/agent: npm test -- tests/src/agent/tools/books/document-tools.test.ts tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/src/agent/core/agent/agent-tool-schemas.test.ts tests/evals/harnessing/agent-harness-tree.test.ts --maxWorkers=2 --update — 31 tests passed; one tool snapshot updated after reviewing the expected description-only difference. The initial diagnostic failed only that expected snapshot. Historical bit and Hebrew ביט stored tool messages still validate through the actual AI SDK validator. npm run typecheck and npm run build passed.
- Read-only replay: node "C:/Users/user/Documents/ChatGPT/Keepintax - AI assistant/replay-failed-agent-bit.cjs". Replayed both latest failed inputs against compiled normalizeAgentDraft without saving anything. Both emitted APP/Bit, readyForReview=true, missing=[], errors=[]; exit 0. No new model run or browser E2E was performed for this fix.
- Backend watch automatically recompiled the changed source. Frontend suites were not repeated because editor code/contracts are unchanged and the output now uses the existing canonical APP/Bit format. Type-aware lint retains the previously documented Windows application-control limitation. Runtime timing log remains untracked and is not included.

## Customer update tool follow-up
Added approval-only updateClient, domain ports, namespace discovery, capability instructions, owner-scoped transactional patching, stale-value checks and replay protection. Suggested follow-ups cannot request the write. No SQL changes or main integration.
Verification: backend customer/document service Jest: 16 passed; focused agent tool/schema/prompt/harness tests: 32 passed (two expected snapshots reviewed and updated); agent typecheck passed with existing suggestions; backend build passed. Live chat E2E was not run for this addition. Local Program Files Node fails to launch; checks use Codex bundled Node v24.22.3. Full lint retains the previously recorded Windows policy restriction.

Agent bundle also passed via the explicit equivalent build steps: npm run generate-i18n followed by node scripts/build-agent.ts (the nested npm wrapper failed before compilation).

## Default recipient email policy (2026-11-30)
Updated model instructions, capability text and tool/field descriptions: new drafts default to email delivery after manual issuance; reuse known customer email, ask only for a missing usable address, honor opt-out and preserve delivery preference on edits. Unknown recipients get an optional offer to save their contact with existing creation approval. Permanent updates remain separate from document-only overrides. No deterministic conversation orchestration, backend validation change or SQL was added. Compacted the document instructions to retain the existing prompt budget; no test thresholds changed.
Checks on this revision: agent focused tests via npm test -- tests/src/agent/tools/books/document-tools.test.ts tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/src/agent/core/agent/agent-tool-schemas.test.ts --maxWorkers=2 --update: 16 passed, two deliberate snapshots reviewed and updated. npm run typecheck passed (existing Effect suggestions). oxfmt --check on all three source files passed. Build passed via npm run generate-i18n and node scripts/build-agent.ts, using the previously recorded bundled Node path. No live model/chat E2E run; deterministic tests verify contracts, not conversational behavior. Backend/frontend unchanged, their builds were not rerun. Full lint remains subject to the previously recorded Windows policy restriction. No main integration or push.

## Authorized local main integration (2026-12-08)
Main base: 071a8d2c. Feature tip before integration: 6e712223. Acceptance is the complete existing feature (owner-wide customers, approved create/update tools, seven draft types and editor handoff, default email policy); production issuance remains manual. No production operation, new SQL execution or push is part of this integration.
Merged current main into the feature branch first. Resolved code conflicts by retaining current main onboarding forRequest binding, costs/media constructor positions and services, current catalog entity registration, and adding document ports/ledger independently. Preserved both sides of appended documentation, cutover SQL and frontend regression tests. No test threshold or business requirement was weakened.

### Backend integration checks
`npm test -- --runInBand --runTestsByPath src/clients/clients-owner-scope.spec.ts src/agent-harness/agent-document-input.spec.ts src/agent-harness/agent-documents.service.spec.ts src/documents/document-drafts.service.spec.ts src/agent-harness/agent-books.service.spec.ts src/agent-harness/agent-harness.service.spec.ts`: five real suites / 117 tests passed; command exit 1 because the last requested file does not exist. That nonexistent suite is not passing evidence. No need to repeat the five passing suites unchanged. `npm run build`: exit 0.

### Agent integration checks
Focused `npm test -- tests/src/agent/tools/books/document-tools.test.ts tests/src/agent/tools/books/books-tools.test.ts tests/src/agent/core/agent/agent-prompt-snapshots.test.ts tests/src/agent/core/agent/agent-tool-schemas.test.ts tests/evals/harnessing/agent-harness-tree.test.ts --maxWorkers=2` with process-local AGENT_MODEL=gpt-6-luna: five files / 43 tests passed, exit 0. No model calls. Initial run without this newly required main setting failed three tool executions; same missing-config behavior was reproduced on unchanged main.
An attempted broad `npm test -- --maxWorkers=2` was stopped after unrelated cost-model and stream/question-flow failures. On unchanged main 071a8d2c, `npm test -- tests/agent-cost-model.test.ts tests/src/agent/chat/turn/agent-chat-answer-stream.test.ts tests/src/agent/chat/turn/agent-chat-question-flow.test.ts --maxWorkers=2` reproduced 10 failures / 6 passes plus 8 unhandled config errors. Full agent suite is NOT reported passing.
`npm run typecheck` could not launch native tsc.exe (spawnSync UNKNOWN). The installed standard JavaScript compiler `node node_modules/typescript/lib/tsc.js --noEmit` passed, exit 0. `npm run generate-i18n` followed by `node scripts/build-agent.ts` passed. Existing Windows native lint limitation remains; no policy bypass performed.

### Frontend integration checks
`NG_BUILD_MAX_WORKERS=2 npm test -- --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.agent-document-drafts.spec.json --include=src/app/pages/doc-create/document-workspace.spec.ts --include=src/app/pages/doc-create/doc-create-request.spec.ts --include=src/app/pages/dev-agent/dev-agent-chat.spec.ts --include=src/app/pages/dev-agent/dev-agent-startup.spec.ts --include=src/app/pages/book-keeping/clients/clients-owner-scope.spec.ts --include=src/app/components/add-client/add-client.component.spec.ts --progress=false`: 101 tests passed, exit 0.

### Local configuration and safety
Main `node frontend/scripts/start-local.js --print-config` resolves frontend=4200, backend=3000, API=http://localhost:3000/; backend/.env PORT=3000. Feature overrides remain ignored at 4226/3026. Port 3000 currently belongs to the separate onboarding-setup worktree; it was not stopped or presented as a main runtime. No new browser/model E2E was performed. The previously applied development operation-ledger migration and historical live evidence remain documented above. Existing user main manual-test and explicit push approval gates remain pending.

Frontend production build: NG_BUILD_MAX_WORKERS=2 npm run build -- --configuration production --progress=false passed, exit 0; initial bundle 3.31 MB with existing-style budget and CommonJS warnings. Warnings were not asserted as baseline failures. All required focused integration checks passed as detailed above; broad agent baseline failures remain documented.

Local main fast-forward completed to e4b0258a after all selected checks. Main was clean at 071a8d2c and source inputs are exactly the tested tree. Only subsequent delivery documentation changes are intended. Branch codex/agent-document-drafts is retained. Private environment/config/logs and journey-timings.local were backed up with SHA256 verification (12 files) under C:/Users/user/Keepintax/.private-backups/agent-document-drafts-20261208. Git worktree remove without force removed the worktree registration but failed on Windows long paths; cleanup of the exact verified remaining directory is performed separately after backup reverification. No active feature server remains.

Cleanup complete: the feature worktree registration and directory were removed; no force Git removal was used. Windows long-path cleanup required a verified literal-path cleanup of the unregistered leftovers, then removal of a briefly locked empty directory. All 12 backup manifest entries were reverified. Observed C: free space rose from 8,209,711,104 to 16,179,806,208 bytes during cleanup (about 7.42 GiB, subject to unrelated volume activity). Branch and commits remain. Source code is unchanged from tested e4b0258a.
