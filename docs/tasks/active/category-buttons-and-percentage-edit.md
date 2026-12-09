# Category buttons and percentage-edit scope

- Date: 2026-11-29
- Branch: eharel-branch-0; base ff077aea.
- User request: black add/export/dialog buttons; enable percentage editing
  from sub-category edit.
- Black-button scope: six header/footer actions plus confirmation dialog;
  use existing shared black style, preserve event handlers and icon actions.
- Percentage-edit scope: pending user decision whether edits affect only the
  selected sub-category through a variant card, or the shared account and all
  its classifications. Existing admin sub-category PATCH only repoints accountId
  and saves necessity. No percentage behavior/data changed in this task yet.
- Verification tier for button change: local presentation; static bindings,
  isolated rendering and Angular production build. No existing isolated
  category-management test. No accounting, schema, auth or API change.
- Verification:
  - Static checks: all six header/add/edit footer buttons use BLACK;
    confirmation accept/reject buttons use the existing global black class.
    PrimeNG's installed component exposes both style-class inputs.
  - Headless Chrome fixture with the component header/table and extracted
    shared black SCSS passed; computed backgrounds rgb(0, 0, 0), desktop
    screenshot inspected. Button elements are stubs, not a live Angular UI.
  - `git diff --check`: passed.
  - Angular CLI `build --configuration production --progress=false`: exit 0,
    hash cdd7600aa8033657, 258988 ms. Initial/style budget, CommonJS and unused
    import warnings; no compilation errors.
- Delivery: button change complete locally; percentage editing remains pending
  the user's scope decision. No main integration, push or DB modification.
- Topic documentation updated via docs-sync-on-commit.

- Subsequent clarification: Elazar confirmed the percentages belong to the
  account and requested read-only details in sub-category edit. This was
  delivered by fe468f93 and styled by 6e80ed4d; no editable percentage fields
  were added to the sub-category form. Main delivery is tracked separately in
  docs/tasks/active/category-ui-main-integration.md.
