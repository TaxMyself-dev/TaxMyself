# Frontend transaction cache

Home unclassified rows and cashflow income/expense GETs share an in-memory cache in each tab. Fresh snapshots live for five minutes; stale snapshots emit immediately, followed by a coalesced background refresh. Failed background reads retain stale rows and remain retryable. Empty results are cached; initial errors are not. Responses are cloned per subscriber and the cache is bounded to 100 queries.

The interceptor runs after authentication. Keys include the restored owner UID, outgoing represented-client and business headers, endpoint and query parameters. Tokens and rows are never persisted. Logout, account replacement and represented-client selection/exit clear snapshots and cancel pending reads. Successful transactions/expenses/reports/demo/feezback/business/documents mutations invalidate all businesses for the request's owner/client, not another identity. Late invalidated responses cannot repopulate memory.

Sync-status reads remain live. An already-known terminal run does not invalidate the cache; a new terminal run or observed running-to-terminal transition does. Thus initial and terminal-status reads on both pages share a single HTTP load, while completion of an actual new sync reloads rows. Cashflow combines latest income/expense responses so an independently stale table still updates when its background request completes.

No server, schema, provider, accounting or service-worker changes. A browser reload intentionally starts with empty memory. External changes without an observed sync are picked up on the next stale read; no periodic financial-data polling was added.
