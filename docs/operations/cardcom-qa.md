# CardCom billing QA

Use only the `keepintax-dev` database, the development Firebase project and
CardCom terminal 1000. Install the pending subscription catalog column on the
selected dev database before starting this version. Use test card details
from [CardCom's published test terminal guide](https://support.cardcom.solutions/hc/he/articles/360002688814).
For receipt verification, use the development billing issuer and document storage.

## Start

1. Run a dedicated ngrok HTTPS tunnel to the local backend on port 3000. Limit
   public traffic to `POST /billing/cardcom/webhook` in the tunnel policy. The
   frontend and non-webhook API calls stay on localhost.
2. Use the ordinary `npm run start:watch` (or existing local launch command)
   from `backend/`. The existing `backend/.env` supplies terminal number,
   credentials and webhook origin. The Billing QA card reports missing or
   incompatible configuration without showing secrets.
3. Open the admin panel's demo-data section. In the Billing QA card choose
   a catalog and scenario, then click **הכן בדיקה**.
   In a private window, sign in directly with the demo profile credentials
   shown in the panel. Admin view-as bypasses billing and cannot run checkout.
   As the demo owner, open the home page. Each CardCom scenario starts with an
   expired trial and no payment attempt. Use the expired-trial dialog's plan
   selection button to begin the ordinary checkout.

The normal development startup disables schema synchronization. Billing QA
preparation applies only to the designated demo user. Its checkout and token
transport reject a non-QA CardCom environment; other accounts keep the ordinary
provider configuration. Background renewal submission skips the demo, while
an explicit single-subscription admin renewal is available for a due demo.

## Manual run

| Scenario | What to do and verify |
|---|---|
| Public or referral success | Select any eligible plan. Complete payment at its configured catalog price on the CardCom page; preparation clears earlier demo price overrides. Verify activation, one verified attempt and one receipt. |
| Public or referral decline | Select the plan shown in the toast and submit the 5,001 ILS payment with the test card. Verify the CardCom response and app status before trying again. The personal fixture price is specific to this plan and demo account. The documented decline threshold is strictly above 5,000 ILS; 5,000 exactly is not specified. |
| Abandoned | Choose abandonment (ordinary catalog prices), start checkout, close the CardCom tab before submitting, then reopen Keepintax as the same demo owner. Click payment again and verify a fresh CardCom page and LowProfile ID, with no pending-payment lock from the abandoned page. |
| Change card | After a successful test purchase, open My Subscription, choose change payment method and submit a test card. Verify that the existing method stays active until the new token is verified and that no subscription charge is created. |
| Change catalog | In admin, change the demo subscription's catalog in either direction. Refresh the owner session and open plans. A paid plan and its price change only at renewal when also scheduled by the admin. |
| Renewal decline fixture | Use the existing declined renewal scenario to verify the debt interface without contacting CardCom. For live test-terminal renewal verification use a saved test token from a successful checkout and an actually due demo period. |

Each preparation replaces the billing activity for the named synthetic demo.
**חזרה לניסיון פעיל** clears local billing test state and starts a new 14-day
trial on the same account, keeping the selected billing catalog.
Close old test checkout pages before resetting. Compare a captured result with
the attempt, obligation and receipt before resetting. Webhook delays, timeout
after submission and induced completion failures need a separate controlled
fault-injection harness. These scenarios do not inject provider responses.

## Fresh-checkout release checks (2026-12-08)

The release also includes explicit PUBLIC/REFERRAL catalog assignment, scheduled
administrator plan/personal-price changes, previous/next payment amounts in the
admin table, and the missing-owner inbox-warning cleanup.

- Before starting the new backend in an environment, check/apply
  `backend/scripts/subscription-billing-catalog.sql`. The script is idempotent.
  Existing rows default to PUBLIC; existing accountant customers require explicit
  REFERRAL assignment in admin. This does not change their saved paid plan/price.
- Run the matching frontend/backend versions. In dev, use frontend 4200,
  backend 3000 and API `http://localhost:3000/`. Refresh existing browser tabs.
- For both public and referral demo catalogs, abandon a payment and request
  payment again: verify a different LowProfile ID, no "payment under review"
  lock, and no reuse of the previous URL.
- Complete one test-terminal payment: verify ACTIVE subscription, the captured
  amount, one receipt and no second activation/receipt after refreshing the return.
- In admin, verify catalog selection, scheduled plan/personal-price changes at
  next renewal, and previous/next payment dates and net/gross amounts.
- After old backend versions have stopped, back up billing_attempt and execute
  only `backend/scripts/migrations/2026-12-08_drop-hosted-payment-url.sql`.
  New code works while that column still exists; dropping before retiring old
  versions breaks their TypeORM reads. LowProfile/transaction IDs are retained.
  Do not replay the entire historical cutover.sql on an existing environment.

Automated tests use mocks; a passing build is not proof of a completed CardCom
payment. Production schema execution and deployment remain operator actions.
