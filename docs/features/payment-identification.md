# Connected payment sources

The onboarding bank step and Settings → Open Banking share the payment identity
component and list directive. The existing source record remains the target for
assignment, retry, disconnection and removal. The UI shows four digits, keeps
currency suffixes, and places a card after its account when the association is
unambiguous. It omits provider rows explicitly marked deleted. A debit card
without balances is not by itself a deleted card.

GET /feezback/source-identities requires the authenticated owner and open banking
access. It reads existing source records and the provider's cached lists with
preventUpdate=true. It does not request transactions or balances. There are no
schema changes. Demo profiles skip the provider. Bank/card failures are isolated.
If identification is unavailable, the screens retain the masked local sources
and existing controls. Deletion can only be detected when reported by the provider.

Within each connection role, match by source type and provider resource ID.
Group only if exactly one non-deleted bank account from the same provider shares
the card's consent and has a matching stored bank record. This is a display hint,
never an accounting association. Do not infer the issuer from the network, last
digits, or a bank-specific company code. Use the reporting institution's aspspCode
and short card product labels. No PAN, IBAN, consent ID or raw details are returned
by the identity endpoint.

The local icons under frontend/src/assets/banks use the providers' website icons
(Poalim, Leumi, Pepper, Discount, Mercantile, Mizrahi Tefahot, Union, Yahav,
Jerusalem, Cal, MAX, Isracard and American Express). Other institutions use an
accessible text label with a generic bank/card symbol. No browser request for
third-party images is necessary.

Focused checks use the backend source-identity Jest spec and the frontend
tsconfig.payment-identity.spec.json with the desktop and mobile Karma launchers.

Local verification: when file-based signing is configured, make sure the signing
key path resolves from the backend working directory. A missing key prevents
both list reads, even when stored connections are active. Keep keys outside Git.
Both screens show pending identification and a retry hint for missing provider
labels while retaining masked numbers and controls. The render test checks
the bank name and exact local icon path for both a bank and its linked card.
