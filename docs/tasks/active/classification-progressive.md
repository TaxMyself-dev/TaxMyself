# Progressive classification persistence and display

2026-12-13; continue codex/classification-start from bec6fc1c. User explicitly
requested completed-request persistence/display; no main integration or push.

## Resulting flow

Keep max18/provider call and max3 concurrent calls in a bounded300-row window.
After a complete response passes existing model/row checks and fresh group checks,
handoff valid outputs/errors to an independent serial writer. The model slot refills
without awaiting DB persistence. Queue jobs freshly recheck their own group before
writing; every row commits independently through the existing transaction boundary.
Earlier valid commits survive a later provider, validation, publication or permission
failure. No partial provider-text streaming, new model, prompt, criteria or catalog.

The worker deduplicates handoffs by row ID. Every selected/terminal outcome checks
consent/version/AI, banking/source/account purpose, profile, full cache fingerprint,
catalog/rules and item pending/retry state under existing owner/cache/slim/expense
locks. Selected category is freshly resolved before financial write; metadata-only
outcomes return no DTO. Failed external revalidation writes nothing and preserves
authoritative external state. No batch-wide transaction that could undo prior rows.

Pending query excludes this run's committed classifications and terminal items.
For freshness, keep checking each not-yet-published group and each row write. At
final internal return, do not demand handed rows still appear in pending SQL;
all their publication tasks must have settled first and write guards remain
authoritative. Public preview keeps original read-only final checks and rejects
an internal handoff. Drain in-flight model AND write tasks before owner/advisory
lock release, even on rejection. Deadline defers unsent groups as before.

## Existing UI mechanism reused

Existing setup result poll every4s already reads committed database rows and
invalidates owner-scoped transaction caches. Reuse it; no new SSE/socket/API/schema.
Prioritize results before a potentially slow metadata read and coalesce same-context
reads. Continue owner/generation/business rejection and preserve saved results on
temporary read failure. Existing results scope remains saved recognized business
expenses, not a new list of private/technical/unrecognized rows. Progress separately
shows all saved classifications, pending, clarification and unresolved/error counts.
Unvalidated/model-only output never appears as completed or increments saved count.
UI update latency includes the existing poll interval plus network/render work.

## Acceptance/verification

Backend targeted command: preview.service.spec.ts, auto-classification.service.spec.ts
and agent-classification-transaction.spec.ts.100 tests passed,3 suites,83.98s,
session42236. Fixtures establish fast complete-group publication before slow peers,
refill while persistence waits, peak3 provider calls, serialized/once-only writes,
failed-row exclusion, later provider failure preservation, own-write pending removal,
publication draining and external consent/source/profile/catalog/rules/cache/lock/
item/AI changes. Expected stale-outcome/retry warnings come from negative fixtures.

Frontend component + actual-dialog rendering at desktop/mobile are run together
with screenshot capture in the same browser session; results appended after exit.
Required Nest and Angular production builds appended after completion. Reuse earlier
unchanged rule-loading/model/prompt evidence rather than rerun paid evaluations.
Private durable record: chat deliverables/progressive-verification.md and test logs.

## Timing honesty and scope

No real model/account persistence performance run in this task. First committed
result: not measured. First saved row displayed: not measured. Whole run complete:
not measured. Deterministic gate/HTTP fixtures prove ordering/visibility/limits,
not production latency. Prior200-row fixed-wave benchmark is not reclassified as
a progressive run. Existing DEV experiment fields remain separate first-classified,
first-recognized and completion-observed-by-polling measures; they are not silently
relabeled as first browser paint or exact commit acknowledgments.

No schema/accounting policy/public model contract changes; no account data edits
or paid calls for verification. Writes remain serial so storage can still dominate
total completion; this task overlaps storage and inference rather than claiming
a measured speedup. No main integration/push. UI/API normal authorization retained.

Final gates: Nest build session19909 exit0. Angular production build session9786
exit0,94805ms,hash a40bb94df55fcfdd. Size/CommonJS warnings remain (initial3.34MB
versus2MB warning budget; style warnings in unchanged SCSS); no gate/threshold changes.
Frontend final component-only31863 exit0,44 tests. Reused render-spec pass from67978
at desktop and narrow geometry, with inspected screenshots at1407/399px. Initial
UI46534 and67978 failures retained in private evidence; all were new fixture timing/
setup issues, corrected without product changes or assertion/timeout weakening.
This is focused rerun plus reused unchanged evidence, not a single final all-spec
run. Backend100-test input unchanged. Both required builds ran after source fixes.
No broader suite, paid model timing, live account writes, integration or push.

Follow-on [classification-result-polling.md](classification-result-polling.md)
changes saved-result polling from4s to1s only while classification is active;
normal4s setup reconciliation resumes afterward. That supersedes the cadence
description above, not the historical rendering/performance evidence.
