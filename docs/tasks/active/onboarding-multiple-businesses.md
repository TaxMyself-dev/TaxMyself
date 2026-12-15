# Onboarding for multiple businesses

- Status: MANAGER_REVIEW
- Branch: codex/onboarding-multiple-businesses
- Base: a4ced46b
- Scope: sequential introductions in owner setup and business selection for a business-use payment source.

The setup snapshot reports introduction approval for each numbered owned business.
After confirming the current introduction, the component selects the first
outstanding business and explains the transition. It uses the existing
business-scoped profile save and approved-understanding flow. Multiple-business
navigation keeps banking unavailable while an introduction is outstanding.
The real onboarding consent-link endpoint independently checks current readiness
before stamping consent or contacting Feezback. Other origins keep the existing
consent link path. The same registered owner and access checks apply.

The business-use checkbox opens the shared business selector when the owner
has more than one business. The selected business chooses the existing
owner-scoped business bill, or creates its normal defaults if needed. The
assignment API verifies the selected business and bill ownership, and the
existing source assignment transaction updates the source and cached bill
attribution. Choosing home keeps the existing operation. Business selection
per payment source does not change the business shown in the modal.
No schema changes, deployment, or main integration.

## Verification

Base revision and command logs are recorded under
`%TEMP%/keepintax-onboarding-multiple-businesses`.
Focused backend coverage is setup and Feezback controllers. The two frontend
setup specs cover the transition, source assignment and modal composition in
desktop and narrow Chrome. No unrelated application build or provider call.

- Backend command from `backend`: `npm test -- --runInBand src/agent-onboarding/setup.controller.spec.ts src/feezback/feezback.controller.spec.ts`.
  Session 9452, 23 passed, backend exit 0.
- Frontend command from `frontend`: `npm test -- --watch=false --browsers=DesktopBusinesses,NarrowBusinesses --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts --karma-config=<verification-dir>/karma.businesses.cjs`.
  Final session 41137, exit 0, 60 tests per browser, desktop viewport 1332 px
  and narrow viewport 489 px. Earlier attempts isolated a return-type compile
  error and a redundant asynchronous wait in the existing single-business
  flow. Both were corrected, and the backend evidence was reused.
- Read-only DEV check of the shared readiness query, session 27870, exit 0.
  It returned two owned businesses and two approved introductions for the
  test account at the time of the query.
