# Admin catalog and renewal-plan visibility

- Status: READY_FOR_USER_REVIEW (uncommitted)
- Task manager: primary integration manager
- Worktree: .test-tmp/clean-hosted-checkout
- Branch: codex/integration (uncommitted changes)
- Base commit: b81230cf7ddd5cfe7fa384c8b04d0f04f255b66e

## Business outcome

An administrator sees a concise plan label in the table and can distinguish the
assigned catalog, current paid plan and scheduled renewal plan in the drawer.
Switching catalogs cannot silently retain an incompatible
plan without choosing a replacement. Existing catalog-only assignments remain
visible and repairable through the same form.

## Acceptance criteria

- [x] Show only the plan/assignment label in the table; keep catalog, current plan
  and valid scheduled target/date in the drawer.
- [x] Show an explicit missing-plan indication for existing incompatible assignments.
- [x] Offer only active ILS plans belonging to the selected catalog; use a neutral
  selection placeholder instead of an apparent “no change” plan.
- [x] Require an appropriate target when changing an incompatible existing plan.
- [x] Preserve paid-period terms until renewal; do not charge or mutate demo data.
- [x] Verify backend atomic validation/projection and frontend form/rendering.
- [x] Follow-up: one "פרטי תכניות וחיובים" section in the user's requested order,
  one save action, all price settings visible without expansion,
  billing-mode confirmation preserved.

## Scope and constraints

- No schema changes, production operations, provider calls or category/accounting work.
- Existing app select/button components are reused.
- User explicitly prohibited commits on 2026-12-08 until further instruction.
  Do not commit, push or deploy this work.

## Handoff

- Backend: 2 focused Jest suites / 52 tests passed; Nest build passed.
- Frontend: 26 isolated component tests passed, including the final added
  mismatched-selection and preserved-schedule assertions. Angular production
  build passed with existing size-budget/CommonJS warnings (initial 3.20 MB).
  First
  ChromeHeadless launch failed under the Windows sandbox (GPU access denied);
  rerunning outside the sandbox passed.
- Diff reviewed; git diff --check passed. API projection uses existing batched
  queries (test asserts 3 manager.find calls), with no additional query per row.
- Schema / production / external charge impact: none. No subscription data was
  edited. No actual CardCom payment or browser sign-in flow was exercised.
- Documentation: backend billing and frontend admin billing topic files.
- Manual check: refresh local admin, show demo users, open the subscription, select
  a referral plan and save. Confirm current plan remains and the renewal target
  and date are visible in the drawer. Saving changes billing terms; leave this to
  the user and require the confirmation popup.

## Local delivery

### Requested presentation revision (uncommitted)

- Table column is now "תכנית": public plan name only, or "שיוך רואה חשבון"
  for referral catalog; renewal details remain in the drawer.
- All pricing fields are visible in the same editor without an expansion button.
- Right-aligned "שמור שינויים" opens the existing confirmation dialog before
  ordinary writes; billing-mode changes keep their dedicated confirmation.
- Verification: only the affected component tests and one frontend production
  build. No backend tests/build, schema change, service restart or commit.
- Result: 29/29 component tests passed; production build passed, hash
  d004816f6298abf5 (existing initial-bundle budget/CommonJS warnings).
  Reviewed the incremental diff against the previous local editor revision.

- Main's effective config verified: frontend 4200, backend 3000,
  API http://localhost:3000/, synchronize=false. No local port override file or
  shell port/API overrides. Listeners observed on 4200 and 3000.
- Main and the candidate share base b81230cf7ddd5cfe7fa384c8b04d0f04f255b66e.
  Copied and SHA256-verified all 10 reviewed source/doc files into the previously
  clean main working tree for user testing. No commit, staging, push or deployment.
- Full independent backend/frontend checks ran on the candidate; main received
  exactly that tested source. Production build hash: bb18e13139603575.
- Root watch compilation reported zero TypeScript errors and the local backend
  returned HTTP 200 after restarting. Angular's existing server kept serving an
  older bundle; restarted only its verified port-4200 process, hidden, from main.
- Final local HTTP check: backend 3000 returned 200; the served admin lazy bundle
  on 4200 returned 200 and contains subscription-editor, catalogPlanRequired,
  saveDetailsDisabled and scheduledPlanEffectiveAt, with the old saveCatalog
  handler absent. Watchpack initially hit a sandbox readlink denial; the same
  hidden server runs outside the sandbox. No live billing data was changed.
