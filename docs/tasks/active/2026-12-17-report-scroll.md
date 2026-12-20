# Mobile report scrolling

Branch `codex/report-scroll` based on `ef5048ea`. Integrated locally on 2026-12-20. See final verification below.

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

## Mobile report journeys

Base `15eaf054`, branch `codex/report-scroll`. Reproduce from frontend using Node 20.20.2.

```sh
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json $(node -e "for(const path of require('./tsconfig.report-scroll.spec.json').include) if(path.endsWith('.spec.ts')) console.log('--include='+path)")
git diff --cached --check
```

The 18 journeys run real Angular templates inside a resized Chrome Headless
Karma iframe. Each screen has two configurations. The fixtures combine
single-business and multi-business accounts, client and accountant roles,
and eligible and ineligible VAT selections. They do not sign in to two real accounts.
Widths are 320, 360 and 390 CSS pixels with 640px height. Widths vary by step.
The test clicks rendered HTML controls, sets reactive filter values and checks
the selected business, scrolling, horizontal overflow, dialogs and router requests.
It intercepts navigation and external calls. Any unexpected Angular HTTP request
fails verification.

| Screen | Checked paths |
| --- | --- |
| Report chooser | Every visible card, both five and six destinations |
| VAT | Monthly and bimonthly businesses, empty and 24-row data, stored attachment preview, download and delete cancellation, payment link, PDF, mark and cancel, skip or open review |
| Profit and loss | Empty and populated sections, small business checkbox, PDF, mark and cancel, both pre-flight choices |
| Advance tax | Exempt and licensed field sets, last payment row |
| Uniform file | Date range, empty and populated summaries, collapse and expand, ZIP request, disconnected and connected submission and polling |
| Depreciation | No assets and 24 assets, management permission, edit and Excel button dispatch, PDF request |
| Ledger | Empty and 24 movements, detail dialog, print dispatch, Excel workbook creation, adding and removing cards, three entry types, failed save and cancellation |
| Review | Seeded document rows, regular and professional views, edit, classify and reject dialogs, selection, permission loss, bulk approval and skip |
| Annual | Conditional questions, back and forward, long filename upload, preview, download, removal and cancellation, completion and accountant reporting toggles |

This covers UI behavior only. Review starts with seeded rows. Tests do not
exercise actual bank or Drive ingestion, OCR, external OAuth, live submission,
payment, file quality, or persistence. The ledger print and depreciation
Excel and asset edit buttons stop at handler dispatch. Browser emulation
does not cover native keyboards, device file pickers or physical touch.
The legacy annual-report.page.spec.ts still uses an undefined async helper.
The journey tests compile the annual module and exercise the wizard instead.

Final focused run on the staged application and tests passed 108/108 including
18 journeys and 109 layout measurements. An earlier 105/108 run exposed
a test fixture offset on both chooser variants and a desktop VAT label
alignment error. The fixture now matches the viewport origin and the VAT
fields stretch labels while aligning inputs. No assertion thresholds changed.
The last chooser card ends at 608px on a 640px screen. The ledger detail
dialog shrank from 415px to 366px at 390px width. The annual removal prompt
fits at 296px on a 320px screen. VAT filters mount after eligibility resolves,
so two eligible businesses have a registered selector control.

## Local integration on 2026-12-20

Combined c4fa08a1 with main ba8438a0 in 078515e1. Fast-forwarded local main to tested 64716f8a. Verified identical tree and git diff --check ba8438a0 HEAD. No push. Before integration node frontend/scripts/start-local.js --print-config, backend .env PORT, listening processes and their working directories and overrides confirmed frontend 4200, backend 3000 and http://localhost:3000/.

From worktree root with Node 20.20.2:

```sh
cd frontend && NODE_OPTIONS=--max-old-space-size=4096 NG_BUILD_MAX_WORKERS=2 node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.report-scroll.spec.json $(node -p "require('./tsconfig.report-scroll.spec.json').include.filter(f=>f.endsWith('.spec.ts')).map(f=>'--include='+f).join(' ')")
```

Chrome Headless 158 passed 127/127, including 36 journeys across nine views with one or two businesses on mobile (360, with 320 and 390 probes) and desktop (1366x768). Earlier 121/127 identified the desktop chooser scroll defect and mobile-only test selectors. The next 125/127 identified icon-only desktop VAT actions, now located by accessible name. The final pass covers ledger detail and manual entries, review footer after 20 rows, VAT form registration and selection, long annual filenames and removal, and direct return from all eight destinations. The 320px ledger plus and annual removal dialogs measured 296px. Existing reactive form warnings remain. Same fixture and external-service limitations as above. No production build, live submissions, authenticated account or physical device test.
