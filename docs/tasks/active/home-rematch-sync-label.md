# Home dashboard rematch and last sync

The dashboard displays the last recorded bank sync finish time even when the
result was partial or failed. The warning still indicates an incomplete sync.
If no finish time is available, the dashboard says so. The existing owner-only
document matching action uses a refresh icon on the right of the timestamp
with the shared light-border button variant.

Verification on base 2596c6209 with the three dashboard files changed. From
frontend, ran:

```powershell
node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts
```

Chrome Headless passed 39 tests, exit 0. The run covered Angular template
compilation, partial sync and absent timestamp, right-to-left placement and
overflow at 320 and 1000 px, the matching request and access restrictions.
The shared hover styling was reviewed in source. No manual hover check,
production build, or backend test was run. No API, schema, or environment change.

Run started 2026-12-25 10:20:13 +02:00, shell PID 4992, session 5480, and
ended 10:22:12 +02:00. Local log is home-rematch-sync-label.log.
