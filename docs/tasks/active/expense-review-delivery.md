# Expense review delivery

- Status: `PUSHED`
- Task manager: current user-directed Codex chat (no delegated workers)
- Worktree: `C:/Users/harel/Elazar Harel/taxmyself/eharel-branch-1`
- Branch: `eharel-branch-1`
- Feature base: `12b0411e`
- Current main/origin main at intake: `941379df`

## Business outcome and acceptance criteria

- Deliver the user's reviewed expense approval UI, physical evidence, persistent
  rejection/routing, cache-only banking financial reads, mixed-VAT evidence and
  realistic 2026 demo scenarios. Include the three prior legacy cleanup commits.
- Exclude the explanatory HTML diagram, its architecture README edits, local
  preview artifacts, environment settings, caches and build outputs.
- Commit and push main as explicitly requested on 2026-11-29. No production
  deployment, schema execution or live external calls are authorized by this task.

## Verification and integration

- Risk tier: backend domain and frontend shared components/state. Required:
  focused backend and frontend tests, Nest build and Angular production build.
- Main local launch configuration verified using both launchers' --print-config:
  frontend 4200, backend 3000, API http://localhost:3000/. backend/.env PORT=3000;
  no .local-ai-dev/ports.json in main and no PORT override in the task process.
- Main has unrelated untracked outputs/keepintax_pricing_features artifacts.
  Preserve them; do not delete, stage or stash them as part of this delivery.
- Schema: additive physical evidence, rejection/routing and document VAT fields;
  separate retirement of slim financial snapshots and legacy tables. SQL is
  prepared for the operator; existing production data is not rewritten here.
- Accounting: recognized VAT uses actual document VAT; unknown recognizes zero.
- Security: private file proxy enforces owner/business scope; review mutations
  retain delegation/entitlement checks. No provider contract or credential changes.
- Feature-tree backend verification: 18 focused Jest suites, 238 tests passed
  (270.059 seconds, exit 0). Covers actual VAT, journal posting, review mutations,
  scope, preview ownership, classification/cache retention, demo fixtures and
  the affected demo subscription fixture. Test doubles emitted the existing
  optional billing-indicator warning; no live database/provider work was run.
- Shared editor layout: 2 ChromeHeadless tests passed in the preceding UI fix.
- Local feature commit: `8e4af963`; explanation files remain unstaged.
- Combined candidate includes origin/main `941379df`. Conflicts were additive:
  preserved email routing imports/provenance, both private preview and retry APIs,
  both sets of topic docs, and both independent cutover append blocks. Reviewed
  automatic merges in the shared document processor, services and review templates.
- Nest build passed on the combined tree (exit 0). First attempt failed only with
  ENOSPC; removed the verified generated frontend/.angular/cache within this
  worktree (about 5 GB), then rebuilt successfully. No source/user data removed.
- Combined frontend verification: all 37 focused ChromeHeadless tests passed.
  The initial isolated run required adding main's email-routing-note spec to the
  untracked test configuration; no product change was needed.
- Angular production build passed (exit 0), with existing unused-import,
  CommonJS and size warnings. The first build exceeded the review stylesheet
  hard budget by five bytes; moved the identical unitless line-height from both
  recognition children to their parent, preserving inherited rendering without
  raising the budget. The rendered table regression passed after that change
  (1 ChromeHeadless test, exit 0); an earlier typo in the CLI include matched
  zero tests and is not counted as verification.
- All four standalone feature SQL files match exactly one occurrence of each
  statement in the combined cutover SQL. No schema execution during integration.
- Latest fetch still resolves origin/main to 941379df, identical to MERGE_HEAD.
- Combined backend verification: 22 Jest suites, 284 tests passed, exit 0
  (333.213 seconds). Includes all 18 feature suites plus document AI source/link
  and incoming main's email-routing-transfer/document-retry controller tests.
- Candidate is verified for delivery. Main currently has only unrelated
  untracked outputs/keepintax_pricing_features files; their paths, sizes and
  SHA-256 hashes are recorded in the ignored .local/main-outputs-before.json.
  No candidate file overlaps outputs/. The user explicitly approved the
  WORKFLOW phase A.3 / AUTHORITY exception to keep these artifacts in place.
- Delivery commit a7ebfc4a was fast-forwarded into main and pushed atomically
  with codex/integration-expense-review. All five pricing artifact SHA-256 hashes
  and sizes still match the baseline. The explanatory HTML, architecture README
  edits and local/build artifacts remain excluded in the feature worktree.
- Immediately before delivery, main launchers again resolved frontend 4200,
  backend 3000, API http://localhost:3000/, synchronize false. Remote main was
  still 941379df before the fast-forward. No production deployment or DB work.
- Preserve this feature worktree: it contains the user's excluded explanation
  files and local launch/build artifacts, so worker cleanup is inapplicable.
