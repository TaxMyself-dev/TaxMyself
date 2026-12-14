# Reduce onboarding classification wait

- Status: `WORKER_COMPLETE`
- Branch: `codex/onboarding-classification-speed`
- Base: `68f1a85878d6aaa6247b529a632972de46fdfca2`

The approved business activity map is stored in a dedicated cache keyed to an owned profile and its exact revision, and is rebuilt after relevant edits. Explicit onboarding dispatch drains the eligible queue without the ordinary background admission deadline. The existing rolling limits, advisory lock and authorization, freshness and per-row write checks remain in use.

## Verification

- `npm test -- --runInBand --runTestsByPath src/auto-classification/auto-classification.service.spec.ts src/classification-preview/preview.service.spec.ts --testNamePattern=<targeted prewarm, dispatch and progressive save cases>` passed 12 tests, exit 0. 86 cases were outside the named test filter. Stubbed older prewarm cases fall back when the store is unavailable; the new cache test checks reuse across fresh service instances and rebuilding after profile changes.
- Applied `backend/scripts/migrations/2026-12-14_onboarding_activity_maps.sql` only to `keepintax-dev`. Inspected the resulting columns and ran the exact application read and upsert SQL with synthetic profile data, checking isolation and revision invalidation. Rolled back those fixture rows.
- No live classification replay, production migration or main integration. The focused backend test compilation covered both changed services.
