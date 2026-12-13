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

## Prioritize completed classifications over status updates

In the 182-row live attempt, eight groups were rejected before the provider.
Their failure outcomes entered the same serial queue as saves. A completed
classification was ready at 9.27s and acknowledged at 69.11s while earlier
outcomes ran one guarded transaction per row. See
[the live measurement](classification-live-measurement.md) for the scope and
limitations of those timings.

Keep one guarded writer. At each dispatch, choose a completed group’s selected
classifications ahead of pending failures, blocked outcomes and questions.
Dispatch the latter one row at a time so a save can proceed after the current
operation, even when another group’s outcomes are already queued. Keep FIFO
within each priority. A started write finishes normally. A group handoff still
settles after all its queued work, including on rejection. Duplicate IDs and
deferred entries retain their prior handling. Model slots do not wait for writes.

The group freshness callback runs immediately before its first write. Each row
then uses all existing transaction-bound checks, including consent, AI access,
source, profile, cache and item state, catalog, and rules. Group validation runs
once before its own writes can remove rows from pending. A queued write with
stale inputs cannot rely on this group check to skip its per-row checks.
Public result reads and the one-second polling during active classification keep
their existing behavior. A committed eligible result can be observed while
the worker drains other outcomes. No fresh live latency or throughput measured.

## Reuse the fresh catalog in automatic one-time writes

The 95-row DEV replay saved 88 classifications and traced 50 SQL calls per
successful persistence. Reuse the freshly loaded merged catalog that passes
the write fingerprint check when validating the selected ID, purpose and
approval status. Freshness is still checked for every row. The automatic
SYSTEM one-time path validates the ID and names in the existing effective
resolver before writing, instead of separately repeating the ID check first.
Effective name precedence and the ordinary manual path stay the same. This
does not reuse data across rows or change consent, banking, source, profile,
rules, lock, reporting-period or item guards and atomic persistence.

In the pre-change trace, the removed second catalog context/load and extra
category ID check took 14.48 seconds cumulatively across 88 saves. That is
the observed workload that the implementation removes, not an elapsed-time
speedup claim. No fresh metered run or resets in this task. See the focused
verification record in the chat workspace write-catalog-dedup-verification.md.

## Direct preparation and fewer reads in approved onboarding writes

The automatic one-time path builds its DTO from the freshly checked category
inside the guarded transaction. It shares the mapper with the signed proposal
tool, whose preparation, display and approval path remain as before. Owner,
business, outgoing and linked-account eligibility are checked against the
locked row. Selected category, approval, mapped law and effective-resolution
checks still run before persistence.

The transaction boundary passes the locked user to preflight and the locked
cache/slim pair to its own one-time writer. A nullable slim represents a checked
absence. The reporting-period resolver uses that result for an existing stamp
and still checks a submitted sibling period. The automatic writer refuses
a DTO aimed at a different external transaction. Financial/source checks,
rollback behavior and the manual/rule entry points remain in their prior flow.

Each approved automatic write uses its locked owner for the banking connection
check and one fresh subscription/plan lookup for both AI and Open Banking.
Both modules are required without overrides. The preflight before model sends
and the shared billing policy still enforce the existing access rules. The DEV
timing probe labels the combined billing read guard.modules. No new caching,
schema, frontend, metered run, data reset, merge or push.
