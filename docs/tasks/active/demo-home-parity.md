# demo-home-parity

Owner shmuel-demo-home-3012-a. Local codex/demo-home-parity on W1.
Base 14e79ecb62f2bada297311a5f073c53dc53e1c88.

## Scope

Both onboarding demos feed the same Home introduction, receipt stack, period,
match highlighting, filters and summary acknowledgement as a regular owner.
The demo adapter validates the authenticated owner, business and current reset
generation with the existing connection service. It reads the verified primary
Gmail attempt and uses the pinned three-month fixture window. Settings-only
connections retain the existing Home experience. The regular ingestion APIs,
worker locks, schema and accounting rules are unchanged.

The four upcoming demo receipts are simulated stages. Only committed documents
and links from the current Home overview count as completed and matched.
Synthetic batches wait 1.9 seconds each to show matches. The overview refreshes
on batch changes and retains normal polling. The existing save marker holds
provisional totals until the demo classification save resolves. A visible or
closed terminal summary is acknowledged on the attempt JSON.

The demo still advances via the browser's existing collect loop. Closing every
tab pauses progress. Returning can resume the verified running attempt through
the existing resumeDemo path. No separate background scheduler, real mail, bank,
Drive, or paid AI request was introduced. Demo retry stays synthetic.

## Verification

Run each command from the repository root. Typed Jest passed 57 tests in
three suites. Chrome Headless passed 91 Home and receipt stack tests after
the launch-state changes, plus 31 collection tests. No new Ionic usage.

```sh
cd backend && node_modules/.bin/jest --runInBand --runTestsByPath src/reports/home-beta.webinar.spec.ts src/reports/home-beta.spec.ts src/reports/home-mail-run.spec.ts
cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/onboarding-ai-stack.component.spec.ts
cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.classification-start-spec.json --include=src/app/pages/agent-setup/setup-collection.service.spec.ts
```

No live DB, OAuth, browser end-to-end, production build or release suite.
Manual dev smoke after integration: run both fresh onboarding profiles, launch
document collection, verify the three-month window, changing receipt names,
confetti and row highlight, reload in mid-run, open matches and review files,
minimize and close the summary, then revisit Home.

## Local integration verification · 2026-12-30

Shmuel approved local integration of 825037dd6. Combined with 4f41ced09 on
W2 at a7985f6731a5a0891cad04bfceebdbd103591832. The first two commands above
passed 60 Jest and 92 Chrome Headless tests on that combined tree. Reused
31 collection checks from 825037dd6. No full release or live demo run.
Verified main frontend via node scripts/start-local.js --print-config in
frontend, backend PORT in the local environment and active listeners via
ss -ltnp. Frontend 4200, backend 3000, API http://localhost:3000/.
No new Ionic usage. No schema change or push.
