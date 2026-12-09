# Sub-category account preview row layout

- Date: 2026-11-29; base fe468f93; branch eharel-branch-0.
- Request: display each inherited field label on the right and value on the
  left, instead of stacked text, in a pleasant and readable layout.
- Acceptance: one full-width row per field, two aligned columns on desktop
  and mobile, subtle separators, long values wrap without horizontal overflow.
- Scope: local HTML/SCSS presentation only; no data, API, accounting or save
  behavior changes. Topic docs synchronized with docs-sync-on-commit.
- Verification (local presentation tier):
  - Headless Chrome rendering of the actual detail-row HTML and compiled SCSS
    with synthetic values: 16/16 rows aligned label-right/value-left at 720px
    and 390px; no horizontal overflow. Both screenshots inspected. This was
    an isolated layout fixture, not an authenticated Angular session.
  - Nearest isolated component spec: 6/6 passed, exit 0, Chrome Headless 158;
    same single-spec tsconfig/Karma command as the account-preview task.
  - `ng build --configuration production --progress=false`: exit 0,
    hash 5839d08ee39c576f, 279727 ms. Existing budget/CommonJS/unused-import
    warnings; no build errors. One build only; no broad test suites.
  - `git diff --cached --check`: passed.
- Result: complete locally.
- No main integration, push or deployment.
