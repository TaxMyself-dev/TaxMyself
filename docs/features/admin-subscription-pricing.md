# Admin subscription plans and personal pricing

Plans support business-specific net catalog prices, capabilities, listing order,
marketing features and recommendation. Deactivation stops new admission while
preserving current subscribers and approved agreements. Deletion is soft and
rejects current subscribers, unresolved billing/pending enrollment and saved
personal prices. Actor/before/after events are transactional behind the admin gate.

## Unified price rules

`subscription.custom_plan_prices` is the only personal-price source. A nullable
JSON array contains at most one entry per plan:

```json
[{"planId":7,"amountAgorot":7900,"vatBasis":"INCLUSIVE","startDate":null,"endDate":null}]
```

INCLUSIVE preserves the exact gross amount; EXCLUSIVE preserves the exact net
amount and calculates the VAT rate at charge time. No conversion of old net
terms to a frozen gross amount occurs during migration. Start/end dates are
inclusive Asia/Jerusalem dates. Null dates mean no boundary. Empty/null arrays
mean no personal prices. Zero is valid. No global override remains.

A matching active plan price wins over discounts. Otherwise LIVE follows the
business-specific catalog price; FROZEN preserves the same-plan base and existing
discounts apply. An actual plan transition captures its new frozen base atomically.
Returning to a plan restores that plan's personal override if still in date.
Modules always follow the plan independently of pricing.

The admin drawer edits plan, amount, VAT basis and optional dates using the
existing shared controls. Saving an unchanged migrated net price retains its
basis. Duplicate plans, invalid dates/bounds/money and missing plans are rejected.
Changing the price set updates the quote fingerprint; stale quotes must refresh.

Price mutations serialize on the subscription row, reject unresolved payments or
armed banking enrollment and persist actor/before/after audit in the transaction.
Existing debts, payment attempts and approved first-period agreements retain
frozen amounts. Zero-price new service periods use the existing local completion
path without provider submission or receipt/accounting generation.

## Schema and release

The old four custom-price columns and their three CHECK constraints are removed
only after a backed-up additive backfill and comparison. LIVE/FROZEN and discount
columns remain. The backend/frontend API must be released together; old binaries
cannot run against the contracted schema. No TypeORM synchronize or application
startup is used to migrate. See [the migration runbook](subscription-plan-prices-migration.md).

Main integration, the owner's manual test of that main revision and GitHub push
remain subject to separate explicit approvals. Development database migration
does not authorize any of those actions or a production deployment.
