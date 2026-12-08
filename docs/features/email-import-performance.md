# Email import throughput

Status: implementation and isolated verification in progress, no production changes.

## Bounded Gmail MIME reuse

Gmail retains MIME responses for 120 seconds, at most 64 entries / 16 MiB per
process; a message above 1 MiB is not retained. Concurrent reads of an identical
environment/owner/mailbox/message share the in-flight request. Returned objects
are cloned. Errors are not cached. This is not a shared/distributed cache.

Every cache hit still checks current local connection/sender rules and remote
Composio ownership/active state. No cached authorization, signed download URLs
or downloaded attachment buffers. Inline MIME bodies count against the byte cap.
Attachment NOT_FOUND triggers one fresh MIME read and one new download attempt;
AUTH/ACCESS/rate-limit/transient errors do not trigger that immediate replay.
Outlook remains on its existing provider path.

Acceptance target: 10–15 minutes for the ordinary pull path on the original
871-message / 1,164-source dataset. This is a target, not a measured result.
Link exceptions and downstream analysis must be reported separately; full pull
completion continues to include all pending sources.

## Pull scheduling and metrics

Metadata and ordinary attachments run in separate waves. Optional
EMAIL_SCAN_CONCURRENCY accepts 1–8 (default 4; invalid values fall back to 4).
There is one distributed scanner slot, so a user's wave cannot multiply across
instances. Waves and existing downstream AI capacity are independent; there is
no new AI parallelism. Memory pressure prevents admission of new items.

Due ordinary attachments are selected separately from links. Pagination advances
once discovered messages have been inspected, even if links/retries remain.
Links are admitted only once pagination is DONE and no metadata was selected or
ordinary attachment is due. Link waves remain bounded to 2, browser to 1.
This is durable priority scheduling in the existing scanner, not an independent
browser service. An already-running link wave can still delay another run.
Future retries retain their due time; no work is dropped or falsely completed.
The status summary adds pendingSources.links / pendingSources.attachments.

RATE_LIMIT reduces subsequent waves on that scanner to 1 for 60 seconds;
existing provider backoff and persisted retries stay intact. All siblings settle
before the run lease is released, including fatal provider/persistence failures.
The existing 100-step/30-second burst and 10-second idle wake-up remain unchanged.

email.pull.step records wall time and phase counts/failures/sums/maxima, without
mail content or URLs. email.provider.timing aggregates tool and ownership lookup
timings every 100 operations; timingSnapshot exposes the final in-memory tail to
isolated diagnostics. These are overlapping/nested sums, not additive wall time.

## Continuous bounded slots

The first actual-content sample showed head-of-line waiting within fixed waves.
The scanner now selects up to 16 metadata / 20 ordinary items and drains them
through a pool of the configured size. A free slot admits the next item instead
of waiting for the slowest sibling. A step stops new admission after 30 seconds
or memory pressure; already-started work settles before releasing the lease.
Unexpected failures stop further admission. Selected but unstarted items remain
durable and untouched. Link waves remain at most 2, with one active browser.

## Identical content under parallel downloads

The 8-slot diagnostic exposed a transient storage claim collision for identical
content. Active intake is now serialized per owner/final-business/content hash
inside the process. A sibling reuses the completed import instead of downloading
again after a one-minute retry. Entries are released on success/failure; the
existing database lease/recovery remains authoritative across processes.

## Concurrent durable lanes

At a cap of 3 or more, one metadata producer, ordinary attachment consumers and
one linked-document consumer share the same run lease and bounded admission
window. Total slots never exceed EMAIL_SCAN_CONCURRENCY. While metadata may
produce more work, idle consumers wait for notifications; no task is detached.
Source IDs admitted in a step are tracked to reject stale SELECT snapshots.
A step admits at most 100 sources and stops new work after 30 seconds, memory
pressure or a failure. Already-started operations settle before lease release.
When no metadata/attachments remain, up to 2 links run, still one active browser.
Caps 1–2 and provider backoff retain a serial fallback. Final completion still
requires all sources, including links; no publication/completion rule changes.

Scanner completion is atomically fenced against live unowned scanner leases and
remaining durable sources. Status/downstream refreshes cannot publish a stale
COMPLETE or stamp terminal timestamps while a reserved link attempt is active.
The drained scanner supplies its own token; the committed pull state is returned.
No schema or paid-replay policy change is required.

The scanner renews its own unexpired run lease every 30 seconds while admitted
work is active. Renewal never revives a lost/expired token. Failure stops new
admission; existing operations drain, then the run retains recovery state. The
heartbeat is cleared and any outstanding renewal settles before lease release.

## Optional extended-memory profile

The 2GiB measurement remains an independent result. A configured cap of 9–12 and
two browsers are allowed only when Node reports a container memory limit of at
least 3GiB. Lower/unknown limits cap intake at 8 and browsers at 1. Defaults stay
4/1. Browser sandboxing, per-attempt directories and cleanup are unchanged.
EMAIL_LINK_BROWSER_CONCURRENCY accepts 1–2; invalid values fall back to 1.
The metadata producer also retains a waiting sibling across page boundaries.
