# merchant-score — merchant evidence for document ranking

Worker W3, mail29-merchant-score, codex/merchant-score, based on d4df010dfeb199b8e40526df261161208d86f653.
Local backend helper and tests only. The matching task integrates the scorer.

## Behavior

Load one scorer per owner and matching operation. Pass the candidate business,
document supplier and statement merchant. 0 is neutral, 1 is a conservative
cross-script consonant match, 2 is a complete recognized brand alias, 3 is an
exact normalized label, and 4 is a learned manual pair or a matching tax ID
when both sources provide one. Known conflicting tax IDs give no name bonus.
The payment cache currently supplies no merchant tax ID. Use these signals to
rank eligible candidates. They grant no approval, ownership or eligibility.

Manual evidence is computed from live reciprocal manual links to pending or
approved documents. The owner and business must agree, and the payment must
still be in the cache. Unlinking, deletion, rejection, conflicting suppliers for
one normalized merchant or loss of the cache row removes this preference on
the next load. No cross-owner memory, new tables, provider calls or writes.
Additional evidence files on closed transactions without a reciprocal link are
excluded. Phonetics are deliberately conservative and are never authoritative.

## Local evidence

From backend after pool sync, ran
`node_modules/.bin/jest --runInBand --runTestsByPath src/reports/merchant-score.spec.ts src/shared/supplier-identity.util.spec.ts`.
Both suites passed, 41 tests, 0 snapshots. SQLite in memory executed the read
query with two businesses, owner case differences and invalidated links.
No live database, user records, accounting writes or production access.
Combined matching tests and release review belong to the integrating task.
