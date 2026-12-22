# Trial history and immediate activation

Standard trials use the current Jerusalem month and the previous two calendar months through today. Bank and card syncs, per-source retries and direct account requests use the owner’s entitlement. The same trial dates apply to Gmail and Outlook across January. Mailbox searches use epoch boundaries in Jerusalem, reject custom queries and bound the nightly overlap. Explicit administrator history tools keep their existing privileges. Complimentary accounts are exempt. Reports can still read older stored rows.

## First connection

Apply the FEEZBACK FIRST CONNECTION section in docs/redesign/cutover.sql before starting this backend. It records the earliest available evidence from processed valid/available events, verified enrollment or retained verified sources. Older connections with incomplete evidence may have a later date than the original connection. No signup date is substituted. Dates are Israel calendar dates.

A successful source discovery inserts the first connection under the owner lock. New sources, spouse links, disconnection and reconnection preserve it. Active subscribers can request bank, card and mail data starting one calendar year before this date through today, including earlier tax years. February 29 maps to February 28. For example, a first connection on June 15, 2026 allows June 15, 2025 even after subsequent renewals. Without a recorded connection the existing January 1 mail fallback applies.

## Billing

Connecting a bank with a saved card preserves the trial and its future agreement. To start now, the owner reviews the VAT-inclusive checkout preview and next renewal date, then confirms the same READY plan via hosted checkout. The request includes startEnrollmentNow (event ID), confirmedAmountAgorot and confirmedNextDate. Stale confirmations fail. The subscription lock protects the agreement check for both paid and zero-price periods. PREPARE alone cannot be advanced. Selecting a different plan still requires managing the existing agreement.

Creating a checkout does not revoke the agreement. Only confirmed activation starts a new period. A future trial activation cannot promote an ACTIVE subscription, and an outstanding attempt blocks concurrent collection. A decline leaves the trial terms intact. A zero-price period follows the existing free-period rules.

## History completion

After first purchase activation, an in-process notification requests a fresh bank sync for eligible connected owners and manual history imports for active initialized mailboxes. Existing bank sync locking and document deduplication apply. Historical email jobs preserve incremental cursors. The initial notification is best effort. A restart before dispatch or an existing job on another worker can require a manual refresh. A failed import never reverses or repeats a payment. This uses the existing provider APIs.

## Verification

Use mocked billing and provider tests. In QA, verify a trial owner with a READY enrollment can dismiss the preview, then confirm payment. Check the new renewal date, preservation of sources, and absence of collection at the former trial boundary. Repeat with a decline and confirm the agreement remains scheduled. Check a January date range, an admin pull and an annual report using existing records.
