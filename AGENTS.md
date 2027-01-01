# Keepintax — AGENTS.md

## Keep development checks relevant to the feature

- Do not run tests unrelated to the feature or fix being developed. Select the
  smallest test set that covers the changed behavior and directly affected
  dependencies.
- Do not run an entire module or repository suite merely because the changed
  file belongs to it. Broaden testing only when a concrete dependency, failure,
  or regression risk connects those additional tests to the current change;
  explain that connection before running them.
- Do not repeat successful tests or builds unless subsequent relevant changes,
  a failure, or an unresolved concern makes the earlier result insufficient.
- Required build checks do not authorize unrelated test suites or repeated
  validation cycles.
- For documentation-only edits, review the changed text and diff. Do not run
  application tests or builds.
- Before implementation, select one focused verification pass and its direct
  consumers. Search affected fixtures when changing guards, constructor dependencies,
  request contracts or registries; update those fixtures in the same change.
- Compilation requirements follow docs/coordination/QUALITY_GATES.md. Reuse
  type/template compilation from focused tests when it covers the change; reserve
  full production builds for uncovered integration/build risks and release verification.
- Use [focused release verification](docs/coordination/QUALITY_GATES.md#focused-release-verification)
  by default. Verify affected behavior and critical paths, reuse matching
  evidence, and build affected packages. Expand only for documented risk.
  Report focused, full, and live results separately. No nightly test runs.
- Keep investigation bounded to affected code. Do not repeatedly reread instructions,
  rerun passed checks after documentation-only changes, or poll quiet tasks in a loop.

## Angular frontend

- Build new and changed UI with Angular and the existing Angular application components. Do not add Ionic modules, standalone imports, elements, controllers, Ionicons, or dependencies, including in new tests.
- Use Angular bindings and local SVG for new icons. Replace Ionic when rewriting the affected control. Keep unrelated legacy screens working and scope their migration separately.
- Check the diff for new Ionic usage. When changing app startup or shared UI imports, verify that existing administration tabs stay aligned and select the intended panel on a label click.

## Reuse application UI components (all frontend work)

- Always use the existing application UI components for buttons, inputs, selects,
  date fields, dialogs and other controls. Inspect matching implementations first
  (for example app-p-button, app-input-text and app-input-select) and reuse their
  supported variants, sizes, loading/disabled states and accessibility behavior.
- Do not introduce native controls or duplicate their styling when an application
  component already provides the required control. Prefer composing existing
  components; extend a shared component only when the approved task requires it.
- Keep page-local CSS for layout and spacing. Preserve the shared controls' visual
  language rather than rebuilding their appearance for each screen.


## Required local port check before main integration

- Before any merge, cherry-pick, rebase, fast-forward or other feature integration
  into main, verify that main's effective local development configuration serves
  the frontend on 4200 and the backend on 3000, and that the frontend API URL
  points to http://localhost:3000/.
- Inspect frontend serve options/start scripts, the local backend PORT setting
  and any environment/process overrides. Do not infer the result from package
  defaults alone. Record the effective ports and the verification in the task.
- Keep feature-worktree port overrides in ignored local launch/config files.
  They must not replace main's defaults or be staged/committed for integration.
- If the check fails, correct the candidate configuration before integrating.
  This check does not authorize integration or push; Elazar's separate explicit
  main-integration and push approval gates remain binding.
- These are local development ports. Preserve deployment-provided PORT values
  and production API URLs.

## Parallel task coordination (MANDATORY)

- The binding workflow for manager/worker chats is
  `docs/coordination/WORKFLOW.md`. Read it before accepting delegated work.
- Active work is tracked as one file per task under `docs/tasks/active/`;
  decision authority is defined in `docs/coordination/AUTHORITY.md`; quality
  gates are defined in `docs/coordination/QUALITY_GATES.md`; known process
  failures and their prevention are in `docs/coordination/LESSONS.md`.
- Read [the seven-worktree procedure](docs/coordination/WORKTREE_POOL.md)
  before dispatch or resuming work. Keep main, integration and five reusable
  worker slots, each permanently paired with a branch. Use the verified local
  inventory for each developer's mapping. Reserve the pair
  before editing. Queue when full. Never create a branch per task.
  Never create or remove a worktree for a routine task. Keep user branches
  protected and confirm the current assignment before committing.
- Start a fresh worker chat for each new substantial task. Keep follow-up fixes
  in the same task chat. After verified delivery and safe return, archive the
  finished worker chat and reuse the fixed worktree and branch with a new owner.
  See [worker chat lifecycle](docs/coordination/WORKFLOW.md#worker-chat-lifecycle).
- A worker owns one task in one isolated worktree. Workers commit locally and
  report the commit hash, changed files, tests, risks, and documentation. They
  never merge, push, deploy, or modify another worktree.
- Only the manager integrates. The manager reviews each commit, updates the
  integration branch from current `main`, runs combined verification, then
  waits for Elazar to review the exact change and explicitly authorize main integration and push.
  No automated main delivery.
- Never share, junction, or symlink `node_modules` between worktrees. Select
  the package manager from the repository lockfile (`package-lock.json` means
  npm) and install only inside the worktree that needs dependencies.
- Parallel workers must not edit shared append-only coordination or redesign
  logs unless their task prompt explicitly assigns that file. The manager adds
  the required shared worklog entry during integration, preventing predictable
  end-of-file cherry-pick conflicts.
- Repository-wide governance files under `docs/coordination/` are owned by the
  primary integration manager. Change them only in a dedicated documentation
  task. Task managers may update only their own task file.

## Categories & accounting redesign (IN PROGRESS)

- Production data copy: _prod_dump/keepintax-prod.sql (git-ignored).
  Import target: keepintax_prodcopy, a database on the same shared MySQL
  host as keepintax-dev (34.165.27.179) — NOT a local server (none exists
  on this machine). Never boot the full Nest app against it without both
  NODE_ENV=production (disables synchronize) and SKIP_BOOT_SEED=true
  (no-ops CatalogSeedService's boot-time catalog writes, formerly
  AccountSeedService) — see docs/redesign/production-baseline.md "Open
  items" for what happens if you skip either.
- Task 0.1 (production backup) is DONE — the dump file is the backup.

- Master plan: docs/redesign/categories-redesign-master-plan.md
  Read it in full before ANY work touching categories, sub-categories,
  booking accounts, journal entries, or reports.
- Decisions D1–D15 in the plan are FINAL. Do not re-litigate them.
  If reality conflicts with the plan (missing column, undocumented flow),
  STOP and ask Elazar — do not improvise schema decisions.
- Current phase: cutover-in-progress
  (Update this line manually when a phase completes. Phase 6 code is
  complete — 6.1–6.4 all ticked. cutover-day-checklist.md Step 1
  (fresh-dump rehearsal) ran clean on 2026-07-15 against a dump Elazar
  confirmed live-current against production directly — see
  worklog.md Session 14. Elazar is proceeding straight to the real
  cutover, Steps 2-6.)
- Audit of the pre-redesign system: docs/redesign/categories-audit.md
- Where older docs (for example
  `docs/features/bookkeeping/current-system.md` and the manual-journal-entry
  plan) conflict with the redesign plan,
  the plan wins — they describe the OLD architecture.
- Topic `AGENTS.md` files describe their local code and invariants, but some
  modules still contain pre-cutover paths. The redesign plan overrides every
  topic document wherever they conflict.
- Deployment model: build and verify everything in dev against a copy of
  production data. No migration runner. Every schema/data change must be
  appended to docs/redesign/cutover.sql (see plan execution rules).
  Production is updated once, manually, at cutover.
- Commit locally after every completed task. Mark a redesign task's checkbox
  (`- [x]`) only when the task prompt explicitly assigns that plan item.
- For parallel delegated work, the manager appends the required note to
  `docs/redesign/worklog.md` during integration. A worker edits that shared log
  only when explicitly instructed by the manager.

# TaxMyself — Topic Map

Index of per-topic `AGENTS.md` docs generated by `/docs-app-map`. Each links to a directory with its own Purpose / Key entities / Main flows / Related topics doc.

## Project operations (`docs/`)

- [production release scripts](scripts/AGENTS.md) — guarded end-to-end production release orchestration and local plan fixtures
- [production smoke tests](smoke-tests/AGENTS.md) — deployment readiness, deployed UI/signup/login checks, private verification/cleanup jobs, and guarded operator scripts
- [documentation map](docs/README.md) — authority order, document types,
  locations, and ownership.
- [coordination](docs/coordination/AGENTS.md) — manager/worker lifecycle,
  approval boundaries, quality gates, production policy, handoff, integration,
  and cleanup.
- [tasks](docs/tasks/README.md) — one active file per task plus a compact annual
  archive, avoiding a shared task-dashboard edit hotspot.
- [team](docs/team/README.md) — shared coordination rules and developer
  responsibilities.
- [Tax Authority compliance](docs/compliance/tax-authority/AGENTS.md) — official-source evidence for document issuance, bookkeeping, VAT/SHAAM, uniform files, security, retention, and registration

## Backend (`backend/src/`)

- [agent](backend/agent/AGENTS.md) — the AI agent's backend, a strict ESM package ported 1:1 from the agent template (chat runtime, harness, memory, evals) over a MySQL gateway
- [agent-harness](backend/src/agent-harness/AGENTS.md) — the Nest edge serving `/api/agent/*` through the agent package after FirebaseAuthGuard
- [accountant-tasks](backend/src/accountant-tasks/AGENTS.md) — accountant task/todo list, auto-generates recurring VAT/advance-tax/annual-report tasks
- [annual-report](backend/src/annual-report/AGENTS.md) — annual tax report workflow: questionnaire, document uploads, finish/reported lifecycle
- [auth](backend/src/auth/AGENTS.md) — not an active module; real auth logic lives in `guards/firebase-auth.guard.ts` and `users/auth.service.ts`
- [billing](backend/src/billing/AGENTS.md) — subscription billing: plans, trials, CardCom checkout/webhooks, renewals, receipts
- [bookkeeping](backend/src/bookkeeping/AGENTS.md) — double-entry bookkeeping core: chart of accounts, journal entries/lines
- [business](backend/src/business/AGENTS.md) — Business entity: identity, VAT/tax config, SHAAM tokens, Drive folder linkage
- [cities](backend/src/cities/AGENTS.md) — static Israeli cities reference data
- [clients](backend/src/clients/AGENTS.md) — a business owner's own customer/vendor contact list (not the accountant↔client relationship — see `delegation`)
- [delegation](backend/src/delegation/AGENTS.md) — accountant-client permission relationships, invitations, accountant-created client accounts
- [demo-data](backend/src/demo-data/AGENTS.md) — seeds/resets full demo user accounts across most modules
- [documents](backend/src/documents/AGENTS.md) — issued-document lifecycle (invoices/receipts/credit notes) + inbound OCR pipeline
- [document-import](backend/src/document-import/AGENTS.md) — common idempotent attachment-to-Drive import boundary
- [depreciation](backend/src/depreciation/AGENTS.md) — depreciation schedules and journal postings for equipment expenses
- [expenses](backend/src/expenses/AGENTS.md) — expenses, category/sub-category taxonomy, suppliers, journal posting
- [feezback](backend/src/feezback/AGENTS.md) — Feezback Open Banking (AISP) integration
- [google-drive](backend/src/google-drive/AGENTS.md) — Google Drive API wrapper for per-user/business folder hierarchy
- [guards](backend/src/guards/AGENTS.md) — backend authentication and role/access enforcement
- [inbound-email](backend/src/inbound-email/AGENTS.md) — Mailgun receiving, business aliases, signature verification, and Gmail forwarding confirmation relay
- [integrations](backend/src/integrations/AGENTS.md) — connected Gmail OAuth, import, sync state, and scheduled synchronization
- [mail](backend/src/mail/AGENTS.md) — transactional email via Brevo
- [notifications](backend/src/notifications/AGENTS.md) — log-only notification side-channel for report-workflow status changes
- [report-workflow](backend/src/report-workflow/AGENTS.md) — client-facing VAT/advance-tax report obligation lifecycle
- [reports](backend/src/reports/AGENTS.md) — generates VAT/P&L/ledger/advance-tax/depreciation/uniform-file reports
- [shaam](backend/src/shaam/AGENTS.md) — Israel Tax Authority SHAAM OpenAPI integration (OAuth2 + invoice approval)
- [smoke](backend/src/smoke/AGENTS.md) — guarded production readiness and synthetic-signup cleanup job
- [transactions](backend/src/transactions/AGENTS.md) — bank/card transaction ingestion, classification, slim/cache dual-table model
- [users](backend/src/users/AGENTS.md) — user entity, signup/signin, Firebase auth, Drive folder provisioning
- [shared](backend/src/shared/AGENTS.md) — date/VAT-period math and FX-rate (BOI) caching

## Frontend infrastructure (`frontend/src/app/services/`)

- [PWA connectivity and refresh](frontend/src/app/services/pwa/AGENTS.md) — connectivity classification and one-shot shared-state recovery after reconnect

## Frontend pages (`frontend/src/app/pages/`)

- [add-expense](frontend/src/app/pages/add-expense/AGENTS.md) — standalone add-expense form (flagged: no submit handler wired, likely dead — real flow is `shared/modal-add-expenses`)
- [admin-panel](frontend/src/app/pages/admin-panel/AGENTS.md) — tabbed internal admin console
- [advance-income-tax-report](frontend/src/app/pages/advance-income-tax-report/AGENTS.md) — advance income tax computation display
- [annual-report](frontend/src/app/pages/annual-report/AGENTS.md) — wizard for annual tax report prep
- [billing](frontend/src/app/pages/billing/AGENTS.md) — pricing/plans page, Cardcom checkout
- [book-keeping](frontend/src/app/pages/book-keeping/AGENTS.md) — tabbed container: incomes/expenses/clients/suppliers/tasks
- [clients-panel](frontend/src/app/pages/clients-panel/AGENTS.md) — accountant panel for clients + accountant tasks + report-workflow status
- [depreciation-report](frontend/src/app/pages/depreciation-report/AGENTS.md) — Form 1342 depreciation report, Excel/PDF export
- [doc-create](frontend/src/app/pages/doc-create/AGENTS.md) — creates/manages SHAAM-compliant business documents
- [flow-analysis](frontend/src/app/pages/flow-analysis/AGENTS.md) — cash-flow analytics (line chart + category donut)
- [flow-report](frontend/src/app/pages/flow-report/AGENTS.md) — review/bulk-commit recognized bank/card transactions into expenses
- [ledger-report](frontend/src/app/pages/ledger-report/AGENTS.md) — general-ledger viewer per account/period
- [login](frontend/src/app/pages/login/AGENTS.md) — Firebase email/password + Google sign-in
- [my-account](frontend/src/app/pages/my-account/AGENTS.md) — central post-login dashboard
- [my-storage](frontend/src/app/pages/my-storage/AGENTS.md) — lists stored expenses with attached receipt files
- [onboarding-demo-provider](frontend/src/app/pages/onboarding-demo-provider/AGENTS.md) — synthetic bank, card and mail selection for webinar owners
- [pnl-report-journal](frontend/src/app/pages/pnl-report-journal/AGENTS.md) — P&L report display/management
- [register](frontend/src/app/pages/register/AGENTS.md) — multi-step signup wizard
- [referral-consent](frontend/src/app/pages/referral-consent/AGENTS.md) — referral invitation review and authenticated consent
- [report-review](frontend/src/app/pages/report-review/AGENTS.md) — routed document/transaction pre-flight review and approval
- [reports](frontend/src/app/pages/reports/AGENTS.md) — navigation hub listing report types
- [settings](frontend/src/app/pages/settings/AGENTS.md) — shared settings form logic and domain components
- [settings-new](frontend/src/app/pages/settings-new/AGENTS.md) — canonical /settings screen for personal, subscription, payment and connection settings
- [shaam-callback](frontend/src/app/pages/shaam-callback/AGENTS.md) — OAuth redirect landing page for SHAAM token exchange
- [transactions](frontend/src/app/pages/transactions/AGENTS.md) — main transactions ledger
- [uniform-file](frontend/src/app/pages/uniform-file/AGENTS.md) — generates/downloads Israeli Uniform File Format export
- [vat-report-journal](frontend/src/app/pages/vat-report-journal/AGENTS.md) — VAT report display/management

`my-status` is completely empty and unreferenced anywhere in the frontend — skipped, no doc created.

## Frontend shared domain components (`frontend/src/app/shared/`)

- [category-management](frontend/src/app/shared/category-management/AGENTS.md) — admin CRUD/filter of default-sub-category list + Excel export
- [add-bill](frontend/src/app/shared/add-bill/AGENTS.md) — expense-modal "add bill" (flagged: appears orphaned — superseded by `components/add-bill`)
- [add-supplier](frontend/src/app/shared/add-supplier/AGENTS.md) — modal to edit supplier category/tax/VAT/depreciation defaults
- [add-transaction](frontend/src/app/shared/add-transaction/AGENTS.md) — classify a transaction into a category (flagged: appears dead code)
- [admin-billing](frontend/src/app/shared/admin-billing/AGENTS.md) — admin-panel tab for plan/subscription management
- [clients-dashboard](frontend/src/app/shared/clients-dashboard/AGENTS.md) — admin-panel tab: user list, impersonation, Feezback pulls, cache clearing
- [demo-data](frontend/src/app/shared/demo-data/AGENTS.md) — admin-panel tab to seed/reset demo profiles
- [select-report-period](frontend/src/app/shared/select-report-period/AGENTS.md) — reusable period-type dropdown
- [select-supplier](frontend/src/app/shared/select-supplier/AGENTS.md) — modal listing suppliers for expense entry
- [trans-management](frontend/src/app/shared/trans-management/AGENTS.md) — admin-panel tab: Feezback open-banking consent/diagnostics and dev sync simulator
- [modal-add-expenses](frontend/src/app/shared/modal-add-expenses/AGENTS.md) — core generic add/edit-expense modal
- [booking-account-catalog](frontend/src/app/shared/booking-account-catalog/AGENTS.md) — accountant/admin booking-account catalog maintenance
- [guards](frontend/src/app/shared/guard/AGENTS.md) — authentication, billing, module access, referral and startup routing gates
- [auth helpers](frontend/src/app/shared/auth/AGENTS.md) — default authenticated route and Firebase persistence helpers

## Frontend domain components (`frontend/src/app/components/`)

- [generic-table](frontend/src/app/components/generic-table/AGENTS.md) — unified row-action visibility/execution, desktop buttons and automatic mobile menus

- [account-association-dialog](frontend/src/app/components/account-association-dialog/AGENTS.md) — links an imported payment source to an account/card
- [add-bill](frontend/src/app/components/add-bill/AGENTS.md) — creates bank/card accounts from transaction flows
- [add-category](frontend/src/app/components/add-category/AGENTS.md) — creates categories and recognition defaults
- [add-client](frontend/src/app/components/add-client/AGENTS.md) — creates and edits document customers
- [add-supplier](frontend/src/app/components/add-supplier/AGENTS.md) — creates and edits expense suppliers
- [archive-expense-approval-dialog](frontend/src/app/components/archive-expense-approval-dialog/AGENTS.md) — approves one archived document as an expense
- [classify-tran](frontend/src/app/components/classify-tran/AGENTS.md) — one-time and rule-based transaction classification
- [change-payment-method-dialog](frontend/src/app/components/change-payment-method-dialog/AGENTS.md) — CardCom payment-method replacement
- [feezback-transactions-dialog](frontend/src/app/components/feezback-transactions-dialog/AGENTS.md) — open-banking transaction retrieval details
- [mannual-expense](frontend/src/app/components/mannual-expense/AGENTS.md) — primary manual add/edit expense dialog, including currency and VAT period
- [report-review-edit-dialog](frontend/src/app/components/report-review-edit-dialog/AGENTS.md) — shared review-row edit presentation and events
- [document-file-preview](frontend/src/app/components/document-file-preview/AGENTS.md) — authenticated private document previews and Blob URL lifecycle
- [quick-upload-drive-dialog](frontend/src/app/components/quick-upload-drive-dialog/AGENTS.md) — direct document upload into the Drive intake flow
- [shaam-invoice-approval-dialog](frontend/src/app/components/shaam-invoice-approval-dialog/AGENTS.md) — current manual SHAAM allocation request dialog

### Deliberately not mapped

- Generic presentation components under `frontend/src/app/components/` and
  `frontend/src/app/shared/` do not receive an `AGENTS.md` unless they acquire
  domain rules.
- `frontend/src/app/services/` — flat list of ~25 domain services; documented inline within the pages/components that consume them rather than as standalone topics.
- `frontend/src/app/widgets/` — `donut-chart`/`line-chart`, generic chart wrappers, no topic doc needed.
