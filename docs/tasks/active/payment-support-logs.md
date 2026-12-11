# Payment support logs

User requested clear dispatch/success logs with the user ID and explicitly
declined a new background hosted-payment recovery mechanism. No commits allowed.

- `BILLING_PROVIDER_HTTP_DISPATCH`: firebaseId, attemptId, subscriptionId, amount
  in agorot and currency. Token charge message: "נשלחה בקשת חיוב לקארדקום".
- Hosted checkout dispatch says "נשלחה בקשה ליצירת עמוד תשלום בקארדקום";
  creating a page is not proof of payment. Card-only replacement is separate.
- `BILLING_PAYMENT_SUCCEEDED`: "התשלום בקארדקום הסתיים בהצלחה", user/attempt/
  subscription IDs, amount, currency and CardCom transaction ID. Emitted after
  verified capture persists, not on unverified redirect, decline or failed write.
  Replayed hosted captures do not duplicate the success message.
- IDs are for support correlation; no card tokens, payer data, credentials or
  raw provider payloads were added. Existing failure logging remains unchanged.
- A missing success log cannot prove no charge occurred. Outages can prevent
  receipt of a webhook or emission/delivery of a log. No audit durability claim.

Only focused logging and hosted replay tests plus the required Nest build.
No frontend change/build, schema change, new tasks, production/provider access,
commit, push or deployment. Existing local billing edits must be preserved.
Verification: 18 focused tests passed across payment logging and hosted replay;
Nest build passed. No broader suite or frontend build was run. Main effective
ports verified: frontend 4200, backend 3000, API http://localhost:3000/,
synchronize=false. Nine reviewed files are copied with baseline and SHA256 checks
to preserve earlier uncommitted changes. No Git operations.
