# Floating document import results on Home

- Status: `APPROVED`
- Branch: `codex/home-mail-dropdown`
- Base commit: `a7e26bb03a4a69e5c0668b297a36b47a023465ba`

## Acceptance criteria

- The mail import chevron opens a scrollable list below the banner, above the following content.
- Opening and closing the list preserves the banner and both summary cards' geometry.
- The two-part note below the yellow calculation card is removed.
- Existing import status, document preview and dismissal remain available.

## Verification and handoff

The Home beta browser specs check the mail import and document preview flows, the note's absence, and the layout at widths of 320, 390, 780, 781, 820 and 1440 pixels. The tests compile the updated Angular templates and styles. This is a page-local presentation change with no schema, accounting, security, production configuration or external contract impact. Local main integration requires separate approval.

Chrome Headless passed all 34 specs across the two Home test files with exit code 0.

```powershell
ng test --configuration=ci --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --browsers=ChromeHeadless
```

The focused compilation covers both changed components. A production build and release checks were outside this task's verification scope.
