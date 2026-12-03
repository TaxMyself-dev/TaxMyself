# User-specific permanent prices per subscription plan

- Status: `MANAGER_REVIEW`
- Task manager: Codex
- Worker: none
- Worktree: `C:/Users/user/Keepintax/TaxMyself-user-plan-pricing`
- Branch: `codex/user-plan-pricing`
- Base commit: `28771ea5` (main matched origin/main after fetch)

## Business outcome

An admin can save a permanent VAT-inclusive price for each selected plan for one
user. Moving to a priced plan applies its own amount; unpriced plans use the
regular LIVE/FROZEN business-specific price and existing discounts. Returning to
a plan restores its saved amount. Legacy global personal prices remain supported.

## Acceptance criteria

- [x] Multiple plan-specific prices, including zero, can be loaded and edited.
- [x] Target plan resolves its own amount; unmatched target uses normal pricing.
- [x] Existing global prices preserve behavior until the admin changes mode.
- [x] Duplicate plans, missing plans and invalid amounts are rejected before writes.
- [x] Prices retain subscription lock, admin authorization, audit and stale-quote protection.
- [x] Existing debt/attempt/approved first-period amounts remain immutable.
- [x] Plans with saved personal prices cannot be deleted while those prices remain.

## Scope and constraints

- Scope: billing pricing domain, admin API and subscription drawer, migration SQL.
- Out of scope: timed per-plan prices, live DB operations, provider calls, main integration, push.
- Approval boundaries: local feature commit authorized; main integration and push require the owner's separate approvals.

## Handoff and verification

All commands below were run in this feature worktree on 2026-12-03. No complete
repository-wide suite was run; the affected service/domain/API/component tier
was selected. Dependencies were installed independently with `npm ci --no-audit
--no-fund` in backend and frontend. Frontend reports Node 24 versus its declared
Node 20 engine range; install, Chrome tests and production build succeeded.

Backend commands (from `backend`):

- `npm test -- --runInBand pricing-policy.spec.ts admin-pricing.spec.ts billing-catalog-pricing.spec.ts`:
  pricing-policy and billing-catalog-pricing passed 22 tests. Admin-pricing failed
  to load due to decorator import order in the new DTO; fixed before later checks.
- `npm test -- --runInBand admin-pricing.spec.ts`: 28/28 passed on final service
  revision (including deletion protection). The 22 earlier tests are reused;
  their source/domain inputs did not change. This is combined evidence from
  focused runs, not one 50-test run on the final tree.
- `npm run build`: passed after final executable backend edits.

Frontend commands (from `frontend`):

- `npm test -- --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.admin-subscription-pricing.cjs --ts-config=tsconfig.admin-subscription-pricing.spec.json --include=src/app/shared/admin-billing/subscriptions/billing-subscriptions.component.spec.ts --include=src/app/services/admin-billing.pricing.spec.ts`:
  final run 19/19 passed in Chrome Headless 158. An earlier new test assumed a
  real button's text despite the existing suite stubbing that component; corrected
  to assert the declared button element, retaining the load/edit/save assertions.
- `npm run build -- --configuration production --progress=false`: passed;
  application initial bundle 3.19 MB. Warnings reference unrelated component CSS
  budgets, unused imports, CommonJS packages and the initial 2 MB warning budget.
  No baseline build was rerun to classify them as proven baseline warnings.
- Full production build rerun after final template adjustment: passed (exit 0), with the same warning categories.

`git diff --check` passed. No snapshot updates. No baseline test failures remain
in the selected checks. No end-to-end authenticated/manual UI or live MySQL
migration/JSON query integration test was executed; service tests mock persistence.

## Schema / production / security / accounting / external impact

- Schema: additive nullable JSON column `subscription.custom_plan_prices`.
  Apply `backend/scripts/migrations/2026-12-03_subscription_plan_prices.sql`
  manually before starting this application revision. NULL preserves old behavior.
- Production: no deployment, database access/change or charge was performed.
- Security: existing real-admin gate and subscription-scoped locking remain;
  DTO/service validate plan IDs, unique entries, integer agorot and bounds.
- Accounting/provider contracts: unchanged. Existing obligations and attempts
  retain their frozen amounts. Fresh pricing fingerprints include saved plan prices.
- Local environment: copied `backend/.env` from primary checkout without
  overwriting an existing file; `git check-ignore backend/.env` confirmed ignored.
  No local environment files existed in the root/frontend/agent source locations.
- Documentation: feature pricing guide and both nearest topic AGENTS updated.

## Integration

- Integrated commit: none. Local main and origin/main unchanged by this task.
- Manual follow-up: apply additive schema in an approved dev database; open
  admin subscriptions, choose a user, select separate prices under personal-price
  association, add plans/amounts, save, reopen, and verify target plan cards/quotes
  before any real charge. Existing invoices/debts must retain original totals.
- Main integration, owner's manual main test and main push remain separately gated.
