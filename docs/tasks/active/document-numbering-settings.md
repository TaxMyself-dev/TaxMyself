# Document numbering settings and issuance header

- Status: `PUSHED`
- Branch: `codex/integration-category-ui`
- Updated base: `fc04d81f8`
- Application candidate: `c080b711d`

## Business outcome

- [x] Business cards show separate bank details and numbering sections with aligned headings.
- [x] The owner can set or correct the starting number of an unused supported document series.
- [x] The issuing screen shows the next number without thousands separators and offers the existing numbering dialog while the series can still be edited.

## Scope and verification

The five delivery commits were reapplied to current `main`. Review confirmed
that the upstream changes were limited to release tooling and documentation,
and `git diff --exit-code 0b2070f93 HEAD -- backend frontend` confirmed that
the candidate application sources match the previously built sources. The
focused integration checks passed on the candidate:

- Jest `document-number-settings.spec.ts` with `--runInBand`: 9 passed, exit 0.
- ChromeHeadless `document-workspace.spec.ts` and `doc-create-request.spec.ts`
  using `tsconfig.document-workspace.spec.json`: 67 passed, exit 0.
- ChromeHeadless `business-bank-settings.spec.ts` using
  `tsconfig.business-bank.spec.json` and `karma.feezback-spouse.conf.js`:
  7 passed, exit 0.

The Nest and Angular production build evidence applies to the identical
application trees. Angular reported the same existing style and bundle size
warnings. The desktop and mobile alignment check also passed on these styles.
Delivery fast-forwards `main` and `codex/integration` together.
No data migration, production access or deployment is part of this delivery.

## Main local configuration

Ran `node frontend/scripts/start-local.js --print-config` and
`node backend/scripts/start-watch.js --print-config` from the main checkout.
Frontend development uses 4200, backend uses `PORT=3000` from the local
environment file, and the frontend API is `http://localhost:3000/`. The
frontend serve target defaults to development, and none of the startup files
or API URLs differ between the updated main base and the candidate. There is
no main worktree port override and no shell-level `PORT` override. An existing
Node process was listening on 4200 with an explicit 4200 argument. Its
workspace was not confirmed. The check did not start or stop any servers.
