# Unlinking a document from Home

Task unlink-ui. Base d920f7498. Angular transaction details use the server's
canUnlink flag on the current editable payment and its pending primary document.
Secondary references point the user to the first payment. A paired invoice and
receipt stay together. The confirmation explains the effect on installments.

The reason selector starts empty. Clicking the enabled confirmation without a
reason displays a required-field alert and sends no request. The optional note
is limited to 500 characters, including for the Other reason. A valid choice
posts the business number, transaction ID, document ID and reason, with the
trimmed note only if present, to home-beta/unlink. The reasons are supplier,
amount, date, installment, duplicate and other.

The result panel offers search on the refreshed payment and undo for up to ten
seconds. Search opens an alternative recommendation first when available,
including documents outside the period. The regular manual picker remains
available from that recommendation or directly when no suggestion exists. The undo token is kept in memory only while this view remains open.
Closing, changing business, owner or period, or starting another search clears
it. The server validates the token and eligibility again. Conflicts refresh
the overview without automatically repeating the action. Linked records are
not removed from the local overview optimistically.

## Verification

Synthetic HTTP fixtures in Chrome Headless, from frontend after pool sync.

    node node_modules/@angular/cli/bin/ng.js test --watch=false --browsers=ChromeHeadless --progress=false --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts
    NG_BUILD_MAX_WORKERS=2 npm run build

All 92 browser tests passed including the new synthetic desktop and mobile
confirmation checks, note limits, stale links and conflicts, switching context,
alternative search and undo expiry. Earlier diagnostic pass was 91/91 before
the extra alternative recommendation case.

Scope is the Home interface and its HTTP contract. No direct schema, production
or accounting writes from this worker. No live accounts or real files.
