# Evidence independent of payment classification

- Status — WORKER_COMPLETE, W1 reserved to shmuel-evidence-independent-3012.
- Task and branch — evidence-independent, codex/evidence-independent.
- Base — dd8a85f631bf1eee51b247e499231cddfe3cdf9c.
- Local ports — 4211 / 3011 reserved. No server or live service started.

## Business outcome

A user can collect evidence without recognizing an expense. An open annual
donation, a private-category payment and an unclassified debit participate in
intake, Home rematching, suggestions and explicit linking. The scoped matcher
limits writes to the visible document and payment IDs. Report matching, ZIP
eligibility, approval and recognition rules remain separate.

Explicit private overrides and physical evidence suppress automatic linking
and suggestions. Technical rows still need no evidence. Explicit attachment
remains available. Deferred and rejected rows are protected. Locked and approved
payments retain supporting-only attachment behavior. Existing unlink, dismissal,
ownership, partner and approval guards continue to apply.

## API and verification

Home link uses the existing row ID. Recommendation actions accept either
transactionId or, for a cache-only payment, externalTransactionId from row.id.
Uploads for those payments use evidence/0 with externalTransactionId in the
multipart body. Resolve the ID within the scoped Home result before enqueueing.
Reading suggestions never creates a payment. A write can create its durable
identity under lock. A failed subsequent upload may leave the identity without a
link. No schema, real-data or environment changes.

From backend, 9 suites and 220 tests passed with TypeScript diagnostics.

```bash
node_modules/.bin/jest --runInBand --runTestsByPath src/reports/{home-beta,home-beta.actions,home-unlink,evidence-recommendations,intake-matching,matching,transaction-rejection,report-review-identity-scope}.spec.ts src/document-ai/document-ai.link.spec.ts
```

Initial diagnostics identified a stale report-matcher test and a typed mock,
both corrected before the passing run. No live DB, Drive or OCR tests. Manager
owns combined build, integration review and slot release. No main integration
or push authorized. Verify a donation and an unclassified payment through the
combined Home UI before release.
