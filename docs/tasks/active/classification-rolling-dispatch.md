# Rolling initial classification dispatch

Date: 2026-12-13. Continue isolated codex/classification-start from d3cef1c9.
User requested investigation and removal of wave waits, plus related waiting-time
improvements. No integration into main or push authorized.

## Finding and implementation

The automatic worker previously selected54 pending rows, launched3x18 provider
requests, waited for all three and persisted the entire result, then admitted the
next54. The diagnostic CLI independently used fixed three-request waves.

Now internal onboarding admits an existing bounded300-row pending window and
uses forEachConcurrent with capacity3. A completed group frees its slot immediately
for the next group, after required validation/freshness checks; no wait for its
two peers or intervening54-row persistence. Provider max18/input/output limits,
prompts, model, validators and quotas remain unchanged. DEV HTTP /bulk still54.
CLI uses the same pool; historical200-row comparison remains fixed-wave evidence.

The tick's120s deadline is passed to group admission. Stop admitting after deadline,
do not abort already admitted requests, and mark unsent groups internal deferred
rather than failed. Worker skips deferred results, preserving pending state. The
300-row window and20-window/tick cap remain bounded; larger queues still have a
window-final publication/persistence boundary. This is not an unbounded pipeline.

Fresh consent/version/banking/profile/AI checks accompany input freshness on model
send/recheck and final publication. Only concurrent checks coalesce; no TTL auth
cache. Existing global dedicated advisory lock, owner lock, final publication read,
per-write revalidation/atomicity and protected/manual-state guards remain. Unexpected
pool errors drain admitted work before propagating; normal row/group failures remain
sanitized and do not erase successful neighbors or trigger retries.

Tracking-item creation is one bounded parameterized INSERT IGNORE instead of up to
300 sequential inserts. Oversized-answer state updates are bounded, owner/external-ID
scoped and restricted to pending/retry. Existing preparation-only rule lookup reuse
remains. No concurrent financial writes or lock bypasses.

## Acceptance and verification

Acceptance: refill before slow peers finish; max3/max18, once-only row coverage;
max300 internal/public54; drain before unlocking; stale/revoked state not published;
deadline leaves unsent work pending; tenant-scoped metadata batching; unchanged
classification criteria and guarded persistence.

Small diagnostic: shared scheduler Jest spec3 passed,34.401s including TS startup.
Consolidated directly affected specs: preview.service.spec.ts and
auto-classification.service.spec.ts,75 passed,66.843s. Worker cases3/72/301 input
rows plus oversized answers; service rolling90 rows, failures, deadline and consent.
CLI node --check passed; batch-comparison-lib Node tests2 passed.
Nest build status is recorded below after completion. No frontend changes/build
or layout checks apply. No real account/model run or disposable MySQL integration
performed. SQL binding/scope is covered with repository mocks, not a live DB claim.
Private durable logs and commands: chat deliverables/classification-rolling-verification.md.

## Impact and remaining work

Schema/accounting/external API contract changes: none. Internal automation request
capacity and scheduling changed; cost may arrive sooner through utilization of the
same three slots, with existing quotas/caps. No paid timing/quality rerun, so no
claim of seconds saved or end-to-end two-minute completion. First persisted result
can occur later because final publication now spans up to300 rather than54; writes
remain serial afterward. This tradeoff must be measured before rollout.

Follow-on recommendations, not implemented here: overlap validated-result persistence
with remaining inference through a bounded write queue while redesigning freshness
checks to tolerate this task's own writes; batch preparation rule reads where matching
semantics can be preserved; shorten repetitive model output with an equal-quality
comparison; measure provider, preparation, publication and persistence separately.
Existing map prewarm, snapshot coalescing, bounded cache loads and immediate worker
wake from prior tasks are retained, not new improvements claimed by this task.

Final required gate: npm run build completed exit0 (session99036). All required checks above passed. Only documentation changed afterward; no repeat build needed.

Follow-on2026-12-13: preparation rule batching implemented in
[classification-rule-window.md](classification-rule-window.md). It preserves
write-time rule revalidation; remaining recommendations above are not implied done.

Follow-on progressive persistence is implemented in
[classification-progressive.md](classification-progressive.md). That supersedes
the earlier after-window persistence/first-result-delay limitation: completed
validated groups now enter an independent serial guarded writer while inference
continues. Remaining300-row admission boundaries still apply.
