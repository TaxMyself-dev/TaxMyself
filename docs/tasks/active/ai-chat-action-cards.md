# Shared AI chat questions and approvals

- Status: `INTEGRATED` (local verification complete; awaiting personal main review)
- Task manager / worker: Codex (single isolated task)
- Branch: `codex/ai-chat-action-cards`
- Base: `abf4b177c39c31767086539c33a7b80a36d4723b`, verified remote main

## Business outcome

Questions accept a choice or an in-card written answer. Approval cards explain
what will change, identify the target, and let the user request corrections
before explicit approval. Shared RTL presentation covers the chat route,
narrow/resized panel, expanded chat and onboarding.

## Acceptance criteria

- [x] Question output accepts validated stored choices or trimmed text (1–2000 characters), only for the last stored open question, once. Old stored formats still load.
- [x] Clarification and corrections never authorize execution. Server rejects approval while a question is open; answering closes proposals prepared before clarification. A typed correction requires a fresh approval.
- [x] Shared app buttons/inputs, action-specific Hebrew labels and states, before/after contact changes, compact closed cards, and hidden raw tools/JSON.
- [x] Customer updates identify the customer using successful stored lookup or the expected prior name; unresolved targets and unknown previews cannot be approved.
- [x] Classification keeps its original preparation, impact text and mode-token safeguards. Double submission, stale handlers and keyboard correction flow are covered.
- [x] Real visible geometry at 320/421/960px and themed visual review across the shared chat presentation patterns.

## Scope and constraints

Local main integration explicitly authorized after feature completion; no push authorized. No database migration, production write,
paid model call, dependency upgrade or customer/business ownership change.
At the verified remote base, customers are still owner-wide.

## Verification

- Agent final focused tests: **24 passed**, covering question text, scripted real
  endpoint continuation, approval safety, classification and reviewed prompts.
- Agent focused Ultracite check and full `npm run typecheck`: **passed**.
- Agent `npm run build`: **passed**.
- Angular combined themed session: **55 cases passed**, including one DOM-capture
  fixture without assertions. Includes presentation, transport and classification
  consumers, real template compilation and card geometry.
- After final keyboard/target corrections, reran the dedicated card file:
  **22 cases passed** (21 asserted cases and one capture fixture). Reused the
  unaffected 36 consumer cases and unchanged screenshots from the previous run.
  This is mixed-revision evidence, not a full final-tree 58-case run.
- Frontend final `npm run build`: **passed** (exit 0). Style/initial-bundle budget and CommonJS warnings remain; no budget was changed.
- `git diff --check`: passed. Private ignored logs, exact commands, times,
  process/session outcomes and screenshot metrics: `.verification/record.md`.

Initial fixture failures (missing test model/Firebase/theme configuration and
hidden Karma body), direct-handler fixtures and lint diagnostics were corrected;
no thresholds were relaxed. The first unfinished frontend build was stopped
when final review found the missing update-target identity. Only the replacement
build is final build evidence. No known unresolved test failure remains.

Skipped: unrelated repository/Nest suites, paid model evaluations, authenticated
live database writes and deployment. Scripted endpoint tests use a fake model;
this does not claim live-model evaluation or production verification.

## Impact and handoff

- Shared SDK question input/output contract extended; no new endpoint or SQL.
- Existing server ownership, idempotency and classification validation preserved.
- InputText's existing standalone disabled/accessible-label inputs now reach its
  native input; the new question and edit flows exercise that shared contract.
- Runtime instructions and tool snapshots match the implemented question flow.
- Documentation: agent GUIDE and this task record.

## Local review / integration

Dependencies installed independently and ignored environment configuration copied.
Local launchers use ignored worktree configuration; inspect with
`node frontend/scripts/start-local.js --print-config` and
`node backend/scripts/start-watch.js --print-config`.
Run `npm run start:watch` in backend and `npm start` in frontend for manual review.
Local main merged the feature at `98376e4e`, preserving the independently verified business-status synchronization already on main. Integration agent tests: 24 passed; runtime bundle rebuilt. Combined Angular integration: 58 passed (57 asserted cases plus one DOM-capture fixture). The full frontend production build passed (exit 0; budget/CommonJS warnings retained). No push was performed. The feature branch is preserved and private local configuration/evidence backup was verified; cleanup results are recorded in the private integration audit. Private integration evidence is in `.verification/ai-chat-integration/`.
