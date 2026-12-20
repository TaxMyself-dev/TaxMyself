# Admin panel action layout

- Status: INTEGRATED_LOCAL
- Base: local main cdea531b
- Branch: codex/admin-actions
- Worktree: TaxMyself-admin-actions

## Scope

The admin catalog places its title above two equal columns through 768px. The third card action spans the row. At 350px and below controls stack. The desktop catalog retains 120px buttons. The shared card and section creation dialogs clear their flags on dismissal. Mobile AI pricing and pagination actions wrap. Content and documentation fit the available parent width, keeping local navigation scrollable.

## Verification

From the worktree root:

```sh
(cd frontend && npm ci --offline --no-audit --no-fund)
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.admin-layout.spec.json --include=src/app/pages/admin-panel/admin-layout.spec.ts --include=src/app/pages/admin-panel/admin-panel.page.spec.ts
git diff --cached --check
```

Chrome Headless 158. Baseline layout probe failed at 320, 360 and 390 (5/8 passed). At 360 the new card and export buttons started at -7 and -135px. Documentation uses intentional scrolling, so the test scrolls each rail to verify reachability. Intermediate expanded tests (4/8 twice) identified alignment differences and stale dialog flags. The desktop check compares center lines because labels have different intrinsic heights.

Final 8/8 passed, including 4 existing tab tests and 4 rendered sweeps at 320x568, 360x768, 390x768 and 1366x768. All 11 main tabs, 2 catalog and 3 billing sub-tabs, standalone control bounds, catalog action hit testing, repeated opening and dismissal of both creation dialogs and a workbook download intercepted at anchor click. HTTP testing backend and sample data. No live financial or administrative operations, actual file download, production build or physical-device testing. Existing Angular reactive-form disabled attribute warnings remain. Integrated locally from cdea531b to db601ad5 by fast-forward. Verified identical tested tree and git diff --check. No push.
