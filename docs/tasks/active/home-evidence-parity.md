# Home evidence parity · 2026-12-30

W4 · shmuel-home-evidence-parity-3012 · codex/home-evidence-parity.
Pool base dd8a85f63. Manager integrated panel close as 8f520a902 and committed
mail-state handling as 1e50c7a08ba4f402cc220a18e31aa570133590db.

## Behavior

- Desktop and mobile show server recommendations for annual donations,
  private, technical and unclassified payments, including payments without
  a slim transaction. A committed private classification no longer behaves
  as an unsaved private draft. Pending changes of business or classification
  continue to hide the corresponding conflicting actions.
- The seven standard filters and business expense breakdown keep their
  existing scope. A separate all-recommendations filter appears above the
  list when approvals also exist outside the business missing-document group.
- For a missing numeric transaction ID, recommendation decisions send
  externalTransactionId, uploads send it in multipart form to evidence/0,
  and existing document links continue to send id. Requires the coordinated
  server change. Selection is pinned to payment ID, numeric ID, exact token,
  owner, business and period. Server permissions remain authoritative.
- Count each run document once, including receipts suggested on multiple
  payments. Counters separate processing, linked, suggested, identified
  without a suggestion and attention. Linked counts reflect actual server
  links, including a manual confirmation during the scan. Completed scans
  retain the single X. No change to accounting totals, schema, access rights,
  live data or production infrastructure.

## Verification

Component behavior and direct consumer tests with Angular template compilation
on synthetic data passed 105/105 in Chrome Headless 159. Angular logged reactive
form disabled-attribute warnings. Manager handles the cross-package production
build. No external service, live database, release or full-suite run here.

```sh
cd frontend && NG_CLI_ANALYTICS=false node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=karma.onboarding.conf.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/onboarding-ai-stack.component.spec.ts
```

Diff review, whitespace and added Ionic checks passed. No main integration or push.
