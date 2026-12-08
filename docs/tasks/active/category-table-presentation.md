# Category table header and independent percentage columns

- Status: COMPLETE_LOCAL
- Worktree/branch: eharel-branch-0
- Base commit: 941379df2b7b3112ae32bb47acdd35bee15998d4
- Scope: admin sub-category table presentation only.
- Acceptance: title on the right; add/export grouped on the left; independent
  tax-recognition and depreciation columns sourced from taxPercent and
  reductionPercent, including equipment rows; empty state spans all 14 columns.
- No accounting calculations, database writes, form behavior, API contracts,
  export behavior, main integration, or push in this task.
- Verification tier: local presentation. No isolated category-management spec
  exists; static template assertions, visual inspection and Angular production
  build required. Unrelated component/service suites do not apply.
- Verification:
  - Angular CLI `build --configuration production --progress=false`: exit 0,
    hash `1a9efb13c97db405`, 226730 ms. Initial bundle/style budgets, CommonJS
    dependencies and unused imports emitted warnings; no build errors.
  - Static checks: 14 header/data cells, empty-state colspan 14, distinct
    taxPercent/reductionPercent bindings passed.
  - Headless Chrome fixture using the actual component header/table template
    and compiled SCSS: title right of grouped actions; synthetic equipment row
    renders tax=45 and depreciation=15. Desktop screenshot visually inspected.
    Buttons were stubs; this was not an authenticated live Angular UI check.
  - CUA and Computer Use were unavailable (kernel assets path error). Initial
    sandboxed headless launch timed out; approved headless retry passed.
  - Initial static helper newline assertion needed CRLF-tolerant whitespace;
    corrected helper passed. No application code adjustment was needed.
  - `git diff --check`: passed. No existing isolated component spec to run.
- Documentation: category-management topic updated through docs-sync-on-commit.
- Schema/production/security/accounting/external contract impact: none.
- Local ignored fixture/screenshots are in `.local-ai-dev`; not committed.
