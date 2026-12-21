# Trial history and immediate activation

Standard trials use the current Jerusalem month and the previous two calendar months through today. Bank and card syncs, per-source retries and direct account requests use the owner’s entitlement. Gmail and Outlook initial and manual date ranges also stop at January 1 of this year. Trial mailbox searches use epoch boundaries in Jerusalem, reject custom queries and bound the nightly overlap. Explicit administrator history tools keep their existing privileges. Complimentary accounts are exempt. Reports can still read older stored rows.

## Billing

Connecting a bank with a saved card preserves the trial and its future agreement. To start now, the owner reviews the VAT-inclusive checkout preview and next renewal date, then confirms the same READY plan via hosted checkout. The request includes startEnrollmentNow (event ID), confirmedAmountAgorot and confirmedNextDate. Stale confirmations fail. The subscription lock protects the agreement check for both paid and zero-price periods. PREPARE alone cannot be advanced. Selecting a different plan still requires managing the existing agreement.

Creating a checkout does not revoke the agreement. Only confirmed activation starts a new period. A future trial activation cannot promote an ACTIVE subscription, and an outstanding attempt blocks concurrent collection. A decline leaves the trial terms intact. A zero-price period follows the existing free-period rules.

## History completion

After first purchase activation, an in-process notification requests a fresh bank sync for eligible connected owners and manual history imports for active initialized mailboxes. Existing bank sync locking and document deduplication apply. Historical email jobs preserve incremental cursors. The initial notification is best effort. A restart before dispatch or an existing job on another worker can require a manual refresh. A failed import never reverses or repeats a payment. No schema or provider contract changes are required.

## Verification

Use mocked billing and provider tests. In QA, verify a trial owner with a READY enrollment can dismiss the preview, then confirm payment. Check the new renewal date, preservation of sources, and absence of collection at the former trial boundary. Repeat with a decline and confirm the agreement remains scheduled. Check a January date range, an admin pull and an annual report using existing records.
