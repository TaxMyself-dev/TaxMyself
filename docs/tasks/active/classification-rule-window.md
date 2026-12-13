# Consolidate preparation rule queries

Date2026-12-13; isolated codex/classification-start, base d3749d8d.
User explicitly requested implementing preparation-rule query batching. Questions
about progressive results and production verbosity were answered, not treated as
authorization to change UI/model schemas in this task. No main integration/push.

## Change and acceptance

Before: one ORM query per distinct account/merchant in the bounded onboarding
window. Now: deduplicate scopes, resolve SQL memberships in chunks of24 using
parameterized UNION ALL branches, then hydrate unique matching rule IDs via the
same owner-scoped entity repository. Empty memberships skip hydration. One or two
round trips per chunk instead of one per scope. For a single matched scope this
can require two reads rather than one; the optimization targets larger windows.

Preserve database collation/equality, owner/account/merchant scope, per-scope1001
sentinel, entity representations and returned membership order. Nullable billId
retains existing ORM ignored-null semantics. At most300 admitted rows; each chunk
can yield at most24*1001 memberships. Fail closed if hydration loses a rule or
returns another owner. No global LIMIT that can hide another scope's rules.

Use only during preparation. The existing rules() fresh/locked reads, actual
automaticRule matcher, guarded legacy-rule path and write-time fingerprints are
unchanged. No cross-network/run authorization or rules TTL cache. No schema,
catalog/accounting policy, model/prompt/output, quota, UI or public API changes.

## Verification

Focused Jest: window-rules.spec.ts and auto-classification.service.spec.ts,
38 tests passed,49.031s, session22904. Includes actual matcher comparison for
account/exact merchant/note/amount/date/precedence; memberships including SQL-like
case-equivalent names;24+1 chunk boundary;1001 overflow next to another scope;
owner/deletion fail-closed, empty scopes, null account and existing worker guards.
Expected AUTO_CLASSIFICATION_RETRY_REQUIRED warning comes from failure fixture.

SELECT-only DEV diagnostic session6254 exit0.24 real distinct scopes from prior
approved sample: old24 queries458.452ms vs new1 query25.356ms; full per-scope
objects equal, owner rules unchanged,0 model calls. Real scopes had0 matching
rules, so live populated hydration/matching is not claimed; covered by focused
fixtures. Single ordered diagnostic, not statistically stable latency or full
classification benchmark. No application writes, Nest/seed bootstrap or model call.

Final Nest build status appended after completion. No frontend changes/build;
reuse prior passing preview/rolling pool tests for unchanged inputs rather than
rerunning those suites. Private durable commands/logs/results in chat deliverables:
window-rules-verification.md, window-rules-tests.log, window-rules-readonly.log,
window-rules-readonly-result.json and window-rules-nest-build.log.

Remaining work: progressive persistence/UI and shorter production model output
are separate tasks; this change does not make partial results appear on screen.
Model results still arrive per completed request (up to18); later persistence/UI
can publish individual saved rows or small groups. Do not promise exact display
blocks of18 or per-row provider streaming that has not been implemented.

Final Nest gate: npm run build session49243 exit0. All planned checks complete. Source unchanged after focused/live-read verification; only documentation updated. No main integration/push.

Follow-on [classification-progressive.md](classification-progressive.md) implements
progressive guarded persistence/display via the existing result poll. Shorter model
output remains outside these tasks. No actual performance rerun is implied.
