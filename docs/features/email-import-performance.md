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
