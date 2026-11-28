# Expense review delivery

- Status: `APPROVED`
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
- Integrated frontend tests/builds, integration review and remote verification: pending.
