# gmail-priority-dev

Local feature based on 8af5e14b8 with 407936bce applied as 221e8df09. The comparison uses the latter as control. No main or deployment change.

## Acceptance and scope

- For an initial Gmail scan at normal concurrency, seed up to 500 PDF hits followed by up to 500 attachment hits in the exact frozen date window. Keep the normal full query, including inline parts, and verify both source and content equality in DEV. Seed pages are lease-fenced, idempotent and cannot mark a run complete. Restart may replay them. Provider authorization or throttling errors still stop admission. A transient or unsupported hint falls back to the full search.
- Batch message inserts in chunks of 100. Order within each chunk is unspecified. The initial date search uses pages of 500. Neither a hint cursor nor a missing match can exclude any subsequent page.
- With an empty file backlog following the priority phase, lend capacity to a third reader for one lease while retaining a download slot. Keep concurrency and rolling quota unchanged. Concurrent readers can share pending account checks within their existing scope. Same-step DB queries are joined only in flight. Re-evaluate each sender, require matching batch IDs, recheck on reuse, and propagate revoked access.
- Ordinary scan remains attachment-only. The separate progressive link pass reuses the bounded queue refill from f39bb2fd0. Maintain four direct permits and four browser admissions across pages, with live source checks before direct HTTPS, public address checks, MIME fallback after cache loss and action reservation. No change to account grants, URL retention, host policy, schema, billing, accounting logic or external contract.

## Verification

Focused backend TypeScript/Jest coverage for scanner, store, lanes, provider/cache, reader, linked documents and virtual onboarding benchmark. Initial run exposed two test fixture gaps, lease turnover and handling the denial transition. The scanner suite was corrected and passed, with explicit failure-state assertions. Synthetic Gmail replies now model exact message IDs, paging, and the two early searches without redundant header probes. No performance bound relaxed.

Passing suites across development checkpoints, run with node_modules/.bin/jest --silent --runInBand --runTestsByPath from backend. The store and link-intake suites passed in the initial invocation. Subsequent commands:

    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts src/email-intake/email-pull-lanes.spec.ts src/email-intake/email-pipeline-reset.spec.ts src/email-intake/links/link-policy.spec.ts src/email-intake/links/link-browser-failure.spec.ts src/email-intake/links/link-empty-capture.spec.ts src/integrations/providers/connected-email.provider.spec.ts src/integrations/providers/email-message-cache.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/integrations/services/composio-client.service.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts
    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/email-message-cache.spec.ts src/integrations/providers/composio-gmail.provider.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/email-intake/email-pipeline.spec.ts src/email-intake/links/link-retained-limit.spec.ts src/email-intake/links/link-non-document.spec.ts

See the private DEV handoff for timings and parity results. No live data, scripts, credentials, or message identifiers tracked. No release verification or production activity.
