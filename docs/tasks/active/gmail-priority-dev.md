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

## Follow-up on repeated reads

Control 0dc906ec4. The attachment-priority prefix increased individual body reads. Many occurred inside attachment downloads after a dense discovery period. Treat expired short-lived locators as a hypothesis, measure their age and keep their 120-second lifetime unchanged.

- After warm-up use up to five messages per initial date-window batch. The same exact rolling limiter charges every inner read. Recheck every matching sender and current account after the response, joining simultaneous checks only. Wait for all checks before parsing. Consume fresh MIME in that same operation. Retain only derived part descriptors until admission under this lease. A later lease re-enters the guarded path. No reusable grant or new link behavior.
- Partial, malformed and newly blocked items fall back to the usual individual handling. An account authorization failure rejects the group. With 16 or more ready files, idle discovery slots can take the oldest eligible attachment rather than continue increasing the backlog. The same shared admission limit, per-file access checks and owner fence apply.
- Acceptance requires unchanged source identities and hashes against the control, the same user quota, and fewer separate ownership calls. Time to full scan and time to the last document are distinct. No release, external contract, schema or accounting changes.

TypeScript/Jest verification over development checkpoints. The first run passed 103/104. One simulation still counted only individual reads after introducing group extraction. Counted the common persistence step instead, kept the three-slot assertion and added independent exact fallback and backlog checks. Next pass 152/152. After narrowing borrowed work to valid MIME paths and handling a newly blocked sender, the final affected pass was 73/73. No combined release or production test.

    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/integrations/services/composio-client.service.spec.ts src/integrations/providers/composio-gmail.provider.spec.ts src/integrations/providers/connected-email.provider.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/email-intake/email-pull-lanes.spec.ts src/integrations/providers/email-message-cache.spec.ts
    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/email-intake/gmail-onboarding-benchmark.spec.ts src/email-intake/email-pipeline.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts
    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts src/integrations/services/gmail-reader-refresh.spec.ts src/email-intake/gmail-onboarding-benchmark.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/email-intake/email-routing.policy.spec.ts

## Balance discovery and downloads

The first follow-up completed with matching sources and hashes, but the dense prefix underused reader capacity. A separate observer also recorded 6,060 units over one minute, so that revision failed the quota acceptance check. Retain the same cap and add 100 ms of rolling-window dispatch margin on initial date scans. When one reader remains and 12 or more files are queued, allow that reader to start from the other end of the same eligible message queue after listing the normal page. Keep file order, existing sender fences, authoritative pagination and the same completion checks. At 20 waiting files, let that reader help with downloads too.

Affected TypeScript/Jest checks passed 100/100 including unchanged synthetic throughput bounds, mixed order, source coverage and full-window quota admission.

    node_modules/.bin/jest --silent --runInBand --runTestsByPath src/email-intake/email-intake-runs.spec.ts src/email-intake/email-intake.store.spec.ts src/integrations/providers/gmail-initial-scan.spec.ts src/email-intake/gmail-onboarding-benchmark.spec.ts src/email-intake/email-pull-lanes.spec.ts
