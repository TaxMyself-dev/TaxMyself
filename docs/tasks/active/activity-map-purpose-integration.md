# Activity map -> purpose preview — 2026-12-07

- Status: WORKER_COMPLETE
- Worktree: TaxMyself-onboarding-setup; branch codex/onboarding-setup; base 11247140.
- User scope: connect map to read-only purpose experiment; compare same existing demo transactions; no actual classifications, profile/source changes, main integration, push or deploy.

## Acceptance
- Server-generated, validated profile-only map supplies operational context to transaction proposals, not a whitelist or tax decision.
- Existing original-source quotes, owner/AI/DEV guards, input fingerprint checks and one-owner concurrency remain effective.
- Memory cache is bounded to 100 entries / 15 minutes; key includes owner/business/profile contents/version. Profile changes rebuild; map failures fail closed. Unassigned/income rows do not trigger map calls.
- UI shows the exact map used in each returned proposal; explicit rebuild clears old proposals. No client-provided map accepted.
- Compare baseline (unchanged original instructions/profile/account) to mapped variant on identical row/input/profile; expected fixtures never sent. Inspect changed decisions and questions, not just question counts.

## Diagnostics and checks (pending final evidence)
Initial implementation test run failed due invalid empty mocked maps (EMPTY_ACTIVITY_MAP); fixed fixture unknowns, not production validator. Subsequent backend suite 39/39 passed; UI prior checkpoint 15/15 passed. Added two meaningful UI cases afterward; final rerun pending. Baseline preflight comparison attempted incoming fixture 1, rejected correctly with zero usage (report 1796679045652). An initial broad paired run was stopped after three completed pairs (Adobe unchanged business, Regus and print business -> clarify); no final report/fingerprint/usage captured, possible in-flight usage unknown. Original log retained privately. General map-policy wording consolidated to prevent map-specificity/absent resources/generic hypothetical private use from adding proof requirements. New bounded two-demo comparison underway; no supplier-specific rules or weakened validations.

## Boundaries
Only SELECT application queries in diagnostic; normal AI quota/cost metadata writes allowed. No full app bootstrap, seeding or DB/schema/env mutation. No banking/email calls. No manual browser E2E.

## Completed application verification
- `npm.cmd test -- --runInBand src/classification-preview`: 5 suites, 39/39 passed (`.test-tmp/activity-map-connected-tests.log`) after fixture repair. Final map-policy wording was consolidated afterward; no service/validator logic changed.
- `npm.cmd test -- --runInBand src/classification-preview/preview.model.spec.ts`: final policy/transport, 5/5 passed (`activity-map-connected-final-model.log`). This is mixed-revision evidence, not a claimed full suite run on the final prompt.
- `npx.cmd ng test --watch=false --browsers=ChromeHeadless --ts-config=tsconfig.classification-preview.spec.json --include=src/app/pages/classification-preview/classification-preview.page.spec.ts`: final UI 17/17 passed (`activity-map-connected-final-ui.log`). Existing no-Jasmine-expect warning on one HttpTestingController assertion case retained; request assertions not removed.
- Final backend `npm.cmd run build`: exit 0 (`activity-map-connected-final-backend-build.log`). Final frontend `npm.cmd run build:dev`: exit 0 (`activity-map-connected-final-frontend-build.log`), existing CommonJS/style/3.32-MB initial budget warnings unchanged.
- `node --check backend/scripts/diagnose-classification-preview.cjs`, `git diff --check` passed. No full-repo suite, browser E2E, live OAuth or deployment.
- One initial formatting command used the wrong cwd path and failed; corrected with the installed backend Prettier binary. No source change/verification claim from the failed command.

## Completed bounded paired comparison
Final policy, saved DEV profiles, unchanged same rows/account purpose (12 outgoing rows selected from the 40-row demo dataset, not all rows):
- `node scripts/diagnose-classification-preview.cjs --compare --cases licensed:4,licensed:13,licensed:17,licensed:18,licensed:19` -> report 1796679421481; 5 pairs, 11 usage events (one map + ten decisions); applicationStateUnchanged=true. All five labels unchanged: Ivory/KSP business, FOX/community centre/cafe private. AI_QUOTA_HEADER_PERSIST_FAILED warning occurred; did not bypass quota or modify its configuration. Reported usage preserved, not reconciled manually.
- `node scripts/diagnose-classification-preview.cjs --compare --cases exempt:3,exempt:4,exempt:5,exempt:7,exempt:14,exempt:15,exempt:19` -> report 1796679552462; 7 pairs, 15 usage events; applicationStateUnchanged=true. Regus clarify -> business (plausible improvement); print/Kravitz stay business; college business -> clarify (avoids unsupported educational purpose); country club and household KSP stay private; bookstore business -> private is a flagged regression. KSP's private result is plausible from home-account context but its explanation still understates ordinary computing support.
- Earlier Tamar attempt (report 1796679329468) failed with generic service unavailable after two reported usage events, before any completed pair; no final state fingerprint captured by that older script. Cause not proven; no passing evidence or invented usage. Updated diagnostic records model stage/error and attempts final fingerprint even after failures; application SQL remains SELECT-only.
- No confident broad improvement/accuracy claim: 9 unchanged labels, 2 plausibly better, 1 flagged worse; labels are human plausibility assessments, not ground truth. One stochastic paired run per row, combined map+policy intervention. Three targeted repetitions below preserve the same prompt to characterize the regression.

## Targeted repetition and conclusion
`node scripts/diagnose-classification-preview.cjs --compare --cases exempt:19 --repeat 3` -> report 1796679683475; 3 pairs using one newly generated cached map, 7 usage events, applicationStateUnchanged=true. Both baseline and mapped returned private in all three, with weak reasoning denying an ordinary editorial/reference link. This is a persistent relevance weakness shared by both variants, not proven solely caused by the map. The earlier paired business->private regression remains flagged; it has not been hidden/relabelled as a pass. No further prompt tuning to chase this sample. Model context/relevance reasoning needs a separate follow-up; map integration alone is not a demonstrated broad improvement.

Combined 35 reported usage events from saved final (26), failed (2) and targeted repeat (7) reports: cold input 12673, cache_read 9316, cache_write_30m 25557, cache_write_12h 0, output 11754. Not a complete billing total: the interrupted initial run has uncaptured possible usage. Cache categories are separate, not cold input as total input. No dollar estimate or quota edits.

## Delivery
Implemented in feature worktree only; local commit recorded in chat. No main/test integration, push or deployment. No schema/environment changes. Existing manually started servers were not restarted/stopped. Refresh the local classification experiment and click a transaction/run batch: the server builds/reuses the profile map, displays the used map and returns proposals only. Map/AI errors yield no new decision; answers remain specific to one row. This task implements and diagnoses the connection, not an accuracy certification or production classifier.
