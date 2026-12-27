# KT-128 - VAT and P&L estimates for owners without a linked accountant

- Status: IN_PROGRESS
- Manager: primary integration manager. Sole worker: W3, owner 01a2b428-3fc4-7822-8edb-d1e03f487807.
- Allocation: RESERVED W3, 10e1, eharel-branch-2. No servers allocated.
- Base: 511e0c4586e16aefb9de0d222e364ed6a5c9dba4 (origin/main). Exclude unpushed local demo changes.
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
