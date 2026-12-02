# Frontend transaction cache

Home unclassified rows and cashflow income/expense GETs share an in-memory cache in each tab. Fresh snapshots live for five minutes; stale snapshots emit immediately, followed by a coalesced background refresh. Failed background reads retain stale rows and remain retryable. Empty results are cached; initial errors are not. Responses are cloned per subscriber and the cache is bounded to 100 queries.

The cache interceptor runs before Firebase token acquisition, but only serves memory when the restored actor matches the tab's owner UID. Keys include that actor, the explicit or selected represented client and business, endpoint and query parameters. Cache misses still traverse the normal auth/error interceptors. A per-request identity snapshot freezes even null client/business values while waiting for a token; the context is copied for each subscription and an actor change prevents dispatch. Tokens and rows are never persisted. Logout, account replacement and represented-client selection/exit clear snapshots and cancel pending reads. Successful transactions/expenses/reports/demo/feezback/business/documents mutations invalidate all businesses for the request's owner/client, not another identity. Late invalidated responses cannot repopulate memory.

Sync-status reads remain live. An already-known terminal run does not invalidate the cache; a new terminal run or observed running-to-terminal transition does. Thus initial and terminal-status reads on both pages share a single HTTP load, while completion of an actual new sync reloads rows. Cashflow combines latest income/expense responses so an independently stale table still updates when its background request completes.

No server, schema, provider, accounting or service-worker changes. A browser reload intentionally starts with empty memory. External changes without an observed sync are picked up on the next stale read; no periodic financial-data polling was added.

## Navigation and background refresh correction (2026-11-30)

Warm and stale snapshots emit without waiting for a new Firebase token. Cache hits do not masquerade as successful network requests. The dashboard keeps one replayed row stream throughout status-triggered refreshes, cancels superseded readers and clears rows on verified banking disconnection. Thus the async pipe cannot briefly replace readable rows with null between requests. Both banking pages retain readable rows when a refresh trigger fails.

The shared table's existing preserveRowsDuringSync opt-in now retains rows during table reads and running sync on desktop and mobile. Empty tables and non-opted-in consumers keep their loading behavior; filtered-out retained rows do not falsely show a banking failure. A transient failed sync-status GET emits an unavailable stage and continues polling, rather than dereferencing null and manufacturing a failed pull. True terminal failures and the existing bounded-polling timeout remain distinct.

## Independent tables and virtual scrolling

Cashflow publishes income and expense snapshots independently. Each table has
its own readiness, loading and error state. A new query cancels the previous
readers so old filters cannot overwrite the new tables. Sync refreshes use the
active query and keep its readable tables in place.

Home and cashflow compare successive raw results before formatting or
publishing rows. Sync status still invalidates cache according to the existing
identity and run rules. The backend's rowsWritten counts inserts only, so a
new run with zero inserts can still change existing rows and is still checked.

The three transaction tables opt into virtual rendering for lists longer than
12 rows. Desktop uses the existing PrimeNG viewport with 76-pixel rows.
Truncated cell content opens in a popover so reading it does not change the
virtual item size. Mobile keeps native page scrolling and mounts only nearby
groups of variable-height cards. Offscreen groups reserve their measured
height, and scrolling back mounts the cards again.
