# Billing updates: main delivery, 2026-12-09

Status: PUSHED. User explicitly requested committing and pushing all accumulated
local work to main, superseding the earlier no-commit instruction. No deployment.

Local base: b81230cf7ddd5cfe7fa384c8b04d0f04f255b66e.
Fetched origin/main: 88f1e8afc (67 commits ahead, mostly onboarding work).
No file overlap between incoming changes and this delivery's source changes.
Preserve both histories: snapshot the approved local work, merge origin/main in
the existing isolated integration checkout, verify, then fast-forward main and
perform a normal push. Do not force-push or discard remote work.

Included scope: admin catalog/editor cleanup; immediate admin plan/personal-price
changes with deferred proration; compact next-charge details; saved historical
payment details; correlated payment support logs; protected-PDF sanitized storage
diagnostics; the user's relevant-tests-only development instruction.

Topic documentation already follows each implementation. The docs-sync-on-commit
skill is applied to the staged diff. No new schema, production access, payment,
credential, authorization or accounting-policy change in this delivery.

Earlier focused test/build evidence is in the individual task records. Because
origin/main advanced and its backend lockfile changed, verify the combined tree
with only affected billing/protected-store tests, the two changed UI components,
and Nest/Angular builds. No unrelated onboarding/OCR/accounting test suites.
Effective main ports must remain frontend 4200, backend 3000 and API
http://localhost:3000/, synchronize=false. Local environments remain ignored.

Source commit: d0b9e1b59. Integration worktree aligned only after checking all
51 committed paths matched its previously tested files. The source commit is
retained on local main while the origin/main merge is verified in isolation.
The merge completed without conflicts. The single local temporary test config
is excluded from staging. npm ci is used for the merged backend lockfile after
the sandbox's npm-registry EACCES was diagnosed; dependency directories are not
shared with the user's checkout. Frontend dependency manifests are unchanged.

Combined verification on the merged candidate (all exit 0):
- Backend: 248 tests passed across 14 explicitly selected billing/domain/service
  and protected-PDF suites, using Jest --runInBand --silent --runTestsByPath.
  This covers saved terms, deferred proration, history, zero-price periods,
  admin billing/current price/pricing, orchestration, debt, fresh hosted checkout,
  payment logging, plan changes, renewal recovery and protected-store diagnostics.
  Expected simulated failure logs and incomplete admin-list mock warnings did
  not fail tests. No live provider or production operation ran.
- Frontend: 32 tests passed, restricted to billing-subscriptions.component.spec.ts
  and settings-new-subscription.history.spec.ts; ChromeHeadless port 9881,
  karma.admin-subscription-pricing.cjs and ignored .test-tmp/delivery.spec.json.
  Actual dialog X/Escape interactions are covered.
- Backend npm run build passed. Angular production build passed, hash
  188f5e5431d64c9b; existing initial-bundle/style/CommonJS warnings remain.
- Exact merged backend lockfile installed with npm ci --no-audit --no-fund
  --fetch-retries=0 --fetch-timeout=30000. No dependency directories shared.
- Main launch-script print-config confirms frontend 4200, backend 3000,
  API http://localhost:3000/ and synchronize=false. No local overrides staged.
- CRLF-aware diff check passed; no conflicts, generated output or credentials
  included. Source topic documentation is retained; upstream docs are preserved.

Risk tiers: backend service/domain, frontend state/component behavior, and the
upstream dependency boundary. Unrelated suites were intentionally excluded.
Ignored evidence logs: .test-tmp/delivery-{backend,frontend}-{tests,build}.log
in the integration worktree. No additional SQL/schema change is required by
these billing changes; incoming main's existing migrations remain untouched.

Delivery completed: merge commit 22f73d09627c27af908ab2177e1d43d42264c64a
was fast-forwarded into local main and pushed atomically to origin/main and
origin/codex/integration. All three local refs matched the delivered commit.
No deployment occurred. This documentation-only follow-up records the result;
application checks are not repeated for the status update.
