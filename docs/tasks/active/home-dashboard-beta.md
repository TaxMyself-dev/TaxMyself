# Home dashboard beta — eharel-branch-1

- Status: PUSHED on origin/main. Elazar explicitly approved integration and push for developer handoff.
- Worktree: C:/Users/harel/Elazar Harel/taxmyself/eharel-branch-1
- Base: origin/main ef5048ea549501847af3295fa8238b7054ad85e4. Previous local head b83f46d61 and architecture notes retained in backup/eharel-branch-1-before-home-20261219 at 4acd87a6c.
- Delivery scope supersedes earlier branch-only notes. No production, customer data or deployment.

## Developer handoff

- Source commits 230837f43 through 0104c718c on eharel-branch-1. Integration
  base 8d0e4d66f on origin/main. Keep both QuickClassificationComponent
  and HomeBetaComponent in the dashboard. The quick classification controls
  belong to the existing flow and the opt-in dashboard remains owner-scoped.
- On main, the local launcher reports frontend 4200, backend 3000 and
  http://localhost:3000/. Verified Angular development target, npm start scripts,
  backend PORT, environment overrides, Node arguments and listening ports before
  integration. No worktree port overrides included. Elazar approved leaving
  the unrelated untracked webinar-set folder and ZIP in place, outside Git.
- For local development use the dev database with all four HOME BETA
  tables. From backend, `node scripts/home-beta-dev-schema.cjs --check`
  checks the dev schema only. No data migration on pull. Sign in with an
  authorized synthetic demo profile and select **דף הבית החדש · בטא** on
  /my-account. Normal customers stay on the existing dashboard. Opening
  the preview does not choose an approval mode.
- Prioritize end-to-end demo checks for pending document and transaction
  exceptions across a later rule update, approval by owner and accountant,
  and ZIP download with explicit handoff confirmation in external mode.
  No live provider or customer verification was performed.

## Business-wide defaults and item exceptions (base dfcbad378)

Approved change: apply business-specific defaults to a single subcategory,
including historical pending and future items. Preserve posted data and
individual exceptions. An item can change classification or percentages.
Use an additive, separate dev table for item-specific decimal percentages.
Focused checks: scoped catalog and pending reconciliation, home calculation
and writes, review preview and Angular home component. No integration or push.

## Acceptance and scope
- Original home by default. Opt-in preview for admin and demo owners and admin viewing demo only. Retain the existing shell, billing, banking consent, errors and navigation. Provide a return action.
- Design A: RTL period summary and accessible transaction filters, matched/missing evidence, transaction detail, classification and upload. Independent no-bank document state and empty onboarding. No artificial search state or invented financial values.
- Preparation without approval, scoped ZIP including pending business evidence and separate explicit external delivery confirmation by period. Never post from a dashboard read or mark delivered on download. Management choice has been removed from home and deferred for separate discussion.
- Select focused backend tests for isolation, reporting permissions, document linking and archive contents. Compile changed Angular templates and test dashboard state and legacy profile refresh. Visual check with synthetic fixtures only.
- No unrelated checks. No live provider operations. Elazar authorized additive schema updates on keepintax-dev only.

## Implementation and verification — 2026-12-19

Ready for Elazar's branch review. Do not merge or publish without authorization.
Two additive tables (home_beta_management, home_beta_delivery) applied and
column names verified on keepintax-dev only. No application records read or
changed during schema setup. No provider requests or application boot.

- Frontend Chrome Headless 13/13 (home-beta.component and my-account-profile-refresh),
  including synthetic RTL layout at 360/1140 CSS pixels, disconnected state,
  switching period, list-only filtering, opt-in visibility and explicit delivery.
- Backend final Jest 47/47 (home-beta, firebase-auth.guard, reports.controller.authorization,
  transaction-classification-permissions). Earlier focused checks covered expenses.controller,
  document-ai.link and report-review-identity-scope. Do not sum overlapping runs.
- Backend tsc --project tsconfig.build.json --noEmit --incremental false passed.
  Offline MySQL query generation via TypeORM metadata verified scoped business,
  period and mapped columns for cache, document and expense joins. No SQL execution
  on application data. Local checks only. No release, cloud or live verification.

## Review checklist

1. In my-account choose דף הבית החדש · בטא as an eligible owner. Check connected
   and disconnected demo profiles, period picker, detail, classify and evidence.
2. Check an active accountant, an undecided business, self and external modes.
   The choice survives returning to the legacy dashboard. Cross-business legacy
   batches are restricted if any enrolled business is in preparation mode.
3. Download the period ZIP and inspect the Excel summary, pending invoices and
   withheld mixed files. Confirm only after actual transfer. Editing the package
   requires fresh confirmation. Download again after reopening the beta to confirm.
4. Still to validate in a dedicated demo environment: real banking sync, Drive
   files, OCR and end-to-end delivery persistence. No live service exercise here.
   VAT potential is a partial estimate only. No automatic email or receipt proof.

## Disconnected home invitation

- An RTL invitation introduces expense automation. The example is labelled
  and isolated from actual amounts. Invoicing-only owners can view it without
  an expense data request. Onboarding-eligible owners start at the selected
  business introduction. Provider returns keep their saved step, saved answers
  remain intact, and the existing bank consent fallback covers owners without AI.
- Chrome Headless: 7/7 home beta tests and 44/44 setup component tests. The home
  fixture now enables visible Ionic layout and asserts nonzero exact widths.
  The earlier hidden-body measurements were inconclusive. The new checks cover
  connected 360/1140 and disconnected 320/390/820/1440, including card placement.
  Setup tests emit existing reactive-form disabled warnings. No live account,
  browser sign-in, consent or provider call. No backend/schema change in this pass.

## Invitation-only revision

- Approved variant 2 uses white with the existing banking artwork clipped
  behind the example, teal text and a centered lime action. The
  disconnected home shows only the invitation below the unchanged page header.
  Use banking connection state as the display boundary. Business selection is
  available within setup. The disconnected state issues no beta enrollment or
  dashboard queries. Existing permissions and previously saved choices persist.
- Chrome Headless home-beta.component.spec.ts passed 8/8 with synthetic data.
  Includes multiple businesses, no extra controls, disconnected to connected
  transition and cancellation on disconnect, as well as RTL layouts from
  320 to 1440 CSS pixels. Verified button centering, color, height and placement
  at 320, 390, 640, 720, 820 and 1440 CSS pixels for the white and lime revision.
  No live account or backend changes.

## Home toolbar simplification

- Removed refresh, management controls, approval prompt and statuses, and the
  review shortcut. Read-only home entry no longer enrolls a new business as
  undecided. Previously saved modes, including undecided, remain in force.
  No changes to reports, backend, authorization rules, or stored data.
- Chrome Headless home-beta.component.spec.ts passed 9/9 using mocked data.
  The four management modes retain sync time, matching, archive access and
  export. Delivery confirmation remains specific to external accountants.

## Calculation popup and connected home revision — approved for development

Continue from e42c9127e. Use five transaction filters, documented and estimated
amounts, exempt-aware category detail, and period-scoped home estimate rules.
Keep catalog, reports, posting, onboarding, access checks and ZIP semantics intact.
Focused checks: home-beta Jest and Angular home-beta.component Chrome Headless,
including responsive layout and synthetic rule edits. No live business records.

### Connected revision verification

- Tier: shared control opt-in plus component behavior, internal API and backend
  domain. The only consumer of the new compact/non-empty mode is HomeBeta.
  The two original segmented control defaults and home parent contract remain
  unchanged. No new route or dependency.
- Backend npm.cmd test -- --runInBand --runTestsByPath src/reports/home-beta.spec.ts
  passed 14/14, exit 0. Includes actual vs estimated cents, exempt businesses,
  missing data, snapshots, target scope, override order, reset, and ZIP behavior.
- Frontend npm.cmd test -- --watch=false --browsers=ChromeHeadless --progress=false
  --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts
  passed 12/12, exit 0. First run exposed Bootstrap row gutters and numeric
  input string coercion. Both fixed. Verified synthetic widths 320/390/820/1140
  and dialog widths 290/350/800, both rule scopes, exempt form and invalid input.
- Updated development schema through node scripts/home-beta-dev-schema.cjs --apply
  on keepintax-dev only. Verified three table column lists, exit 0. Only
  home_beta_estimate_rule is new. The rule is specific to the owner, business,
  period and category or transaction. No actual user records read or written.
- No change to ledger, approvals, reports, delegation, billing, security policy
  or third-party contracts. No live sign-in, provider, or database round-trip
  with an actual business. Before release check saving and clearing a rule across
  devices on an authorized demo. Local work only, pending Elazar's review.
- Cross-package verification for the changed dashboard response and write:
  npm.cmd run build in backend and frontend each exited 0. Angular warned
  about component sizes (including home-beta 6.89 kB vs 6 kB warning),
  initial bundle size and unrelated imports/dependencies. No release, cloud,
  integration or production verification. No push or merge.

### Card proportions and calculation link — follow-up to 2b59287b4

At widths over 780px the expenses card takes 60% of available column space
for exempt profiles and 40% for VAT profiles. Both keep stacked cards on
mobile and place the calculation action at the bottom left of the lime card.
Local presentation and class binding only. The same isolated frontend npm
test invocation above compiled the affected templates and passed 12/12
in Chrome Headless (exit 0), measuring both variants at 320, 390, 820,
1140 and 1800px. No API, accounting, permission or database changes.

### Subcategory defaults and item exceptions verification (base dfcbad378)

- Scope covers one business and the selected parent/subcategory pair.
  A pending transaction and its linked invoice share one edit. Standalone
  pending invoices remain separate from payment totals. A new subcategory
  choice by itself inherits future defaults. Manual rates persist separately.
  Old period-only estimates were kept and excluded from accounting defaults.
- Approved dev DDL only. `node scripts/home-beta-dev-schema.cjs --apply`
  added home_beta_item_override on keepintax-dev and verified the columns
  of all four beta tables. No customer records used.
- Focused backend checks exited 0. The first selection passed 55 tests in
  six suites. After tightening the scoped catalog refresh and allowing
  edits on rows without a computable amount, 18 targeted tests passed in
  three suites. The two selections overlap.
  ```
  npm.cmd test -- --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/bookkeeping/pending-classification.spec.ts src/bookkeeping/catalog.service.spec.ts src/reports/report-review-classification.spec.ts src/reports/report-review-focus.spec.ts src/reports/report-review-read-only.spec.ts --testNamePattern="home beta|effective pending|findOrCreateVariantAccount|repointSubCategoryAccount|classifyReviewRow|[Ff]ocus|[Rr]ead.?[Oo]nly"
  npm.cmd test -- --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/bookkeeping/pending-classification.spec.ts src/bookkeeping/catalog.service.spec.ts --testNamePattern="business variant|effective pending|repointSubCategoryAccount|findOrCreateVariantAccount|applies effective defaults|unsupported amounts|repoints only|rechecks approved|isolates one item|keeps standalone"
  ```
- Frontend `npm.cmd test -- --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts`
  passed 13/13 with a shared reactive form disabled-state warning.
- Cross-package build checks with `npm.cmd run build` in backend and frontend
  both exited 0. Frontend asset copying initially ran out of disk space.
  Cleared only the isolated worktree's generated Angular cache before retry.
  Existing Angular warnings include imports, initial bundle and style sizes
  (home-beta 6.98 kB compared with a 6 kB warning threshold).
- Before rollout, verify a complete save, reload, catalog refresh and
  approval with synthetic demo data, including approval by an accountant.
  No end-to-end approval, release, deployment, push or main integration.

## Main integration — 2026-12-21

Explicit main push approval for developer handoff. Cross-package changes
to the home API, scoped accounting defaults, preview permissions and Angular
wiring require both package builds. Only dashboard, classification, onboarding
and direct authorization checks on the merged tree. No release suite.

- Backend Jest 81 passed, 38 excluded by selector in seven suites, exit 0.
- Chrome Headless 82 passed, exit 0. First launch failed before execution.
  Retried with local Chrome access. Ignored combined compiler config and
  exact focused commands for the integrated candidate follow.

```
npm.cmd test -- --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/bookkeeping/pending-classification.spec.ts src/bookkeeping/catalog.service.spec.ts src/reports/report-review-classification.spec.ts src/guards/firebase-auth.guard.spec.ts src/reports/reports.controller.authorization.spec.ts src/transactions/transaction-classification-permissions.spec.ts --testNamePattern="home beta|effective pending|findOrCreateVariantAccount|repointSubCategoryAccount|classifyReviewRow|FirebaseAuthGuard|review UI capability|represented client transaction"
{"extends":"../tsconfig.home-beta.spec.json","include":["../src/app/pages/my-account/home-beta.component.spec.ts","../src/app/pages/my-account/my-account-profile-refresh.spec.ts","../src/app/components/quick-classification/quick-classification.component.spec.ts","../src/app/pages/agent-setup/setup.component.spec.ts","../src/**/*.d.ts"]}
npm.cmd test -- --watch=false --browsers=ChromeHeadless --progress=false --ts-config=.angular/tsconfig.integration-home.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/components/quick-classification/quick-classification.component.spec.ts --include=src/app/pages/agent-setup/setup.component.spec.ts
```

Both backend and frontend npm.cmd run build exited 0 on the integrated tree.
Angular reported size and import warnings. No deployment or live testing.
