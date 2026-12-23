# Trial history and immediate activation

Standard trials use the current Jerusalem month and the previous two calendar months through today. Bank and card syncs, per-source retries and direct account requests use the owner’s entitlement. The same trial dates apply to Gmail and Outlook across January. Mailbox searches use epoch boundaries in Jerusalem, reject custom queries and bound the nightly overlap. Explicit administrator history tools keep their existing privileges. Complimentary accounts are exempt. Reports can still read older stored rows.

The trial history notice appears on both the transactions ledger ("התזרים שלי") and flow analysis when the submitted report starts before the trial window. It stays visible above empty results, links to billing plans and is suppressed for represented clients.

## First connection

Apply the FEEZBACK FIRST CONNECTION section in docs/redesign/cutover.sql before starting this backend. It records the earliest available evidence from processed valid/available events, verified enrollment or retained verified sources. Older connections with incomplete evidence may have a later date than the original connection. No signup date is substituted. Dates are Israel calendar dates.

A successful source discovery inserts the first connection under the owner lock. New sources, spouse links, disconnection and reconnection preserve it. Active subscribers can request bank, card and mail data starting one calendar year before this date through today, including earlier tax years. February 29 maps to February 28. For example, a first connection on June 15, 2026 allows June 15, 2025 even after subsequent renewals. Without a recorded bank connection, mail falls back to January 1 or the beginning of the recent calendar window, whichever is earlier. This keeps automatic connection scans valid across January.

## Billing

Connecting a bank with a saved card preserves the trial and its future agreement. To start now, the owner reviews the VAT-inclusive checkout preview and next renewal date, then confirms the same READY plan via hosted checkout. The request includes startEnrollmentNow (event ID), confirmedAmountAgorot and confirmedNextDate. The same explicit confirmation is available after trial expiry for a retained READY agreement. Stale confirmations fail. The subscription lock protects the agreement check for both paid and zero-price periods. PREPARE alone cannot be advanced. Selecting a different plan still requires managing the existing agreement.

Creating a checkout does not revoke the agreement. Only confirmed activation starts a new period. A future trial activation cannot promote an ACTIVE subscription, and an outstanding attempt blocks concurrent collection. A decline leaves the trial terms intact. A zero-price period follows the existing free-period rules.

## History completion

After confirmed first purchase activation, including after trial expiry, or an immediate paid-plan upgrade, an in-process notification requests a fresh bank sync for eligible connected owners. Zero-cost immediate upgrades use the same signal after their transaction commits. Replayed payment completion does not dispatch again. Existing bank sync locking applies. The notification is best effort. A restart before dispatch or an existing job on another worker can require a manual refresh. A failed import never reverses or repeats a payment. This uses the existing provider APIs.

Gmail and Outlook start a recent scan after a verified connection or reconnect, for both trial and paid owners. The window is the current Jerusalem calendar month and the preceding two months through today. Onboarding uses this same endpoint and can follow a scan already started by the callback. The internal initial-completion marker remains for cursor bookkeeping; customers do not need a separate initial import and connected mailboxes can be selected for manual import immediately. Scheduled synchronization retries uninitialized accounts and bounds cursor overlap to the recent window. Older mail is never automatically imported by subscription activation or upgrade; owners request it manually in settings, within their entitlement, preserving cursors and document deduplication.

The subscription, plans and payment-status screens show a dismissible owner notice keyed to the applicable activation/upgrade event. It explains automatic bank history (only if the plan includes banking), recent mailbox scans and the settings action for older mail. A later upgrade shows the guidance again. Delegated/admin-impersonated reads do not expose this owner notice.

## Empty bank cache on entry

Fresh login checks for actual transaction cache rows. Restored sessions check once after authentication and MFA on protected entry, and again when the app returns to the foreground. The owner-only POST to `transactions/recover-cache` waits for the sync claim and runs the provider work in the background. It ignores represented clients, synthetic profiles and disconnected owners. Existing access, onboarding and owner locks apply. Status polling and report filters remain read-only.

An empty cache triggers a full pull of linked bank and card sources in the owner's current import window. A successful full pull with zero writes and zero transactions across the same linked source results suppresses further automatic pulls for that exact window. A new Jerusalem day, wider entitlement or newly linked source permits another attempt. After claiming an empty-cache job, transient failures reading access, identities or dates get up to three preparation attempts, five seconds apart. Once fetching begins, each eligible failed source gets up to two further attempts five seconds apart. Successful sources and valid empty results are never replayed by these retries. HTTP transport retries are separate. Only after the job ends in failure or partial success does the 15-minute entry cooldown apply. No timer schedules pulls. Manual and webhook requests remain independent.

In QA, delete only a test owner's cached rows after a nonempty sync, keeping the completed state. Reopen the authenticated app in two tabs and verify one pull using the owner's dates. Repeat with a provider fixture returning zero transactions, refresh and switch tabs, and check that no additional provider request occurs until the window changes.

## Verification

Use mocked billing and provider tests. In QA, verify a trial owner with a READY enrollment can dismiss the preview, then confirm payment. Check the new renewal date, preservation of sources, and absence of collection at the former trial boundary. Repeat with a decline and confirm the agreement remains scheduled. Check a January date range, an admin pull and an annual report using existing records.


## Owner payment investigation

The plans screen shows active payment attempts with amount including VAT, Israel-local creation time, status and last check time. The authenticated owner can open /billing/payment-attempts to view recent attempts and all active reservations. Opening the page only reads local state. It never calls CardCom or cancels a payment.

An explicit check uses lookup-only reconciliation and existing verified-capture completion. The owner can retry completion for an already verified capture without another charge. Provider identifiers, card references and internal failure details are excluded from the API. Delegated and admin-impersonated callers cannot use this owner API. Actions require the current state version and revalidate ownership and the existing lease under the subscription lock.

Cancellation closes an old hosted reservation, or a CREATED token attempt that was never submitted. It clears its active reservation across all linked debts and records an audit, preserving provider correlation for a late verified payment. It is neither a refund nor proof that no money moved. The customer must close the provider page first. An uncertain submitted token payment normally requires support. An exact external-ID lookup returning code 9998 and the observed ExternalUniqTranId-not-found description can permit local cancellation for ten minutes after the check, with explicit owner confirmation that they have not paid through another route. The owner, state version, lease and evidence are rechecked under the lock. The freshness check tolerates at most one second of future timestamp rounding from MySQL DATETIME. Customer copy offers cancellation only when the returned canCancel flag permits the action. A later lookup failure removes that eligibility. This never declares that no money moved on another terminal.

The historical MANUAL_REVIEW token attempt for the development test owner is retained for manual UI verification. Automated tests use mocks and do not reconcile or cancel that live test record.


Explicit owner payment actions render their outcome inside the affected payment card and move keyboard focus to it. Lookup failures are projected as UNAVAILABLE without exposing raw provider errors and remain visible after page reload. An inconclusive lookup is labeled separately from a failed request, a decline, and a verified payment. Compact plan panels retain a canceled or completed card long enough to show the result. Refreshing the local list clears previous action messages and uses the latest persisted state.


### Provider lookup responses

Structured nonzero ResponseCode and Description values from CardCom read endpoints are retained for HTTP errors as well as successful HTTP requests. Unknown business codes remain unresolved. Provider codes and descriptions are retained for diagnostics, while customer screens show only Hebrew status guidance. HTTP authentication, permission, rate-limit and server errors remain failed checks, with the response details where available. Network failures and malformed bodies remain unavailable. Code zero on an HTTP error cannot certify payment. Successful lookups still require exact amount, terminal, currency and transaction verification. Only the exact known external-ID-not-found reply enables the time-limited token cancellation option; an unrelated code 9998 does not.

Official API contract https://secure.cardcom.solutions/api/v11/docs and external-ID lookup documentation https://kb.cardcom.solutions/apijosn/en/articles/515/query-transaction-by-external-transaction-id were consulted.

## Accurate post-payment customer messages

The checkout status and payment history separate verified capture, activation of the purchased plan, preparation of the receipt PDF, and delivery email. Progress reads use the captured transaction, current subscription period/plan, activation event and existing receipt/email records. Internal failure strings are never rendered.

| Persisted condition | Customer guidance | Available next step |
| --- | --- | --- |
| No matching checkout | No matching payment process was found; do not pay again if already paid | Open payment details or contact support |
| Unverified provider response or transport failure | Payment cannot be verified yet | Check again; avoid another payment |
| Provider page has no payment confirmation | The page has no payment confirmation | Return to checkout |
| Captured payment awaiting activation | Payment received; activation remains pending | Check subscription status or contact support |
| Purchased subscription active, PDF missing | Subscription active; receipt preparation and sending are delayed | Enter the app, check receipt status |
| PDF ready, email not sent | Subscription active; sending the receipt is delayed | Enter the app, check delivery status |
| Missing recipient email | Subscription active; an email address is needed | Update account details or contact support |
| Receipt sent, finalization pending | Subscription active; final payment record update remains pending | Continue using the app, check later |
| Progress read unavailable but activation independently known | Subscription active; receipt status cannot be loaded | Continue using the app, check later |
| Captured payment in manual review | Payment received; further investigation is needed | Open payment details and contact support |
| Complete | Payment handling complete | Enter the app when billing access allows |

An active, verified purchased subscription with only receipt/finalization pending no longer triggers the global payment-status navigation gate. Unactivated, unverified or ambiguous captured attempts retain the gate. The explicit status screen stops its fast polling once a verified payment's stage is known and offers manual checks. Entry clears the stale checkout-return context. Receipt completion, retries, charges and ledger rules remain unchanged.


## Live QA regressions

A durable mailbox scan stopped by provider authorization/configuration errors or explicit cancellation must stay terminal when its status is refreshed. Summary recomputation preserves a PARTIAL pull with a recorded error, including an atomic SQL guard against a concurrent worker failure. Otherwise a status read can revive work and repeatedly retry the same failed grant.

MySQL logical expressions may arrive as the strings `0` and `1` in TypeORM raw results. Payment progress interprets only true/1/`1` as evidence. A `0` string must neither certify activation nor report a missing receipt PDF as ready.

A manual mailbox request with different frozen dates cannot silently reuse an active recent scan. It returns a customer-safe conflict asking the owner to wait and request the selected range again. An identical manual request can follow the existing run; worker-scope and owner fences still apply.
