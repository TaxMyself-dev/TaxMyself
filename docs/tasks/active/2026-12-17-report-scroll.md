# Mobile report scrolling

Branch `codex/report-scroll` based on `ef5048ea`. Ready for local integration review.

The routed review page shared by VAT and P&L must scroll inside the available
workspace. On mobile, report results grow with their rows and leave space
below the last action. Ionic owns vertical scrolling in the uniform file view.
The report chooser, accounting logic, approval and submission are unchanged.

## Verification

On main at 360×640, opened all six report flows. The P&L review footer stayed
at y=13910 after scrolling. Depreciation and ledger returned empty results.
The branch CSS was tested with synthetic rows in a local layout harness.
All seven views reached their last control at 360×640. Review also scrolled
back to the start at 390×844. Ledger retained horizontal scrolling.
No authenticated end-to-end run on the branch or physical device run.

Commands from frontend using Node 20.20.2, with output redirection omitted

```sh
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json --include=src/app/pages/report-review/report-review-table.layout.spec.ts --include=src/app/pages/pnl-report-journal/pnl-report-defaults.spec.ts --include=src/app/pages/vat-report-journal/vat-report-journal.page.spec.ts --include=src/app/pages/advance-income-tax-report/advance-income-tax-report.page.spec.ts --include=src/app/pages/uniform-file/uniform-file.page.spec.ts
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json --include=src/app/pages/report-review/report-review-table.layout.spec.ts --include=src/app/pages/advance-income-tax-report/advance-income-tax-report.page.spec.ts
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json --include=src/app/pages/advance-income-tax-report/advance-income-tax-report.page.spec.ts
```

The initial advance spec used undefined async. After correcting the setup,
the five-suite pass had 26 successes and one incomplete advance service mock.
The focused run passed both final review tests and the advance creation test.
The new advance geometry test failed because Ionic hid the fixture. With
hydration enabled both final advance tests passed. Combined evidence covers
28 distinct cases across runs. No release build or unrelated suites.

## Return to report selection

Based on b4a903fd. All six chooser destinations, annual report and pre-flight
review use the shared app button with an absolute /reports link. It is hidden
in print. Verified eight template and module pairs. Angular compilation passed
with the existing NG8113 settings warning. Chrome Headless passed 29/29,
including a direct-entry navigation test and mobile review layout. Uniform file
empty-state alignment was retained before the final compilation. No live
authenticated check on this branch. The annual legacy creation spec still uses
an undefined async helper and was excluded from this focused run.

```sh
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json --include=src/app/pages/reports/reports-back-button.component.spec.ts --include=src/app/pages/report-review/report-review-table.layout.spec.ts --include=src/app/pages/pnl-report-journal/pnl-report-defaults.spec.ts --include=src/app/pages/vat-report-journal/vat-report-journal.page.spec.ts --include=src/app/pages/advance-income-tax-report/advance-income-tax-report.page.spec.ts --include=src/app/pages/uniform-file/uniform-file.page.spec.ts
node_modules/.bin/ngc -p tsconfig.app.json --noEmit
git diff --cached --check
```

## Ledger manual journal entry

Base 92555133. Reproduced on localhost:4200 at 360×640. The journal entry
dialog measured 600px wide and started at x=-120. Cancelled without saving.
Cap the dialog to the viewport, disable dragging and resizing, and stack
fields when its content area is narrow. No accounting or save logic changed.

The initial run missed the new spec due to an incorrect working directory.
After adding it to the focused configuration the following passed from frontend
using Node 20.20.2 (1/1, existing reactive forms disabled attribute warning).

```sh
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json --include=src/app/pages/ledger-report/ledger-report.layout.spec.ts
```

The rendered Angular dialog test uses mock services and opens the plus button,
adds a second card, then checks widths 296, 336 and 366px for horizontal
overflow and accessible footer actions. No physical device or live save test.
