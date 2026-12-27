# KT-128 - VAT and annual estimates for owners without a linked accountant

- Status: APPROVED
- Manager: primary integration manager. Sole worker: W3, owner 01a2b428-3fc4-7822-8edb-d1e03f487807.
- Allocation: W3 direct intake, 10e1, eharel-branch-2. No servers allocated.
- Base: 511e0c4586e16aefb9de0d222e364ed6a5c9dba4 (origin/main). Exclude unpushed local demo changes.
- Scope: existing VAT and annual reports, their backend, frontend, calculations, exports and focused tests. Full specification and exact wording in W3 owner chat. No new reports, routes in navigation, screens, Ionic, AI comparisons, production access, deployment, push or merge.

## Outcome and acceptance

- Owners without an active accountant relationship for the selected business see estimates only when eligible. Enforce business, role and tenant boundaries on the server. Preserve linked, delegated, exempt and admin behavior. Recheck on switching business, period or relationship.
- Existing reports show “הדוח שלך לפני בדיקת רואה החשבון” and “הנתונים מבוססים על ההכנסות וההוצאות המתועדות במערכת ונועדו להשוואה מול הדוח של רואה החשבון.” Mark totals, details and exports as estimates. Preserve period choices, responsive shared controls, loading, empty and error states. Exclude official actions.
- Count each valid income document and each valid classified expense document once, including pending valid automated classifications with or without a bank match. Exclude bare transactions (including fees and interest), private, invalid, unclassified, rejected, cancelled and duplicate evidence. Account for credits, installments, multiple links, multiple imports and already posted copies. Trace included and excluded documents without claiming delivery to accountants.
- Reuse effective mappings, overrides and frozen snapshots, VAT periods, equipment vs current inputs, annual-only/personal routing and depreciation without double recognition. Pure reads only. Avoid posting helpers including ensureForReport. No journal, expense approval, classification, reporting, lock, workflow, notification or task changes.
- External income CRUD separate by owner, business and period, editable and removable, recalculated with duplicate warning. VAT taxable net, zero-rated, exempt, output VAT and annual external net must never double count. Present reconciliation design and proposed storage to Elazar before implementation. No schema, migration or data changes without explicit approval. Never feed official reports.

## Execution and handoff

Read current workflow, pool, authority, quality gates, topic instructions, full redesign master plan D1–D15 and relevant cutover SQL. First analyze all eight questions in section 17. Surface conflicts and missing business decisions. Begin independent read-only estimate logic and tests after analysis. Hold dependent changes pending decisions. Use fixtures only. Test the 16 cases in section 13, cross-tenant rejection, relinking, no side effects, official report regression, mobile/desktop and exports as affected. Apply focused compilation gates. Report local SHAs, files, tests, risks, processes and documentation to manager. No other worker edits this scope.
