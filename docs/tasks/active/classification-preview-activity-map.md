# Visible intermediate business activity map — 2026-12-07

User request: implement a profile-based intermediate map on the classification experiment page, showing activities, possible resources and unknowns without actual classification changes. Continue codex/onboarding-setup only. No onboarding-knowledge integration/main/test/push/deployment.

Acceptance/design: explicit generation from saved business answers/active known narrative only; show source facts in existing profile panel, distinguish stated/inferred activities with exact quotes, link possible resources to activities and usage conditions, identify consequential missing/contradictory context without repeating answered questions. No claims of actual ownership/purchase/deductibility. No automatic provider calls, persistent maps or classification/rule/profile writes. Map is diagnostic only and not yet used in purpose classification.

Implementation:
- activity-map.domain.ts: separate bounded strict JSON contract; max 6 activities, 8 resources, 5 unknowns; quote validation against supplied profile sources, unique activity IDs and validated resource/unknown references, exact output keys and text/count limits, no truncation/fallback labels. General business-neutral instructions address raw materials vs operational support and constrained negative answers.
- Existing PurposePreviewModel now shares the transport while keeping separate decision/map instructions/schema/operation/cap/validators. Original purpose path retains store:false, schema, cap, quota/cost integration and live checks. Map output bounded to min(4000, configured output cap).
- GET preview adds owner/business/version/profile-content hash. New guarded POST activity-map accepts exactly businessNumber/profileSnapshotId, validates before/after, uses existing owner lock, avoids lazy-writing profile helpers. Empty profile returns deterministic unknown without provider. No new module providers, schema/env changes or data migration.
- Page map card with shared app-p-button, three responsive columns and exact supporting profile text; progress/error/manual rebuild; no extra calls on load; resets on refresh/owner/business changes, discards mismatched/late results, blocks concurrent map/transaction model calls. Existing scrolling preserved. UI states map is a separate diagnostic.

## Verification
- npm.cmd test -- --runInBand src/classification-preview: 5 suites, 35/35 passed, including existing purpose transport/decision isolation and new map grounding, linked resources, empty profile, invalid client profile, stale/revoked inputs, owner lock release and controller actor origin. Log .test-tmp/activity-map-backend-tests.log.
- npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.classification-preview.spec.json --include=src/app/pages/classification-preview/classification-preview.page.spec.ts: 15/15 passed; manual button/render, profile refresh, owner switch while pending, stale response discard, no automatic retries/concurrent calls plus existing classify/scroll tests. Log activity-map-frontend-tests.log.
- npm.cmd run build (backend): exit 0 on final application code. Log activity-map-backend-build.log.
- npm.cmd run build:dev (frontend): exit 0 on final application code; existing CommonJS/style warnings and 3.32 MB initial-bundle warning unchanged, no budgets weakened. Log activity-map-frontend-build.log.
- node --check backend/scripts/diagnose-classification-preview.cjs, git diff --check passed. Existing diagnostic gained bounded --map --cases exempt,licensed; existing --prepare/--run retained.

## Bounded actual model diagnostics
- node scripts/diagnose-classification-preview.cjs --map --cases exempt,licensed: 2 paid maps through real preview service, owner/AI checks and shared quota/cost pipeline. Report .test-tmp/preview-diagnostic-1796675775519.json. Before/after protected cache/slim/classified/account/source/profile/fact fingerprint unchanged.
- Tamar: 1 stated activity, 4 possible operational resources (computing/software/reference/stationery), no fabricated mandatory unknowns; no materials answer did not suppress operational support.
- Amit: 2 stated activities, 6 relevant possible resources including tools/network components, no invented onsite visits; questions on precise services and employee roles not already answered by yes/no fields.
- Third synthetic model-only input "ייעוץ" / "מהבית", no profile mutation: generic grounded advice activity and conditional office/reference resources, focused specialty question; no invented sector. Report .test-tmp/activity-map-vague-diagnostic.json. Normal quota/cost metadata recorded, no application SQL other than actual-DEV check.
- Total 3 bounded calls, model gpt-6-luna: 2453 input + 2619 output tokens. No hidden retries or claim of broad accuracy/90%. Exact-quote validation is not semantic proof; maps remain inspectable hypotheses.

## Local deployed-server reads (not a deployment)
Authenticated GET http://localhost:3000/api/classification-preview returned profileSnapshotId. New activity-map endpoint returned 409 for stale hash, 404 for foreign demo business, 401 without auth. Zero provider calls in these HTTP boundary checks. Actual map generation verified through the real service CLI and mocked HTTP UI tests; no manual browser E2E or OAuth/import work in this task.

No DB/schema/data changes except normal AI quota/cost metadata. No auto-classification/consent/rule/profile writes; no application server launch/stop. Refresh the experiment page, then click map generation. Map/results are cleared on profile refresh. Changes not pushed or deployed.
