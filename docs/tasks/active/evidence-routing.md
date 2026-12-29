# Evidence routing on automatic intake

Task evidence-routing, base d4df010df, W4. Scope is the automatic matching path used by document intake, transaction sync and Home rematch.

Within the existing payment and document locks, use the destination selected by Home (slim, cache, then the owner's bill). HomeFileMove validates both owner folders, checks every page and import, and moves the existing files to the destination processed folder. The pending document and any reciprocal invoice partner move with the import ledger. The primary document and payment point to each other. The shared business scope makes the link visible in Home and report review. The new routing entry retains prior recipient evidence, while the public note only explains the transaction-based assignment. This supersedes the earlier cross-business limitation in document-transaction-matching.

Email processing saves AWAITING_APPROVAL in the source business before attempting a match. A later transfer cannot be overwritten by the source worker. Existing source run and job records remain history. An interrupted match may be reconsidered by Home rematch or a transaction refresh. No second extraction is required.

A frozen expense, explicit period or override, protected link, incomplete pair, unrelated page, duplicate import, unexpected folder or unowned business prevents an automatic transfer. A blocked transfer stops selection for that document. The DB writes share one transaction. On a failed move or rollback, restore attempted Drive changes and verify the final parents. Drive and MySQL do not share a distributed transaction. A process crash during the remote move or failed compensation may require checking the original and destination folders.

No schema or external API change. No accounting entries or approved records are rewritten. Local tests use mocks, with no real provider, Drive or production calls.

## Verification

Run from backend, after pool sync. The first diagnostic exposed a forbidden destination falling through to a weaker candidate. Added the explicit stop outcome and reran the matcher.

- node_modules/.bin/jest --runInBand --runTestsByPath src/reports/intake-matching.spec.ts src/email-intake/email-processing.spec.ts src/reports/home-beta.move.spec.ts
- node_modules/.bin/jest --runInBand --runTestsByPath src/reports/intake-matching.spec.ts src/reports/intake-transfer.spec.ts src/reports/home-beta.spec.ts src/reports/home-beta.actions.spec.ts src/reports/report-review-identity-scope.spec.ts src/reports/matching.spec.ts src/email-intake/email-routing-transfer.spec.ts src/document-ai/document-ai.link.spec.ts src/transactions/open-banking-retention.spec.ts

The latter passed all 133 tests. The separate processing and file move suites passed in the initial run with unchanged inputs.
