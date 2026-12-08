# Feezback company and partnership identifier prefill

## Scope and acceptance

Elazar authorized this fix and integration into local main on 2026-12-08.
Company and partnership accounts (User.isCompany) omit both optional
flow.userIdentifier and flow.corporateIdentifier entirely. Individual primary
and spouse identities retain ID prefill when present; absent/empty IDs are
omitted. SUB, RS512 signing, redirects and userWasAuthenticated remain unchanged.

Feezback support confirmed that userIdentifier is optional, null must not be
sent, corporateIdentifier is optional, and userWasAuthenticated=true is valid.
No schema change, live provider requests, production changes or deployment.
No GitHub push is authorized; main requires Elazar's manual test and approval.

## Implementation and verification

Base: cdff6b3f (local main contains origin/main ac9e0eb9, 27 local commits ahead).
Branch: codex/feezback-company-identifiers.
Risk tier: backend service; focused JWT regression tests and Nest build.
No frontend behavior, database access or authorization changes.
Validation results and integration revision will be recorded after execution.

## Verified delivery

- npm ci --no-audit --no-fund: passed (1171 packages, independent worktree install).
- npm test -- --runInBand --runTestsByPath src/feezback/feezback-jwt.spouse.spec.ts:
  passed, 1 suite / 8 tests, no snapshots (41.837 seconds).
- npm run build: passed, exit 0 (Nest build).
- git diff --check: passed. Complete source/test diff reviewed.
- Main port preflight: node frontend/scripts/start-local.js --print-config
  reported frontendPort=4200, backendPort=3000, apiUrl=http://localhost:3000/;
  node backend/scripts/start-watch.js --print-config reported backendPort=3000.
- No broader suite or frontend build: change is isolated to consent JWT prefill.
- No live provider or database requests; no confirmation of live bank success.
- Local main integration is explicitly authorized; fast-forward the tested commit.
  Preserve branch/commits; remove completed worktree after integration checks.
- Copied ignored backend/.env hash matches primary; no unique environment data.
- No push or deployment; owner manual verification and separate push gate remain.
