# Feezback purchase amounts and document matching

Feezback can report a card purchase in its original currency alongside the billed amount. Sync saves the original pair in `full_transactions_cache.originalAmount` and `originalCurrency`. The existing `amount`, `currency` and `ilsAmount` keep their billing and reporting meanings. A refresh without the original pair preserves a previously saved value.

Home displays the foreign purchase amount with the shekel charge in parentheses when both are available. Manual document suggestions compare the original amount in the document's currency. Automatic matching prefers an exact match in the original currency and retains the existing three-day date window. If two transactions are equally suitable for a foreign document, the user chooses the link. The matcher uses the existing shekel tolerance when a direct currency comparison is unavailable and both shekel amounts are known.

Feezback may repeat a purchase’s original amount on the separately billed foreign transaction fee. Home shows the fee’s billed amount, and foreign invoices compare with the purchase row. This also applies to fee rows already carrying the repeated original amount.

## Existing transactions

Apply the two additive columns documented at the end of [cutover.sql](../redesign/cutover.sql) before running the updated application. Existing Feezback date-range pulls can populate them when the provider returns the original pair.

To recover original amounts from saved Feezback card responses, run from the backend directory with the intended environment configured.

```sh
node scripts/backfill-feezback-original-amounts.cjs "<snapshot-directory>" "<account-email>" "<database>"
node scripts/backfill-feezback-original-amounts.cjs "<snapshot-directory>" "<account-email>" "<database>" --apply
```

The first command previews eligible rows. The second fills missing pairs in one transaction. The tool checks account ownership, the provider transaction ID and the stored billing amount and currency. Ambiguous IDs, conflicting snapshots and previously recorded values are skipped. Preview again after applying to confirm the eligible count has reached zero. Keep raw Feezback responses out of Git.
