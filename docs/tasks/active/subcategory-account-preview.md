# Read-only account details in sub-category edit

- Date: 2026-11-29; base: 7a667e7c; branch: eharel-branch-0.
- Request: display all inherited accounting data inside sub-category edit.
- Acceptance: selected card identity, independent tax/VAT/depreciation rates,
  equipment/recognition/type, section/report scope, 6111 classification,
  status and business visibility are read-only and refresh with selection.
  Missing/loading/error states do not fabricate accounting values. Null is
  distinct from zero. Preview data never enters the save payload.
- Implementation uses the existing SYSTEM account response; no new API,
  database, schema, authorization or accounting behavior changes.
- Verification tier: component behavior; six isolated component tests and one
  frontend production build. No unrelated suites.
  - Angular/Karma with an explicit single-spec tsconfig and `--include
    src/app/shared/category-management/category-management.component.spec.ts`:
    6/6 passed, exit 0, Chrome Headless 158. Tests cover selection changes,
    late loading, cleared/missing cards, null vs zero, loading failure and
    unchanged save payload. Ignored runner config includes jasmine/node types;
    the initial run missed node types needed by existing Excel dependencies.
    Sandboxed Chrome failed to start (GPU/access denied); elevated retry passed.
  - `ng build --configuration production --progress=false`: exit 0,
    hash 38529d987a3d8aed, 247514 ms. Existing budget/CommonJS/unused-import
    warnings; no compilation errors. No authenticated live UI check performed.
  - `git diff --cached --check`: passed.
- Documentation: category-management AGENTS.md updated before local commit.
- No main integration, push or deployment.
- Result: complete locally.
