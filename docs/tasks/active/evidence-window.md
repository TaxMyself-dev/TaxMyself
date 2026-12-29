# Matching dates and confidence

Base d8c2a622e. This worker owns the pure ranking functions and their window
tests. No schema, data, external API, or accounting writes. The integrating
matcher must compare all candidates together, including the nearby ones.
Use assessEvidence to rank, then call decideEvidence with every other eligible
assessment sharing this charge or document. A positive rank alone can also be
a suggestion that still requires the user's approval. Keep comparison keys
internal and scoped to a single owner. They contain normalized names.

| Document | Before payment | After payment |
| --- | ---: | ---: |
| Invoice | 60 days | 14 days |
| Receipt, including the primary half of a paired document | 7 days | 30 days |
| Combined invoice and receipt | 14 days | 30 days |
| Legacy missing type, policy or license fee | 3 days | 3 days |

The first installment uses the purchase day and exact original total and
currency. Unsupported types, credit notes, non-debit movements, later
installments, and FX fee rows are excluded. Through day 3 retain the ordinary
ILS tolerance of one shekel. Beyond day 3 require exact cents in the original
currency and a name signal. A phonetic hint requires manual confirmation.
A known bilingual alias can qualify through day 30. Beyond day 30 require an
exact normalized or manually learned identity. Ties and margins no larger
than one date step in the ranking remain open. Distant winners are held for
review if another candidate matches the same merchant or identified supplier
and amount. A unique day-zero match can still outrank a subsequent monthly
payment. Confidence depends on the competing records available at evaluation
time. Payment dates and document dates are day-level values.

Focused Jest coverage uses evidence-window.spec.ts, evidence-rank.spec.ts,
intake-matching.spec.ts and matching.spec.ts. The report query fixture must
return signed debits, like its cache.amount < 0 predicate. The caller and
fixture changes are owned by the integrating task.
