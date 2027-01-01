# Home overview freshness and navigation

Task home-live-cache, owner shmuel-home-01a2cbe2, W3, branch codex/home-live-cache.
Base b28985d52e6a7b6087a639118876591a6634c202. Local development only.

## Acceptance and implementation

- Display a recent direct-owner snapshot on remount. Drop cached rows on
  identity changes and successful financial writes. Never persist rows in storage.
- Drop the disabled table's network read, load accounts at association time,
  reuse Direct preferences for at most five minutes and check bank recovery once
  per authenticated owner session. Share overlapping bank status reads only for
  matching identities.
- Keep terminal sync markers, active mail and classification progress fresh.
  An event observed while away invalidates the snapshot. Full reads remain
  authoritative. Keep the four-second fallback when a progress marker is unavailable.
- Compare request counts and time to rendered data for cold and warm navigation.
  See frontend/src/app/pages/my-account/AGENTS.md for invalidation and timing.

## Controlled measurements

The manager exercised real Angular components in headless Chrome with a simplified
surrounding template, mocked HTTP (415 ms for overview, 50 ms for other endpoints)
and synthetic activity with a replayed owner profile. First render used 9 then 5
calls and took 1112.2 then 774.1 ms. Three remounts used 8 then 2 calls each,
with median display time 676.5 then 108.1 ms (683.3, 676.5, 624.1 vs 100,
114.3, 108.1). Concurrent tests
also affect timings. Over 20 s a server-only saving session used 8 then 7 overview
requests plus one acknowledgement in each case. Automatic classification
showed the intermediate batch in addition to the initial and final states.
In a 24 s stable mail scenario interval reads fell from 6 to 2, at 8 and 20 s,
in addition to the initial and final reads. These are controlled samples.
Real browser, network, tenant sizes and provider latency will vary.

An isolated backend experiment ran independent reads in parallel. The manager
observed 20 SQL statements and equal bodies. Four alternating pairs gave median
November and annual times of 593 vs 650 ms and 532 vs 521.5 ms respectively.
No consistent gain justified keeping those changes. The backend remains at base.
No new endpoint, billing or authorization logic, schema, external API, accounting
or production changes. Active mail uses the existing collection and automation
streams. Separate catalog caching and consolidated billing checks remain deferred.

## Verification

From frontend after kit-pool sync, the focused command for all selected files was

```bash
node_modules/.bin/ng test --watch=false --progress=false --browsers=ChromeHeadless --karma-config=karma.transaction-cache.conf.js --ts-config=tsconfig.home-cache.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/continuation.component.spec.ts --include=src/app/pages/my-account/banking-flow-diagnostics.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts --include=src/app/services/home-cache.service.spec.ts --include=src/app/services/sync-status.reliability.spec.ts --include=src/app/interceptors/transaction-cache.interceptor.spec.ts --include=src/app/components/direct-card-notice/direct-card-notice.component.spec.ts --include=src/app/components/quick-classification/quick-classification.component.spec.ts --include=src/app/components/account-association-dialog/account-association-dialog.component.spec.ts
```

A mixed run passed 228 of 229 cases, including quick classification and account association. The existing phone-layout assertion measured
a two-pixel overflow after another suite registered global styles. The manager
reproduced the same failure on the unmodified base with those suites first.
No layout or threshold changed. The isolated rerun after cache hardening with
only home-beta.component.spec.ts and home-cache.service.spec.ts included passed
109/109, including the same phone case. The final HomeBeta-only run after
the document-detail clearing change passed 106/106. The final profile-only
run after preventing eviction by a synchronously replayed startup profile
passed 15/15. Each used the same command with only the relevant --include
arguments. These runs overlap and cover successive revisions.
No production build or unrelated broad
suite was run. Focused Angular tests compiled the affected graph with diagnostics.

The temporary parallel SQL candidate passed 96/96 backend tests with
`node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.spec.ts src/reports/home-beta.webinar.spec.ts src/reports/evidence-recommendations.spec.ts --silent`.
These results are for the experimental candidate only.

## Local integration

WORKER_COMPLETE in TaxMyself-W3 at c750b7894001aba269867e61bf6681a985ffe5d1.
Shmuel approved integration into local main on 587012d2eea3232e02a320c0a8884df15d43c4c2.
The three intervening PDF changes have no overlapping files. Main start-local.js
--print-config and environment.ts select 4200 and http://localhost:3000/.
The development serve configuration has no replacement. Backend PORT is 3000
with no shell override. A frontend listener was present on 4200.
Run the selected Angular suites with the two dialog specs in a separate
browser process to isolate global styles. No push approval.
