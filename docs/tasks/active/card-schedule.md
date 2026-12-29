# Card installments and cashflow dates

The Feezback card adapter reads plain Hebrew installment labels and the
`dealDescription` member of JSON transaction details. The local V2 contract
and fixtures provide no verified standalone installment counters. Do not infer
a schedule from transaction codes, recurring charges or amount ratios alone.
Unsupported installment-like descriptions generate a count without raw data.

A valid installment uses the charge day for cashflow. A missing or invalid
charge day retains the previous fallback sequence. The original purchase date
comes from transactionDate or acceptorTransactionDateTime. Unknown source dates
stay null. The legacy paymentDate field and bank date precedence stay unchanged.

Use [the additive cache migration](../../features/card-schedule.sql) before
deploying this code. The equivalent section is in cutover.sql. The five
columns are optional and provider sync populates them on refresh. No bulk
rewrite, replay, approved-expense change or journal correction is included.
The optional SHA-256 hint is scoped to card resource and ASPSP original ID.
An issuer can vary its identifier by payment. Consumers must check owner,
source, purchase facts and conflicting slots before grouping evidence.

The synthetic fixture covers payments with identical charge dates, different
amounts, a duplicate representation, and distinct charge dates across months.
Provider duplicate suppression compares the explicit slot and count in
addition to existing keys. Historical classification overlays by loose
composite key exclude these rows. Durable classifications by external ID
continue to take precedence.
