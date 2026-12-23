# Shared home and per-business mixed accounts

- Status: INTEGRATED
- Branch: codex/shared-home-accounts
- Base: origin/main 3afdfc723ced8a4928bb72bdc2b62415ea740a85

## Business outcome and acceptance

- [x] One owner home and business/mixed pairs named for each business.
- [x] Reuse typed bills and consolidate redundant references without crossing owners.
- [x] Require business selection for mixed use when multiple businesses exist.
- [x] Verify retries, prior home links, conflicting rules and duplicate names.

## Scope and handoff

Setup controller, account planning, setup component and their focused specs.
See docs/features/owner-onboarding-setup.md for behavior and limits. No schema,
production, deployment, authentication, accounting calculation or external API changes.
The setup response adds accountsNeedSetup. No bulk updates or real provider calls.

## Verification

- Backend: npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts src/transactions/source-record-association.spec.ts
  passed 25/25. After adding the named create/edit duplicate guard, npm test -- --runInBand --runTestsByPath src/agent-onboarding/setup.controller.spec.ts
  passed 24/24. The two unchanged association tests were reused.
- Frontend: npm test -- --watch=false --progress=false --browsers=ChromeHeadless --ts-config=tsconfig.setup-spec.json --include=src/app/pages/agent-setup/setup.component.spec.ts --include=src/app/pages/agent-setup/setup.render.spec.ts
  initially 78/79. The new resume test awaited an initial request outside its fake clock.
  After correcting test timing and handling callback state, 79/79 passed.
- DEV read-only simulation using accountPlan: 20 single-business and 5 two-business owners,
  48 existing links resolved before and after, two redundant homes, zero remaining duplicate names
  and zero proposed changes on retry. One owner without a numbered registration excluded.
  13 unknown-purpose accounts preserved for eligible owners. No live rows changed.
  MySQL rejected EXPLAIN in a read-only transaction. Standalone EXPLAIN FORMAT=JSON
  accepted all six statements without executing them. Write behavior tested with mocks.
- Focused TypeScript and Angular template compilation only. No release build.

## Integration

Local main integration approved on 2026-12-23. Exact fast-forward from
f8946707 through origin/main 3afdfc72 to 2bd463f4. Reused the focused
test evidence above for the identical application tree. Verified main defaults
4200 and 3000 with API http://localhost:3000/. No push or live data changes.
