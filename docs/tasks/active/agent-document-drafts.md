# Chat customers and document drafts

Status: IMPLEMENTED — local feature only; type-aware lint blocked by Windows application control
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
