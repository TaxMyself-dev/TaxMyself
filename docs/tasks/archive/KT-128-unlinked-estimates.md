# KT-128 - VAT and P&L estimates for owners without a linked accountant

- Status: PUSHED
- Manager: primary integration manager. Sole worker: W3, owner 01a2b428-3fc4-7822-8edb-d1e03f487807.
- Allocation: RELEASED W3, 10e1, eharel-branch-2. No servers allocated.
- Base: 511e0c4586e16aefb9de0d222e364ed6a5c9dba4 (origin/main). Original exclusion of local demo superseded by explicit delivery approval below.
- Scope: existing VAT (vat-report-journal) and profit and loss (pnl-report-journal) screens, their existing period selectors, supporting calculations, details, exports and tests. Leave the annual-report wizard and navigation unchanged. No new screens or reports, Ionic, AI comparisons, production access, deployment, push or merge.
- Elazar's direct W3 clarifications supersede the initial brief and the intake scope note. The manual income decision is resolved for temporary input only. The W3 owner and original base remain unchanged.

## Outcome and acceptance

- Check eligibility on the server for the selected business. Estimates apply only to its owner with no active linked accountant who selected an external accountant or has yet to choose. Self-managed owners retain official reporting. Preserve linked, delegated, exempt and admin behavior and existing VAT eligibility. Recheck on business, period, role or relationship changes.
- Existing reports show “הדוח שלך לפני בדיקת רואה החשבון” and “הנתונים מבוססים על ההכנסות וההוצאות המתועדות במערכת ונועדו להשוואה מול הדוח של רואה החשבון.” Mark totals, details and exports as estimates. Preserve period choices, responsive shared controls, loading, empty and error states. Exclude official actions.
- Automatically count only eligible income documents issued in KeepInTax. Never infer income from uploaded external files or bank credits. Count each valid classified expense document once, including pending valid automated classifications with or without a bank match. Exclude bare transactions (including fees and interest), private, invalid, unclassified, rejected, cancelled and duplicate evidence. Account for credits, installments, multiple links, multiple imports and already posted copies. Trace included and excluded documents without claiming delivery to accountants.
- Reuse effective mappings, overrides and frozen snapshots, VAT periods, equipment vs current inputs, exclusion of annual-only and personal items from VAT and P&L and depreciation without double recognition. Pure reads only. Avoid posting helpers including ensureForReport. No journal, expense approval, classification, reporting, lock, workflow, notification or task changes.
- Allow one temporary external income amount per estimate. Explain that it covers only income missing from KeepInTax. Show the manual and automatic portions separately and recalculate when edited or cleared. Never persist or restore the input. Clear on reload or context change. Never transfer amounts between reports, periods, businesses or official flows. No external income CRUD, storage, tables, schema, migration or data changes.

## Execution and handoff

Apply the workflow, pool, authority, quality gates, topic instructions, full redesign master plan D1–D15 and relevant cutover SQL. Use sections 13 and 17 of the original brief only as amended above. Preserve the existing report period logic. Test the eligibility matrix, isolation, relinking, no writes, document deduplication, temporary input and reset, VAT and P&L totals, official report regression, mobile/desktop and exports as affected. Use fixtures only and focused compilation gates. Surface remaining conflicts before implementing affected decisions.

W3 reported initial backend checks passed. Exact commands, results, local SHAs, changed files, risks, processes and documentation are due at handoff for manager review. No other worker edits this scope.

## Manager review of a19baa531 — corrections required

- WORKER_COMPLETE → MANAGER_REVIEW → IN_PROGRESS, same W3 reservation. Received clean, 21 changed files, git show --check passed. Worker reported synthetic Jest 14/14, Angular ChromeHeadless 17/17 (360/1200), backend tsc --noEmit passed. No database, live browser workflow or PDF pagination verified.
- Manager ran isolated synthetic expenseLines/estimateTotals probes with ts-node and tsconfig-paths. For ILS 118 gross / 18 VAT, full recognition, same supplier/year/number 42, invoice plus receipt gave VAT 0 and deductible 118 when receipt ID was first, versus VAT 18 and deductible 0 when invoice ID was first. Preserve distinct document types and existing explicit pair logic. Test both orders.
- Three copies linked A–B by file hash and B–C by invoice identity yielded VAT 36 and deductible 200 instead of 18 and 100. Resolve connected duplicate groups independent of order and preserve frozen precedence and separate subIndex documents.
- Check the official preview callback race in both pages. Changing filters resets the estimate request but outstanding official preview callbacks can still use mutable current business/period. Require stale response tests and guard official loading, prompts and polling.
- Resolve or document pending evidence classification conflicts when a matched bank row is rejected. Keep estimates document-based. No release or integration until reviewed.

## Manager review of 3a330868f — cross-period correction required

- MANAGER_REVIEW → IN_PROGRESS, same owner and reservation. Clean tip, eight correction files, full range diff --check passed. Worker reported Jest 23/23 and Angular ChromeHeadless 25/25. Reviewed both pages and race tests for delayed official responses, dialogs and polling. No live UI, DB or PDF pagination verification.
- Manager synthetic replays now agree for separate invoice and receipt in either ID order. Three linked copies give VAT 18 and deductible 100 once. Rejecting just a bank match preserves independently classified evidence.
- New blocker reproduced via expenseLines and estimateTotals. Two copies of one January 1 2026 tax_invoice_receipt (supplier 01, invoice 7, ILS 118 gross, VAT 18, 100% recognition). Posted copy has a frozen February VAT period, pending copy has no VAT label. Both January and February returned 18. Required January 0, February 18, combined 18. Determine authoritative period across duplicate evidence before period exclusion. Include scoped query coverage when period filtering would hide the authoritative copy. Keep independent P&L date rules. No integration or release.

## Manager review of 7fdf5fb3e — VAT fixed, P&L period consistency pending

- MANAGER_REVIEW → IN_PROGRESS, W3 retained. Clean three-commit range, diff --check passed. Worker reported 27/27 backend tests. Manager replay in both orders for January / February / combined reproduced VAT 0/18/18 and P&L 100/0/100 when both dates were January 1.
- New regression case: same fixture, change only pending duplicate date to February 1, keep posted January 1, same supplier, type, invoice 7 and year. P&L monthly deductible results 100/100 versus 100 combined. Resolve authoritative eligible copy before P&L period membership, including when a later posted copy is filtered out by the controller. Retain earlier asset schedules and invalid-copy fallback. Test both date directions, months and combined.
- Performance risk: VAT loads owner/business history plus overrides and separately attached expenses. Synthetic expenseLines only, no DB, 1k/10k/50k out-of-period records in ~14/59/252 ms on this machine. No ORM latency, real load or process memory guarantee. Review query bounds before integration.

## Manager review of 1654adcdb — period consistency passed locally

- WORKER_COMPLETE → MANAGER_REVIEW. Clean W3 retained for approval. Reviewed 511e0c458..1654adcdb, four commits. Full git diff --check clean. Worker reports 34/34 focused Jest checks, earlier Angular ChromeHeadless 25/25 unchanged. No server left by worker.
- Manager ran 48 synthetic assertions against expenseLines/estimateTotals, varying posted month and ID order with and without a March duplicate bridge. January / February / combined P&L deductible 100/0/100 and 0/100/100 in reverse. February VAT label stayed 0/18/18. Cross-period double count resolved in these cases.
- Both reports validate the authoritative copy before period exclusion. Narrower projections and restricted overrides still read business-scoped historical evidence. Before release, measure query cost with representative isolated fixtures and check actual ORM results, business switching and PDF pagination. No live database, production, integration, push or deployment. Shared redesign worklog deferred to integration per workflow.

## Integrated verification on 3421f4595

Elazar approved normal main push including local dashboard demo change 47eb9b9d7. Preserved remote banking change 5fa4bd4c7 and W3 tip 1654adcdb. Before merging, verified main start script, serve config, ignored overrides, environment, process ports and backend PORT. Effective frontend 4200, backend 3000, API http://localhost:3000/. No new Ionic. Git diff --check passed.

- Server TypeScript build config noEmit and focused Jest 34/34 passed. ChromeHeadless 77/77 including report templates, switching businesses with delayed responses, demo dashboard, and two temporary print fixtures. Temporary Karma middleware failed on first startup, corrected locally before tests ran. Inspected responsive component captures, 360 and 1200 widths. Chrome A4 PDF text checks found all 75 unique identifiers exactly once per report over five pages each.
- Isolated temporary MariaDB 11.4.5 over named pipe, networking disabled. Used TypeORM and controller reads against synthetic tables based on entity metadata, mocked billing, representation lookup, calendar and catalog. Verified separate businesses, foreign access rejection, self and represented modes. January expense 100 and February VAT 18 stayed in the correct months with an imported duplicate. Added 5,000 historical documents. Controller reads took 999–1941 ms locally, with identical results. History size remains a scaling risk.
- No authenticated end-to-end session, production access, deployment or app schema changes. Temporary fixture schema does not reproduce production indexes or latency. Existing remote banking SQL is independent of KT-128.

Verified main and integration at aec303a73 locally and on GitHub. Clean W3 returned at 0/0 after ancestry, writer and claim checks. Reservation archived. No deployment.
